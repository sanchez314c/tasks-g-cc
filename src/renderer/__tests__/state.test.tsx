/**
 * State layer tests: AuthContext, TaskContext, SyncContext, hooks.
 * Tests optimistic updates, push-event subscriptions, leak prevention.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  installMockTaskDeck,
  triggerAuthStateChanged,
  triggerSyncStatusChanged,
  triggerSyncChanged,
  makeTask,
  makeTaskList,
  DEFAULT_SYNC_STATUS,
} from './mock-taskdeck';
import { AuthProvider } from '../state/auth-context';
import { SyncProvider } from '../state/sync-context';
import { TaskProvider } from '../state/task-context';
import { useAuth, useTasks, useSyncStatus } from '../state/hooks';
import type { TaskDeckAPI, Task } from '../../shared/ipc-types';

let mockApi: TaskDeckAPI;

beforeEach(() => {
  mockApi = installMockTaskDeck();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ── Wrapper helpers ──────────────────────────────────────────────────

function AuthWrapper({ children }: { children: ReactNode }): ReactNode {
  return <AuthProvider>{children}</AuthProvider>;
}

function SyncWrapper({ children }: { children: ReactNode }): ReactNode {
  return <SyncProvider>{children}</SyncProvider>;
}

function AllProviders({ children }: { children: ReactNode }): ReactNode {
  return (
    <AuthProvider>
      <SyncProvider>
        <TaskProvider>{children}</TaskProvider>
      </SyncProvider>
    </AuthProvider>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// hooks.ts — context boundary checks
// ═══════════════════════════════════════════════════════════════════════

describe('hooks', () => {
  it('useAuth throws outside AuthProvider', () => {
    expect(() => renderHook(() => useAuth())).toThrow(
      'useAuth must be used within an AuthProvider',
    );
  });

  it('useTasks throws outside TaskProvider', () => {
    expect(() => renderHook(() => useTasks())).toThrow(
      'useTasks must be used within a TaskProvider',
    );
  });

  it('useSyncStatus throws outside SyncProvider', () => {
    expect(() => renderHook(() => useSyncStatus())).toThrow(
      'useSyncStatus must be used within a SyncProvider',
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════
// AuthContext
// ═══════════════════════════════════════════════════════════════════════

describe('AuthContext', () => {
  it('fetches initial auth status on mount', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(mockApi.authStatus).toHaveBeenCalledOnce();
      // authenticated=true from mock -> state should be authenticated
      expect(result.current.authState.status).toBe('authenticated');
    });
  });

  it('starts unauthenticated when authStatus returns false', async () => {
    vi.mocked(mockApi.authStatus).mockResolvedValue({ authenticated: false });

    const { result } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(result.current.authState.status).toBe('unauthenticated');
    });
  });

  it('login calls authStart and transitions to authenticated on success', async () => {
    vi.mocked(mockApi.authStatus).mockResolvedValue({ authenticated: false });

    const { result } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(result.current.authState.status).toBe('unauthenticated');
    });

    let loginResult: { success: boolean; error?: string };
    await act(async () => {
      loginResult = await result.current.login('test.apps.googleusercontent.com', 'secret');
    });

    expect(loginResult!.success).toBe(true);
    expect(result.current.authState.status).toBe('authenticated');
    expect(mockApi.authStart).toHaveBeenCalledWith({
      clientId: 'test.apps.googleusercontent.com',
      clientSecret: 'secret',
    });
  });

  it('login returns error and stays unauthenticated on failure', async () => {
    vi.mocked(mockApi.authStatus).mockResolvedValue({ authenticated: false });
    vi.mocked(mockApi.authStart).mockResolvedValue({ success: false, error: 'Bad credentials' });

    const { result } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(result.current.authState.status).toBe('unauthenticated');
    });

    let loginResult: { success: boolean; error?: string };
    await act(async () => {
      loginResult = await result.current.login('bad-id', 'bad-secret');
    });

    expect(loginResult!.success).toBe(false);
    expect(loginResult!.error).toBe('Bad credentials');
    expect(result.current.authState.status).toBe('unauthenticated');
  });

  it('logout calls authLogout and sets unauthenticated', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(result.current.authState.status).toBe('authenticated');
    });

    await act(async () => {
      await result.current.logout();
    });

    expect(mockApi.authLogout).toHaveBeenCalledOnce();
    expect(result.current.authState.status).toBe('unauthenticated');
  });

  it('updates state on push event', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(result.current.authState.status).toBe('authenticated');
    });

    act(() => {
      triggerAuthStateChanged({ status: 'revoked' });
    });

    expect(result.current.authState.status).toBe('revoked');
  });

  it('unsubscribes push listener on unmount (leak test)', async () => {
    const unsubscribe = vi.fn();
    vi.mocked(mockApi.onAuthStateChanged).mockReturnValue(unsubscribe);

    const { unmount } = renderHook(() => useAuth(), { wrapper: AuthWrapper });

    await waitFor(() => {
      expect(mockApi.onAuthStateChanged).toHaveBeenCalledOnce();
    });

    expect(unsubscribe).not.toHaveBeenCalled();

    unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// SyncContext
// ═══════════════════════════════════════════════════════════════════════

describe('SyncContext', () => {
  it('fetches initial sync status on mount', async () => {
    const { result } = renderHook(() => useSyncStatus(), { wrapper: SyncWrapper });

    await waitFor(() => {
      expect(mockApi.syncStatus).toHaveBeenCalledOnce();
    });

    expect(result.current.syncStatus.state).toBe('idle');
  });

  it('updates on push event', async () => {
    const { result } = renderHook(() => useSyncStatus(), { wrapper: SyncWrapper });

    await waitFor(() => {
      expect(result.current.syncStatus.state).toBe('idle');
    });

    act(() => {
      triggerSyncStatusChanged({
        ...DEFAULT_SYNC_STATUS,
        state: 'pushing',
        pendingCount: 5,
      });
    });

    expect(result.current.syncStatus.state).toBe('pushing');
    expect(result.current.syncStatus.pendingCount).toBe(5);
  });

  it('syncNow calls syncForce', async () => {
    const { result } = renderHook(() => useSyncStatus(), { wrapper: SyncWrapper });

    await act(async () => {
      await result.current.syncNow();
    });

    expect(mockApi.syncForce).toHaveBeenCalledOnce();
  });

  it('unsubscribes push listener on unmount (leak test)', async () => {
    const unsubscribe = vi.fn();
    vi.mocked(mockApi.onSyncStatusChanged).mockReturnValue(unsubscribe);

    const { unmount } = renderHook(() => useSyncStatus(), { wrapper: SyncWrapper });

    await waitFor(() => {
      expect(mockApi.onSyncStatusChanged).toHaveBeenCalledOnce();
    });

    expect(unsubscribe).not.toHaveBeenCalled();

    unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// TaskContext — optimistic updates
// ═══════════════════════════════════════════════════════════════════════

describe('TaskContext', () => {
  const list1 = makeTaskList({ id: 'list-1', title: 'Work' });
  const task1 = makeTask({ id: 'task-1', listId: 'list-1', title: 'Buy milk', status: 'needsAction' });

  beforeEach(() => {
    vi.mocked(mockApi.listTaskLists).mockResolvedValue([list1]);
    vi.mocked(mockApi.listTasks).mockResolvedValue([task1]);
  });

  it('fetches task lists on mount and selects first', async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.taskLists).toHaveLength(1);
      expect(result.current.selectedListId).toBe('list-1');
    });
  });

  it('fetches tasks for selected list', async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
      expect(result.current.tasks[0]?.title).toBe('Buy milk');
    });
  });

  it('completeTask optimistically updates status then confirms with server', async () => {
    const completed = makeTask({ id: 'task-1', listId: 'list-1', title: 'Buy milk', status: 'completed' });
    vi.mocked(mockApi.completeTask).mockResolvedValue(completed);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    await act(async () => {
      await result.current.completeTask('task-1');
    });

    // After IPC resolves, task should be completed
    expect(result.current.tasks[0]?.status).toBe('completed');
    expect(mockApi.completeTask).toHaveBeenCalledWith({ id: 'task-1' });
  });

  it('uncompleteTask optimistically updates status', async () => {
    // Start with a completed task
    const completedTask = makeTask({ id: 'task-c', listId: 'list-1', title: 'Done', status: 'completed' });
    vi.mocked(mockApi.listTasks).mockResolvedValue([completedTask]);
    const uncompleted = makeTask({ id: 'task-c', listId: 'list-1', title: 'Done', status: 'needsAction' });
    vi.mocked(mockApi.uncompleteTask).mockResolvedValue(uncompleted);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks[0]?.status).toBe('completed');
    });

    await act(async () => {
      await result.current.uncompleteTask('task-c');
    });

    expect(result.current.tasks[0]?.status).toBe('needsAction');
  });

  it('optimistic update rolls back on IPC rejection', async () => {
    vi.mocked(mockApi.completeTask).mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
      expect(result.current.tasks[0]?.status).toBe('needsAction');
    });

    // completeTask should throw, but status should rollback
    try {
      await act(async () => {
        await result.current.completeTask('task-1');
      });
    } catch {
      // expected to throw
    }

    // Status should be rolled back to needsAction
    expect(result.current.tasks[0]?.status).toBe('needsAction');
  });

  it('deleteTask optimistically removes task then confirms', async () => {
    const opId = crypto.randomUUID();
    vi.mocked(mockApi.deleteTask).mockResolvedValue({ opId });

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    await act(async () => {
      const res = await result.current.deleteTask('task-1');
      expect(res.opId).toBe(opId);
    });

    expect(result.current.tasks).toHaveLength(0);
  });

  it('re-fetches tasks on sync:changed push event for affected list', async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    // Update mock to return updated data
    const updatedTask = makeTask({ id: 'task-1', listId: 'list-1', title: 'Buy organic milk' });
    vi.mocked(mockApi.listTasks).mockResolvedValue([updatedTask]);
    vi.mocked(mockApi.listTaskLists).mockResolvedValue([list1]);

    act(() => {
      triggerSyncChanged({ listIds: ['list-1'] });
    });

    await waitFor(() => {
      expect(result.current.tasks[0]?.title).toBe('Buy organic milk');
    });
  });

  it('unsubscribes sync listener on unmount (leak test)', async () => {
    const unsubscribe = vi.fn();
    vi.mocked(mockApi.onSyncChanged).mockReturnValue(unsubscribe);

    const { unmount } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(mockApi.onSyncChanged).toHaveBeenCalledOnce();
    });

    expect(unsubscribe).not.toHaveBeenCalled();

    unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('createTask adds task optimistically then updates with server response', async () => {
    const serverTask = makeTask({ id: 'server-id', listId: 'list-1', title: 'New task' });
    vi.mocked(mockApi.createTask).mockResolvedValue(serverTask);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    await act(async () => {
      const created = await result.current.createTask({ listId: 'list-1', title: 'New task' });
      expect(created.id).toBe('server-id');
    });

    // Should have 2 tasks now (original + new)
    expect(result.current.tasks).toHaveLength(2);
    expect(result.current.tasks.some((t) => t.id === 'server-id')).toBe(true);
  });

  it('createTask rolls back on IPC rejection (with intermediate state check)', async () => {
    let rejectFn!: (err: Error) => void;
    vi.mocked(mockApi.createTask).mockImplementation(
      (): Promise<Task> => new Promise((_resolve, reject) => { rejectFn = reject; }),
    );

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    // Start create -- don't await, IPC is pending
    let createPromise: Promise<Task>;
    await act(async () => {
      createPromise = result.current.createTask({ listId: 'list-1', title: 'Pending Task' });
    });

    // Optimistic: task should appear immediately
    expect(result.current.tasks).toHaveLength(2);
    expect(result.current.tasks.some((t) => t.title === 'Pending Task')).toBe(true);

    // Reject the IPC call
    await act(async () => {
      rejectFn(new Error('Network failure'));
      await createPromise!.catch(() => { /* expected rejection */ });
    });

    // Rollback: only the original task should remain
    expect(result.current.tasks).toHaveLength(1);
    expect(result.current.tasks[0]?.title).toBe('Buy milk');
  });

  it('setView changes current view', async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.currentView).toBe('list');
    });

    act(() => {
      result.current.setView('today');
    });

    expect(result.current.currentView).toBe('today');
  });

  it('updateTask optimistically updates title then confirms with server', async () => {
    const updated = makeTask({ id: 'task-1', listId: 'list-1', title: 'Buy bread' });
    vi.mocked(mockApi.updateTask).mockResolvedValue(updated);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
      expect(result.current.tasks[0]?.title).toBe('Buy milk');
    });

    await act(async () => {
      const res = await result.current.updateTask({ id: 'task-1', title: 'Buy bread' });
      expect(res.title).toBe('Buy bread');
    });

    expect(result.current.tasks[0]?.title).toBe('Buy bread');
    expect(mockApi.updateTask).toHaveBeenCalledWith({ id: 'task-1', title: 'Buy bread' });
  });

  it('moveTask calls IPC and updates state with server result', async () => {
    const moved = makeTask({ id: 'task-1', listId: 'list-1', title: 'Buy milk', parent: 'parent-1' });
    vi.mocked(mockApi.moveTask).mockResolvedValue(moved);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    await act(async () => {
      const res = await result.current.moveTask({ id: 'task-1', parent: 'parent-1' });
      expect(res.parent).toBe('parent-1');
    });

    expect(result.current.tasks[0]?.parent).toBe('parent-1');
    expect(mockApi.moveTask).toHaveBeenCalledWith({ id: 'task-1', parent: 'parent-1' });
  });

  it('createTaskList adds new list to taskLists', async () => {
    const newList = makeTaskList({ id: 'list-new', title: 'Shopping' });
    vi.mocked(mockApi.createTaskList).mockResolvedValue(newList);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.taskLists).toHaveLength(1);
    });

    await act(async () => {
      const res = await result.current.createTaskList('Shopping');
      expect(res.title).toBe('Shopping');
    });

    expect(result.current.taskLists).toHaveLength(2);
    expect(result.current.taskLists[1]?.title).toBe('Shopping');
    expect(mockApi.createTaskList).toHaveBeenCalledWith({ title: 'Shopping' });
  });

  it('updateTaskList updates title in taskLists', async () => {
    const updated = makeTaskList({ id: 'list-1', title: 'Work Updated' });
    vi.mocked(mockApi.updateTaskList).mockResolvedValue(updated);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.taskLists).toHaveLength(1);
      expect(result.current.taskLists[0]?.title).toBe('Work');
    });

    await act(async () => {
      const res = await result.current.updateTaskList('list-1', 'Work Updated');
      expect(res.title).toBe('Work Updated');
    });

    expect(result.current.taskLists[0]?.title).toBe('Work Updated');
    expect(mockApi.updateTaskList).toHaveBeenCalledWith({ id: 'list-1', title: 'Work Updated' });
  });

  it('deleteTaskList removes list and selects next available', async () => {
    const list2 = makeTaskList({ id: 'list-2', title: 'Personal' });
    vi.mocked(mockApi.listTaskLists).mockResolvedValue([list1, list2]);
    vi.mocked(mockApi.listTasks).mockResolvedValue([]);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.taskLists).toHaveLength(2);
      expect(result.current.selectedListId).toBe('list-1');
    });

    await act(async () => {
      await result.current.deleteTaskList('list-1');
    });

    expect(result.current.taskLists).toHaveLength(1);
    expect(result.current.taskLists[0]?.id).toBe('list-2');
    expect(result.current.selectedListId).toBe('list-2');
    expect(mockApi.deleteTaskList).toHaveBeenCalledWith({ id: 'list-1' });
  });

  it('clearCompleted removes completed tasks from specified list', async () => {
    const completedTask = makeTask({
      id: 'task-c', listId: 'list-1', title: 'Done stuff', status: 'completed',
    });
    vi.mocked(mockApi.listTasks).mockResolvedValue([task1, completedTask]);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(2);
    });

    await act(async () => {
      await result.current.clearCompleted('list-1');
    });

    expect(result.current.tasks).toHaveLength(1);
    expect(result.current.tasks[0]?.id).toBe('task-1');
    expect(mockApi.clearCompleted).toHaveBeenCalledWith({ id: 'list-1' });
  });

  it('undoDelete restores deleted task to state', async () => {
    const restoredTask = makeTask({ id: 'task-del', listId: 'list-1', title: 'Restored Task' });
    vi.mocked(mockApi.undoDelete).mockResolvedValue(restoredTask);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    await act(async () => {
      result.current.undoDelete('task-del', 'op-123');
    });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(2);
      expect(result.current.tasks.some((t) => t.id === 'task-del')).toBe(true);
    });

    expect(mockApi.undoDelete).toHaveBeenCalledWith({ taskId: 'task-del', opId: 'op-123' });
  });

  it('selectList changes selectedListId and sets view to list', async () => {
    const list2 = makeTaskList({ id: 'list-2', title: 'Personal' });
    vi.mocked(mockApi.listTaskLists).mockResolvedValue([list1, list2]);
    vi.mocked(mockApi.listTasks).mockResolvedValue([]);

    const { result } = renderHook(() => useTasks(), { wrapper: AllProviders });

    await waitFor(() => {
      expect(result.current.selectedListId).toBe('list-1');
    });

    // Switch to a different view first
    act(() => {
      result.current.setView('today');
    });
    expect(result.current.currentView).toBe('today');

    // selectList should change both selectedListId and reset view
    act(() => {
      result.current.selectList('list-2');
    });

    expect(result.current.selectedListId).toBe('list-2');
    expect(result.current.currentView).toBe('list');
  });
});
