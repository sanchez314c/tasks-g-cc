/**
 * src/main/google-tasks-client.test.ts
 *
 * TDD tests for GoogleTasksClient. Covers all 11 endpoints, retry taxonomy
 * (401 refresh, 5xx, network error), error classification (400, 403, 404,
 * 410, 412, 429), DELETE 404 = success, pagination, If-Match, and
 * malformed-JSON handling.
 *
 * Uses vi.stubGlobal('fetch', ...) -- no real network.
 * Uses fake timers for retry delay assertions.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  GoogleTasksClient,
  ApiError,
  AuthError,
  RateLimitError,
  PermanentError,
  TransientError,
  ConflictError,
  StaleCursorError,
} from './google-tasks-client.js';
import type { GoogleTask, GoogleTaskList, PagedResponse } from '../shared/ipc-types.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

const BASE = 'https://tasks.googleapis.com';

function jsonResponse(
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: new Headers({
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    }),
  });
}

function emptyResponse(status: number): Response {
  return new Response(null, { status });
}

function malformedResponse(status: number): Response {
  return new Response('NOT JSON {{{{', {
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
  });
}

const SAMPLE_TASKLIST: GoogleTaskList = {
  id: 'list-001',
  title: 'My List',
  etag: '"etag-abc"',
  updated: '2026-07-17T00:00:00.000Z',
};

const SAMPLE_TASK: GoogleTask = {
  id: 'task-001',
  title: 'Buy milk',
  status: 'needsAction',
  position: '00000000000000000001',
  etag: '"etag-xyz"',
  updated: '2026-07-17T12:00:00.000Z',
};

// ─── Test Suite ─────────────────────────────────────────────────────────────

describe('GoogleTasksClient', () => {
  let client: GoogleTasksClient;
  let getAccessToken: ReturnType<typeof vi.fn>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    getAccessToken = vi.fn(() => Promise.resolve('test-token'));
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    client = new GoogleTasksClient(getAccessToken as () => Promise<string>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // ── Auth Header Injection ───────────────────────────────────────────

  describe('auth header injection', () => {
    it('sends Authorization: Bearer {token} header on every request', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTaskLists();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/tasks/v1/users/@me/lists`);
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer test-token');
    });

    it('calls getAccessToken before each request', async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(200, { items: [] }))
        .mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTaskLists();
      await client.listTaskLists();

      expect(getAccessToken).toHaveBeenCalledTimes(2);
    });
  });

  // ── Task Lists ──────────────────────────────────────────────────────

  describe('listTaskLists', () => {
    it('sends GET to /tasks/v1/users/@me/lists', async () => {
      const body: PagedResponse<GoogleTaskList> = {
        items: [SAMPLE_TASKLIST],
      };
      fetchMock.mockResolvedValueOnce(jsonResponse(200, body));

      const result = await client.listTaskLists();

      expect(result.items).toHaveLength(1);
      expect(result.items?.[0]?.title).toBe('My List');
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/tasks/v1/users/@me/lists`);
      expect(init.method).toBe('GET');
    });

    it('returns empty items when server returns no items key', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));

      const result = await client.listTaskLists();

      expect(result.items).toBeUndefined();
    });
  });

  describe('createTaskList', () => {
    it('sends POST with title in body', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASKLIST));

      const result = await client.createTaskList('New List');

      expect(result.title).toBe('My List'); // from mock response
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/tasks/v1/users/@me/lists`);
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ title: 'New List' });
    });
  });

  describe('updateTaskList', () => {
    it('sends PATCH with title body and If-Match etag header', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASKLIST));

      await client.updateTaskList('list-001', 'Renamed', '"old-etag"');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/tasks/v1/users/@me/lists/list-001`);
      expect(init.method).toBe('PATCH');
      const headers = init.headers as Record<string, string>;
      expect(headers['If-Match']).toBe('"old-etag"');
      expect(JSON.parse(init.body as string)).toEqual({ title: 'Renamed' });
    });
  });

  describe('deleteTaskList', () => {
    it('sends DELETE to /tasks/v1/users/@me/lists/{id}', async () => {
      fetchMock.mockResolvedValueOnce(emptyResponse(204));

      await client.deleteTaskList('list-001');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/tasks/v1/users/@me/lists/list-001`);
      expect(init.method).toBe('DELETE');
    });

    it('treats 404 as success (converged state)', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(404, { error: 'Not found' }));

      // Should NOT throw
      await expect(client.deleteTaskList('gone-list')).resolves.toBeUndefined();
    });
  });

  // ── Tasks ───────────────────────────────────────────────────────────

  describe('listTasks', () => {
    it('sends GET with default maxResults=100', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { items: [SAMPLE_TASK] }),
      );

      const result = await client.listTasks('list-001');

      const [url] = fetchMock.mock.calls[0] as [string];
      const parsed = new URL(url);
      expect(parsed.pathname).toBe('/tasks/v1/lists/list-001/tasks');
      expect(parsed.searchParams.get('maxResults')).toBe('100');
      expect(result.items).toHaveLength(1);
    });

    it('passes optional query params: updatedMin, showDeleted, showHidden, pageToken', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTasks('list-001', {
        updatedMin: '2026-07-01T00:00:00Z',
        showDeleted: true,
        showHidden: true,
        pageToken: 'page2-token',
        maxResults: 50,
      });

      const [url] = fetchMock.mock.calls[0] as [string];
      const parsed = new URL(url);
      expect(parsed.searchParams.get('updatedMin')).toBe(
        '2026-07-01T00:00:00Z',
      );
      expect(parsed.searchParams.get('showDeleted')).toBe('true');
      expect(parsed.searchParams.get('showHidden')).toBe('true');
      expect(parsed.searchParams.get('pageToken')).toBe('page2-token');
      expect(parsed.searchParams.get('maxResults')).toBe('50');
    });

    it('returns nextPageToken enabling page-drain by caller', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(200, {
            items: [SAMPLE_TASK],
            nextPageToken: 'tok-page2',
          }),
        )
        .mockResolvedValueOnce(jsonResponse(200, { items: [SAMPLE_TASK] }));

      const page1 = await client.listTasks('list-001');
      expect(page1.nextPageToken).toBe('tok-page2');

      const page2 = await client.listTasks('list-001', {
        pageToken: 'tok-page2',
      });
      expect(page2.nextPageToken).toBeUndefined();
    });
  });

  describe('createTask', () => {
    it('sends POST with task body', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASK));

      const result = await client.createTask('list-001', {
        title: 'New Task',
      });

      expect(result.id).toBe('task-001');
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/tasks/v1/lists/list-001/tasks');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ title: 'New Task' });
    });

    it('sends parent as query param and notes/due in body', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASK));

      await client.createTask('list-001', {
        title: 'Subtask',
        notes: 'Some notes',
        due: '2026-08-01',
        parent: 'parent-task-id',
      });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const parsed = new URL(url);
      expect(parsed.searchParams.get('parent')).toBe('parent-task-id');
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body.title).toBe('Subtask');
      expect(body.notes).toBe('Some notes');
      expect(body.due).toBe('2026-08-01');
      // parent should NOT be in body
      expect(body.parent).toBeUndefined();
    });
  });

  describe('updateTask', () => {
    it('sends PATCH with fields body and If-Match etag', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASK));

      await client.updateTask('list-001', 'task-001', { title: 'Updated' }, '"etag-v2"');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        `${BASE}/tasks/v1/lists/list-001/tasks/task-001`,
      );
      expect(init.method).toBe('PATCH');
      const headers = init.headers as Record<string, string>;
      expect(headers['If-Match']).toBe('"etag-v2"');
      expect(JSON.parse(init.body as string)).toEqual({ title: 'Updated' });
    });
  });

  describe('deleteTask', () => {
    it('sends DELETE to correct URL', async () => {
      fetchMock.mockResolvedValueOnce(emptyResponse(204));

      await client.deleteTask('list-001', 'task-001');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        `${BASE}/tasks/v1/lists/list-001/tasks/task-001`,
      );
      expect(init.method).toBe('DELETE');
    });

    it('treats 404 as success (converged state)', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(404, { error: 'Not found' }),
      );

      await expect(
        client.deleteTask('list-001', 'gone-task'),
      ).resolves.toBeUndefined();
    });

    it('rethrows non-404 errors normally', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(400, { error: 'Bad request' }),
      );

      await expect(
        client.deleteTask('list-001', 'task-001'),
      ).rejects.toBeInstanceOf(PermanentError);
    });
  });

  describe('moveTask', () => {
    it('sends POST to /move with parent and previous as query params', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASK));

      await client.moveTask('list-001', 'task-001', {
        parent: 'parent-id',
        previous: 'prev-id',
      });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const parsed = new URL(url);
      expect(parsed.pathname).toBe(
        '/tasks/v1/lists/list-001/tasks/task-001/move',
      );
      expect(init.method).toBe('POST');
      expect(parsed.searchParams.get('parent')).toBe('parent-id');
      expect(parsed.searchParams.get('previous')).toBe('prev-id');
    });

    it('works without opts (no query params)', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASK));

      const result = await client.moveTask('list-001', 'task-001');

      expect(result.id).toBe('task-001');
      const [url] = fetchMock.mock.calls[0] as [string];
      const parsed = new URL(url);
      expect(parsed.searchParams.toString()).toBe('');
    });
  });

  describe('clearCompletedTasks', () => {
    it('sends POST to /clear endpoint', async () => {
      fetchMock.mockResolvedValueOnce(emptyResponse(204));

      await client.clearCompletedTasks('list-001');

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/tasks/v1/lists/list-001/clear`);
      expect(init.method).toBe('POST');
    });
  });

  describe('getTask', () => {
    it('sends GET to /tasks/{taskId}', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASK));

      const result = await client.getTask('list-001', 'task-001');

      expect(result.id).toBe('task-001');
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        `${BASE}/tasks/v1/lists/list-001/tasks/task-001`,
      );
      expect(init.method).toBe('GET');
    });
  });

  // ── Retry: 401 (token refresh) ─────────────────────────────────────

  describe('retry: 401 token refresh', () => {
    it('re-fetches token and retries on 401, succeeds on second attempt', async () => {
      getAccessToken
        .mockResolvedValueOnce('expired-token')
        .mockResolvedValueOnce('fresh-token');

      fetchMock
        .mockResolvedValueOnce(jsonResponse(401, { error: 'Unauthorized' }))
        .mockResolvedValueOnce(
          jsonResponse(200, { items: [SAMPLE_TASKLIST] }),
        );

      const result = await client.listTaskLists();

      expect(result.items).toHaveLength(1);
      expect(getAccessToken).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Verify second fetch used fresh token
      const [, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      const headers = secondInit.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer fresh-token');
    });

    it('throws AuthError when retry also returns 401', async () => {
      getAccessToken
        .mockResolvedValueOnce('expired-token')
        .mockResolvedValueOnce('still-expired-token');

      fetchMock
        .mockResolvedValueOnce(jsonResponse(401, { error: 'Unauthorized' }))
        .mockResolvedValueOnce(jsonResponse(401, { error: 'Still unauthorized' }));

      await expect(client.listTaskLists()).rejects.toBeInstanceOf(AuthError);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  // ── Retry: 5xx ──────────────────────────────────────────────────────

  describe('retry: 5xx', () => {
    it('retries once after 500ms delay on 5xx, succeeds on retry', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockResolvedValueOnce(jsonResponse(500, { error: 'ISE' }))
        .mockResolvedValueOnce(
          jsonResponse(200, { items: [SAMPLE_TASKLIST] }),
        );

      const promise = client.listTaskLists();
      await vi.advanceTimersByTimeAsync(500);
      const result = await promise;

      expect(result.items).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('throws TransientError when both attempts return 5xx', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockResolvedValueOnce(jsonResponse(500, { error: 'ISE' }))
        .mockResolvedValueOnce(
          jsonResponse(503, { error: 'Service Unavailable' }),
        );

      const promise = client.listTaskLists();
      // Attach catch BEFORE advancing timer to prevent unhandled rejection
      const errPromise = promise.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(500);

      const err = await errPromise as TransientError;
      expect(err).toBeInstanceOf(TransientError);
      expect(err.status).toBe(503);
    });

    it('waits 500ms before retry (not immediately)', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockResolvedValueOnce(jsonResponse(502, { error: 'Bad Gateway' }))
        .mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      const promise = client.listTaskLists();

      // After 499ms, the retry should NOT have fired yet
      await vi.advanceTimersByTimeAsync(499);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // At 500ms, the retry fires
      await vi.advanceTimersByTimeAsync(1);
      await promise;
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  // ── Retry: Network Error ────────────────────────────────────────────

  describe('retry: network error', () => {
    it('retries once after 500ms on network error, succeeds', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      const promise = client.listTaskLists();
      await vi.advanceTimersByTimeAsync(500);
      const result = await promise;

      expect(result.items).toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('throws TransientError when both attempts fail with network error', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockRejectedValueOnce(new TypeError('ECONNREFUSED'))
        .mockRejectedValueOnce(new TypeError('ETIMEDOUT'));

      const promise = client.listTaskLists();
      // Attach catch BEFORE advancing timer to prevent unhandled rejection
      const errPromise = promise.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(500);

      const err = await errPromise as TransientError;
      expect(err).toBeInstanceOf(TransientError);
      expect(err.status).toBe(0);
    });
  });

  // ── Error Classification ────────────────────────────────────────────

  describe('error classification', () => {
    it('throws PermanentError on 400 (poison)', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(400, { error: { message: 'Invalid value' } }),
      );

      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as PermanentError;
      expect(err).toBeInstanceOf(PermanentError);
      expect(err.status).toBe(400);
    });

    it('throws RateLimitError on 429 with Retry-After header', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(429, { error: 'Too many requests' }, { 'Retry-After': '30' }),
      );

      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as RateLimitError;

      expect(err).toBeInstanceOf(RateLimitError);
      expect(err.status).toBe(429);
      expect(err.retryAfter).toBe(30);
    });

    it('throws RateLimitError on 429 without Retry-After header', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(429, { error: 'Too many requests' }),
      );

      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as RateLimitError;

      expect(err).toBeInstanceOf(RateLimitError);
      expect(err.retryAfter).toBeNull();
    });

    it('throws RateLimitError on 403 rateLimitExceeded', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(403, {
          error: {
            errors: [{ reason: 'rateLimitExceeded', domain: 'usageLimits' }],
            message: 'Rate Limit Exceeded',
          },
        }),
      );

      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as RateLimitError;

      expect(err).toBeInstanceOf(RateLimitError);
      expect(err.status).toBe(403);
    });

    it('throws RateLimitError on 403 userRateLimitExceeded', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(403, {
          error: {
            errors: [{ reason: 'userRateLimitExceeded' }],
          },
        }),
      );

      await expect(client.listTaskLists()).rejects.toBeInstanceOf(
        RateLimitError,
      );
    });

    it('throws PermanentError on 403 without rate-limit reason', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(403, {
          error: {
            errors: [{ reason: 'insufficientPermissions' }],
            message: 'Forbidden',
          },
        }),
      );

      await expect(client.listTaskLists()).rejects.toBeInstanceOf(
        PermanentError,
      );
    });

    it('throws StaleCursorError on 410', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(410, { error: 'Gone' }),
      );

      await expect(client.listTasks('list-001')).rejects.toBeInstanceOf(
        StaleCursorError,
      );
    });

    it('throws ConflictError on 412', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(412, { error: 'Precondition Failed' }),
      );

      await expect(
        client.updateTask('list-001', 'task-001', { title: 'x' }, '"stale"'),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('throws PermanentError on 404 for GET (not DELETE)', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(404, { error: 'Not found' }),
      );

      await expect(
        client.getTask('list-001', 'missing-task'),
      ).rejects.toBeInstanceOf(PermanentError);
    });

    it('throws ApiError for unclassified status codes', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(418, { error: "I'm a teapot" }),
      );

      await expect(client.listTaskLists()).rejects.toBeInstanceOf(ApiError);
    });
  });

  // ── Malformed JSON ──────────────────────────────────────────────────

  describe('malformed JSON handling', () => {
    it('handles non-JSON error body gracefully (returns null body)', async () => {
      fetchMock.mockResolvedValueOnce(malformedResponse(400));

      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as PermanentError;

      expect(err).toBeInstanceOf(PermanentError);
      expect(err.body).toBeNull();
    });

    it('handles non-JSON success body (throws PermanentError from validation)', async () => {
      fetchMock.mockResolvedValueOnce(malformedResponse(200));

      // Zod validation rejects unparseable response bodies
      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as PermanentError;
      expect(err).toBeInstanceOf(PermanentError);
      expect(err.message).toContain('API response validation failed');
    });

    it('handles 403 with non-JSON body as PermanentError (not RateLimitError)', async () => {
      fetchMock.mockResolvedValueOnce(malformedResponse(403));

      const err = await client
        .listTaskLists()
        .catch((e: unknown) => e) as PermanentError;

      // Can't extract reason from non-JSON body, so defaults to PermanentError
      expect(err).toBeInstanceOf(PermanentError);
      expect(err).not.toBeInstanceOf(RateLimitError);
    });
  });

  // ── Content-Type header ─────────────────────────────────────────────

  describe('Content-Type header', () => {
    it('sets Content-Type: application/json when body is present', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, SAMPLE_TASKLIST));

      await client.createTaskList('Test');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Content-Type']).toBe('application/json');
    });

    it('omits Content-Type when no body (GET request)', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTaskLists();

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['Content-Type']).toBeUndefined();
    });
  });

  // ── Edge Cases ──────────────────────────────────────────────────────

  describe('edge cases', () => {
    it('handles 204 No Content response (void endpoints)', async () => {
      fetchMock.mockResolvedValueOnce(emptyResponse(204));

      await expect(
        client.clearCompletedTasks('list-001'),
      ).resolves.toBeUndefined();
    });

    it('handles 401 retry where retry itself gets a network error', async () => {
      getAccessToken
        .mockResolvedValueOnce('expired-token')
        .mockResolvedValueOnce('fresh-token');

      fetchMock
        .mockResolvedValueOnce(jsonResponse(401, { error: 'Unauthorized' }))
        .mockRejectedValueOnce(new TypeError('Network down'));

      await expect(client.listTaskLists()).rejects.toBeInstanceOf(
        TransientError,
      );
    });

    it('handles showDeleted=false and showHidden=false by omitting params', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTasks('list-001', {
        showDeleted: false,
        showHidden: false,
      });

      const [url] = fetchMock.mock.calls[0] as [string];
      const parsed = new URL(url);
      expect(parsed.searchParams.has('showDeleted')).toBe(false);
      expect(parsed.searchParams.has('showHidden')).toBe(false);
    });
  });

  // ── Security Enforcement (Skills 12-15) ───────────────────────────────

  describe('security enforcement', () => {
    it('sends User-Agent header on every request', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTaskLists();

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['User-Agent']).toBe('TaskDeck/0.1.0 (Electron)');
    });

    it('includes AbortSignal timeout on requests', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }));

      await client.listTaskLists();

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.signal).toBeDefined();
    });

    it('rejects malformed Google Task response via Zod', async () => {
      // Missing required 'etag' field
      const badTask = {
        id: 't1',
        title: 'Test',
        status: 'needsAction',
        position: '0',
        updated: '2026-01-01T00:00:00Z',
        // no etag
      };
      fetchMock.mockResolvedValueOnce(jsonResponse(200, badTask));

      await expect(
        client.getTask('list-1', 't1'),
      ).rejects.toBeInstanceOf(PermanentError);
    });

    it('rejects malformed Google TaskList response via Zod', async () => {
      // Missing required 'updated' field
      const badList = {
        id: 'tl1',
        title: 'Test',
        etag: '"e1"',
        // no updated
      };
      fetchMock.mockResolvedValueOnce(jsonResponse(200, badList));

      await expect(
        client.createTaskList('Test'),
      ).rejects.toBeInstanceOf(PermanentError);
    });

    it('accepts valid Google Task response through Zod', async () => {
      const validTask = {
        id: 't1',
        title: 'Test',
        status: 'needsAction',
        position: '00001',
        etag: '"abc"',
        updated: '2026-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(jsonResponse(200, validTask));

      const result = await client.getTask('list-1', 't1');
      expect(result.id).toBe('t1');
      expect(result.etag).toBe('"abc"');
    });
  });
});
