/**
 * src/main/google-tasks-client.ts
 *
 * Google Tasks REST API client. Wraps all 11 endpoints with auth header
 * injection, single immediate retry for 5xx/network errors, 403 reason
 * inspection, and DELETE 404 = success semantics.
 */

import { TaskDeckError } from '../shared/ipc-types.js';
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

// ─── Client ─────────────────────────────────────────────────────────────────

export class GoogleTasksClient {
  private readonly getAccessToken: () => Promise<string>;

  constructor(getAccessToken: () => Promise<string>) {
    this.getAccessToken = getAccessToken;
    void this.getAccessToken; // Read to satisfy noUnusedLocals; used by methods when implemented
  }

  // ── Task Lists (4 endpoints) ──────────────────────────────────────

  listTaskLists(): Promise<PagedResponse<GoogleTaskList>> {
    throw new Error('NotImplemented: GoogleTasksClient.listTaskLists -- Skill 11');
  }

  createTaskList(_title: string): Promise<GoogleTaskList> {
    throw new Error('NotImplemented: GoogleTasksClient.createTaskList -- Skill 11');
  }

  updateTaskList(_id: string, _title: string, _etag: string): Promise<GoogleTaskList> {
    throw new Error('NotImplemented: GoogleTasksClient.updateTaskList -- Skill 11');
  }

  deleteTaskList(_id: string): Promise<void> {
    throw new Error('NotImplemented: GoogleTasksClient.deleteTaskList -- Skill 11');
  }

  // ── Tasks (7 endpoints) ───────────────────────────────────────────

  listTasks(
    _taskListId: string,
    _opts?: {
      updatedMin?: string;
      showDeleted?: boolean;
      showHidden?: boolean;
      pageToken?: string;
      maxResults?: number;
    },
  ): Promise<PagedResponse<GoogleTask>> {
    throw new Error('NotImplemented: GoogleTasksClient.listTasks -- Skill 11');
  }

  createTask(
    _taskListId: string,
    _task: { title: string; notes?: string; due?: string; parent?: string },
  ): Promise<GoogleTask> {
    throw new Error('NotImplemented: GoogleTasksClient.createTask -- Skill 11');
  }

  updateTask(
    _taskListId: string,
    _taskId: string,
    _fields: Partial<Pick<GoogleTask, 'title' | 'notes' | 'status' | 'due' | 'completed'>>,
    _etag: string,
  ): Promise<GoogleTask> {
    throw new Error('NotImplemented: GoogleTasksClient.updateTask -- Skill 11');
  }

  deleteTask(_taskListId: string, _taskId: string): Promise<void> {
    throw new Error('NotImplemented: GoogleTasksClient.deleteTask -- Skill 11');
  }

  moveTask(
    _taskListId: string,
    _taskId: string,
    _opts?: { parent?: string; previous?: string },
  ): Promise<GoogleTask> {
    throw new Error('NotImplemented: GoogleTasksClient.moveTask -- Skill 11');
  }

  clearCompletedTasks(_taskListId: string): Promise<void> {
    throw new Error('NotImplemented: GoogleTasksClient.clearCompletedTasks -- Skill 11');
  }

  getTask(_taskListId: string, _taskId: string): Promise<GoogleTask> {
    throw new Error('NotImplemented: GoogleTasksClient.getTask -- Skill 11');
  }
}
