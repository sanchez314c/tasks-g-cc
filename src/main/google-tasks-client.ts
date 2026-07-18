/**
 * src/main/google-tasks-client.ts
 *
 * Google Tasks REST API client. Wraps all 11 endpoints with auth header
 * injection, single immediate retry for 5xx/network errors, 401 token
 * refresh retry, 403 reason inspection, and DELETE 404 = success semantics.
 *
 * Does NOT own persistent retry scheduling -- that is SyncEngine's job.
 */

import { z } from 'zod';
import {
  TaskDeckError,
  GoogleTaskSchema,
  GoogleTaskListSchema,
  PagedTaskResponseSchema,
  PagedTaskListResponseSchema,
} from '../shared/ipc-types.js';
import type { GoogleTask, GoogleTaskList, PagedResponse } from '../shared/ipc-types.js';

// ─── Error Classes ──────────────────────────────────────────────────────────
//
// Real implementations (data carriers). ApiError accepts optional code/
// recoverable overrides so subclass constructors never reassign the readonly
// properties inherited from TaskDeckError.

export class ApiError extends TaskDeckError {
  public readonly status: number;
  public readonly body: unknown;

  constructor(
    message: string,
    status: number,
    body: unknown,
    code?: string,
    recoverable?: boolean,
  ) {
    super(message, code ?? `API_${String(status)}`, recoverable ?? true);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export class AuthError extends ApiError {
  constructor(status: number, body: unknown) {
    super('Authentication failed', status, body, 'AUTH_ERROR', false);
    this.name = 'AuthError';
  }
}

export class RateLimitError extends ApiError {
  public readonly retryAfter: number | null;

  constructor(status: number, body: unknown, retryAfter: number | null) {
    super('Rate limit exceeded', status, body, 'RATE_LIMIT', true);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

export class PermanentError extends ApiError {
  constructor(status: number, body: unknown, message?: string) {
    super(message ?? 'Permanent API error', status, body, 'PERMANENT_ERROR', false);
    this.name = 'PermanentError';
  }
}

export class ConflictError extends ApiError {
  constructor(status: number, body: unknown) {
    super('Etag conflict (412)', status, body, 'CONFLICT', true);
    this.name = 'ConflictError';
  }
}

export class TransientError extends ApiError {
  constructor(status: number, body: unknown) {
    super('Transient server error', status, body, 'TRANSIENT_ERROR', true);
    this.name = 'TransientError';
  }
}

export class StaleCursorError extends ApiError {
  constructor(body: unknown) {
    super('Sync cursor stale (410)', 410, body, 'STALE_CURSOR', true);
    this.name = 'StaleCursorError';
  }
}

// ─── Constants ──────────────────────────────────────────────────────────────

const BASE_URL = 'https://tasks.googleapis.com';
const RETRY_DELAY_MS = 500;
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT = 'TaskDeck/0.1.0 (Electron)';

// ─── Internal Types ─────────────────────────────────────────────────────────

interface RequestOptions {
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

// ─── Client ─────────────────────────────────────────────────────────────────

export class GoogleTasksClient {
  private readonly getAccessToken: () => Promise<string>;

  constructor(getAccessToken: () => Promise<string>) {
    this.getAccessToken = getAccessToken;
  }

  // ── Internal: authenticated request with retry ──────────────────────

  private async request<T>(
    method: string,
    path: string,
    opts?: RequestOptions,
  ): Promise<T> {
    const url = new URL(path, BASE_URL);
    if (opts?.query !== undefined) {
      for (const [key, value] of Object.entries(opts.query)) {
        url.searchParams.set(key, value);
      }
    }

    let token = await this.getAccessToken();

    const buildInit = (t: string): RequestInit => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${t}`,
        'User-Agent': USER_AGENT,
        ...(opts?.headers ?? {}),
      };
      const init: RequestInit = {
        method,
        headers,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      };
      if (opts?.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(opts.body);
      }
      return init;
    };

    let response: Response;

    // Step 1: First fetch with network-error retry (500ms delay)
    try {
      response = await fetch(url.toString(), buildInit(token));
    } catch {
      await this.sleep(RETRY_DELAY_MS);
      try {
        response = await fetch(url.toString(), buildInit(token));
      } catch (retryErr: unknown) {
        throw new TransientError(0, { message: String(retryErr) });
      }
    }

    // Step 2: 401 -- re-fetch token (triggers AuthManager refresh), retry once
    if (response.status === 401) {
      token = await this.getAccessToken();
      try {
        response = await fetch(url.toString(), buildInit(token));
      } catch (err: unknown) {
        throw new TransientError(0, { message: String(err) });
      }
      if (response.status === 401) {
        throw new AuthError(401, await this.safeJson(response));
      }
    }

    // Step 3: 5xx -- retry once after 500ms delay
    if (response.status >= 500) {
      await this.sleep(RETRY_DELAY_MS);
      try {
        response = await fetch(url.toString(), buildInit(token));
      } catch (err: unknown) {
        throw new TransientError(0, { message: String(err) });
      }
      if (response.status >= 500) {
        throw new TransientError(response.status, await this.safeJson(response));
      }
    }

    // Step 4: Success
    if (response.ok) {
      if (response.status === 204) {
        return undefined as unknown as T;
      }
      try {
        const data: unknown = await response.json();
        return data as T;
      } catch {
        return undefined as unknown as T;
      }
    }

    // Step 5: Classify remaining error
    const body = await this.safeJson(response);
    return this.classifyError(response, body);
  }

  // ── Error classification ────────────────────────────────────────────

  private classifyError(response: Response, body: unknown): never {
    switch (response.status) {
      case 400:
        throw new PermanentError(400, body);
      case 403: {
        const reason = this.extractErrorReason(body);
        if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
          throw new RateLimitError(403, body, null);
        }
        throw new PermanentError(403, body);
      }
      case 404:
        throw new PermanentError(404, body, 'Not found');
      case 410:
        throw new StaleCursorError(body);
      case 412:
        throw new ConflictError(412, body);
      case 429: {
        const header = response.headers.get('Retry-After');
        let retryAfter: number | null = null;
        if (header !== null) {
          const parsed = parseInt(header, 10);
          if (!Number.isNaN(parsed)) {
            retryAfter = parsed;
          }
        }
        throw new RateLimitError(429, body, retryAfter);
      }
      default:
        throw new ApiError(
          `Unexpected HTTP ${String(response.status)}`,
          response.status,
          body,
        );
    }
  }

  /**
   * Extract Google API error reason from the standard error body shape:
   * { error: { errors: [{ reason: "rateLimitExceeded", ... }] } }
   */
  private extractErrorReason(body: unknown): string | undefined {
    if (body === null || body === undefined || typeof body !== 'object') {
      return undefined;
    }
    const bodyRecord = body as Record<string, unknown>;
    const errorObj = bodyRecord.error;
    if (errorObj === null || errorObj === undefined || typeof errorObj !== 'object') {
      return undefined;
    }
    const errorRecord = errorObj as Record<string, unknown>;
    const errorsArr = errorRecord.errors;
    if (!Array.isArray(errorsArr) || errorsArr.length === 0) {
      return undefined;
    }
    const first: unknown = errorsArr[0];
    if (first === null || first === undefined || typeof first !== 'object') {
      return undefined;
    }
    const firstRecord = first as Record<string, unknown>;
    const reason = firstRecord.reason;
    return typeof reason === 'string' ? reason : undefined;
  }

  /** Parse JSON from a response, returning null if the body is unparseable. */
  private async safeJson(response: Response): Promise<unknown> {
    try {
      const data: unknown = await response.json();
      return data;
    } catch {
      return null;
    }
  }

  /** Validate API response data against a Zod schema. */
  private validateResponse<V>(data: unknown, schema: z.ZodType<V>): V {
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new PermanentError(
        0,
        data,
        `API response validation failed: ${result.error.message}`,
      );
    }
    return result.data;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => {
      setTimeout(resolve, ms);
    });
  }

  // ── Task Lists (4 endpoints) ──────────────────────────────────────

  async listTaskLists(): Promise<PagedResponse<GoogleTaskList>> {
    const raw = await this.request<unknown>(
      'GET',
      '/tasks/v1/users/@me/lists',
    );
    return this.validateResponse(raw, PagedTaskListResponseSchema);
  }

  async createTaskList(title: string): Promise<GoogleTaskList> {
    const raw = await this.request<unknown>(
      'POST',
      '/tasks/v1/users/@me/lists',
      { body: { title } },
    );
    return this.validateResponse(raw, GoogleTaskListSchema);
  }

  async updateTaskList(id: string, title: string, etag: string): Promise<GoogleTaskList> {
    const raw = await this.request<unknown>(
      'PATCH',
      `/tasks/v1/users/@me/lists/${id}`,
      {
        body: { title },
        headers: { 'If-Match': etag },
      },
    );
    return this.validateResponse(raw, GoogleTaskListSchema);
  }

  async deleteTaskList(id: string): Promise<void> {
    try {
      await this.request<undefined>('DELETE', `/tasks/v1/users/@me/lists/${id}`);
    } catch (err: unknown) {
      if (err instanceof PermanentError && err.status === 404) {
        return; // Converged state -- resource already gone
      }
      throw err;
    }
  }

  // ── Tasks (7 endpoints) ───────────────────────────────────────────

  async listTasks(
    taskListId: string,
    opts?: {
      updatedMin?: string;
      showDeleted?: boolean;
      showHidden?: boolean;
      pageToken?: string;
      maxResults?: number;
    },
  ): Promise<PagedResponse<GoogleTask>> {
    const query: Record<string, string> = {
      maxResults: String(opts?.maxResults ?? 100),
    };
    if (opts?.updatedMin !== undefined) {
      query.updatedMin = opts.updatedMin;
    }
    if (opts?.showDeleted === true) {
      query.showDeleted = 'true';
    }
    if (opts?.showHidden === true) {
      query.showHidden = 'true';
    }
    if (opts?.pageToken !== undefined) {
      query.pageToken = opts.pageToken;
    }

    const raw = await this.request<unknown>(
      'GET',
      `/tasks/v1/lists/${taskListId}/tasks`,
      { query },
    );
    return this.validateResponse(raw, PagedTaskResponseSchema);
  }

  async createTask(
    taskListId: string,
    task: { title: string; notes?: string; due?: string; parent?: string },
  ): Promise<GoogleTask> {
    const body: Record<string, unknown> = { title: task.title };
    if (task.notes !== undefined) {
      body.notes = task.notes;
    }
    if (task.due !== undefined) {
      body.due = task.due;
    }

    const requestOpts: RequestOptions = { body };
    if (task.parent !== undefined) {
      requestOpts.query = { parent: task.parent };
    }

    const raw = await this.request<unknown>(
      'POST',
      `/tasks/v1/lists/${taskListId}/tasks`,
      requestOpts,
    );
    return this.validateResponse(raw, GoogleTaskSchema);
  }

  async updateTask(
    taskListId: string,
    taskId: string,
    fields: Partial<Pick<GoogleTask, 'title' | 'notes' | 'status' | 'due' | 'completed'>>,
    etag: string,
  ): Promise<GoogleTask> {
    const raw = await this.request<unknown>(
      'PATCH',
      `/tasks/v1/lists/${taskListId}/tasks/${taskId}`,
      {
        body: fields,
        headers: { 'If-Match': etag },
      },
    );
    return this.validateResponse(raw, GoogleTaskSchema);
  }

  async deleteTask(taskListId: string, taskId: string): Promise<void> {
    try {
      await this.request<undefined>(
        'DELETE',
        `/tasks/v1/lists/${taskListId}/tasks/${taskId}`,
      );
    } catch (err: unknown) {
      if (err instanceof PermanentError && err.status === 404) {
        return; // Converged state -- resource already gone
      }
      throw err;
    }
  }

  async moveTask(
    taskListId: string,
    taskId: string,
    opts?: { parent?: string; previous?: string },
  ): Promise<GoogleTask> {
    const requestOpts: RequestOptions = {};
    const query: Record<string, string> = {};
    if (opts?.parent !== undefined) {
      query.parent = opts.parent;
    }
    if (opts?.previous !== undefined) {
      query.previous = opts.previous;
    }
    if (Object.keys(query).length > 0) {
      requestOpts.query = query;
    }

    const raw = await this.request<unknown>(
      'POST',
      `/tasks/v1/lists/${taskListId}/tasks/${taskId}/move`,
      requestOpts,
    );
    return this.validateResponse(raw, GoogleTaskSchema);
  }

  async clearCompletedTasks(taskListId: string): Promise<void> {
    await this.request<undefined>(
      'POST',
      `/tasks/v1/lists/${taskListId}/clear`,
    );
  }

  async getTask(taskListId: string, taskId: string): Promise<GoogleTask> {
    const raw = await this.request<unknown>(
      'GET',
      `/tasks/v1/lists/${taskListId}/tasks/${taskId}`,
    );
    return this.validateResponse(raw, GoogleTaskSchema);
  }
}
