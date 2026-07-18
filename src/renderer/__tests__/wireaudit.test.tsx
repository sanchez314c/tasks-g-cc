/**
 * wireaudit.test.tsx -- Wire audit fix verification tests.
 * Tests for all wires fixed during FORGE Skill 19 audit:
 * 1. tasks:search preload bridge
 * 2. quickadd:submit route wiring
 * 3. diag:resolve-conflict buttons
 * 4. Undo-delete flow (UndoToast + opId capture)
 * 5. ListSelector sidebar mounting
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor, within } from '@testing-library/react';
import {
  installMockTaskDeck,
  makeTask,
  makeTaskList,
  makeConflict,
} from './mock-taskdeck';
import type { TaskDeckAPI, Conflict, TaskList } from '../../shared/ipc-types';
import type { TaskContextValue } from '../state/task-context';
import { OpQueueInspector } from '../views/OpQueueInspector';
import { ListView } from '../views/ListView';

// ── Mock hooks (top-level, hoisted by vitest) ─────────────────────────

const mockUseTasks = vi.fn<() => TaskContextValue>();

vi.mock('../state/hooks', () => ({
  useAuth: vi.fn(() => ({
    authState: { status: 'authenticated' as const },
    login: vi.fn().mockResolvedValue({ success: true }),
    logout: vi.fn().mockResolvedValue(undefined),
  })),
  useTasks: () => mockUseTasks(),
  useSyncStatus: vi.fn(() => ({
    syncStatus: {
      state: 'idle' as const,
      isOffline: false,
      lastSync: '2026-07-17T12:00:00Z',
      lastError: null,
      pendingCount: 0,
    },
    syncNow: vi.fn().mockResolvedValue(undefined),
  })),
}));

// Mock providers to passthrough (for App-level tests)
vi.mock('../state/auth-context', () => ({
  AuthContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../state/sync-context', () => ({
  SyncContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
  SyncProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../state/task-context', () => ({
  TaskContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
  TaskProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// Import App AFTER mocks (vi.mock hoists automatically)
import { App } from '../App';

// ── Helpers ───────────────────────────────────────────────────────────

function makeDefaultTaskContext(overrides: Partial<TaskContextValue> = {}): TaskContextValue {
  return {
    taskLists: [makeTaskList({ id: 'default-list', title: 'My Tasks' })],
    tasks: [],
    selectedListId: 'default-list',
    currentView: 'list',
    selectList: vi.fn(),
    setView: vi.fn(),
    createTask: vi.fn().mockResolvedValue(makeTask()),
    updateTask: vi.fn().mockResolvedValue(makeTask()),
    deleteTask: vi.fn().mockResolvedValue({ opId: 'undo-op-123' }),
    completeTask: vi.fn().mockResolvedValue(makeTask({ status: 'completed' })),
    uncompleteTask: vi.fn().mockResolvedValue(makeTask()),
    moveTask: vi.fn().mockResolvedValue(makeTask()),
    createTaskList: vi.fn().mockResolvedValue(makeTaskList()),
    updateTaskList: vi.fn().mockResolvedValue(makeTaskList()),
    deleteTaskList: vi.fn().mockResolvedValue(undefined),
    clearCompleted: vi.fn().mockResolvedValue(undefined),
    undoDelete: vi.fn(),
    ...overrides,
  };
}

// ── Setup/teardown ────────────────────────────────────────────────────

let mockApi: TaskDeckAPI;

beforeEach(() => {
  vi.clearAllMocks();
  mockApi = installMockTaskDeck();
  mockUseTasks.mockReturnValue(makeDefaultTaskContext());
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

// ═══════════════════════════════════════════════════════════════════════
// FIX 1: tasks:search preload bridge
// ═══════════════════════════════════════════════════════════════════════

describe('Wire Fix 1: tasks:search preload bridge', () => {
  it('searchTasks method exists on TaskDeckAPI mock', () => {
    expect(mockApi.searchTasks).toBeDefined();
    expect(typeof mockApi.searchTasks).toBe('function');
  });

  it('searchTasks is callable with query parameter', async () => {
    const result = await mockApi.searchTasks({ query: 'buy milk' });
    expect(result).toEqual([]);
    expect(mockApi.searchTasks).toHaveBeenCalledWith({ query: 'buy milk' });
  });

  it('searchTasks accepts optional listId parameter', async () => {
    const listId = crypto.randomUUID();
    await mockApi.searchTasks({ query: 'test', listId });
    expect(mockApi.searchTasks).toHaveBeenCalledWith({ query: 'test', listId });
  });
});

// ═══════════════════════════════════════════════════════════════════════
// FIX 2: quickadd:submit route wiring
// ═══════════════════════════════════════════════════════════════════════

describe('Wire Fix 2: quickadd:submit route wiring', () => {
  it('quick-add route fetches task lists on mount', async () => {
    const lists: TaskList[] = [
      makeTaskList({ id: 'qa-list-1', title: 'Work' }),
    ];
    (mockApi.listTaskLists as ReturnType<typeof vi.fn>).mockResolvedValue(lists);

    window.location.hash = '#/quick-add';

    render(<App />);

    await waitFor(() => {
      expect(mockApi.listTaskLists).toHaveBeenCalled();
    });
  });

  it('quick-add submits via quickAddSubmit IPC on Enter', async () => {
    const lists: TaskList[] = [
      makeTaskList({ id: 'qa-list-2', title: 'Personal' }),
    ];
    (mockApi.listTaskLists as ReturnType<typeof vi.fn>).mockResolvedValue(lists);

    window.location.hash = '#/quick-add';

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('quick-add-input')).toBeInTheDocument();
    });

    // Wait for list fetch to complete so selectedListId is set
    await waitFor(() => {
      expect(mockApi.listTaskLists).toHaveBeenCalled();
    });

    const input = screen.getByTestId('quick-add-input');

    await act(async () => {
      fireEvent.change(input, { target: { value: 'Buy groceries' } });
    });

    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });

    expect(mockApi.quickAddSubmit).toHaveBeenCalledWith({
      listId: 'qa-list-2',
      title: 'Buy groceries',
    });
  });

  it('quick-add window renders without crash', async () => {
    window.location.hash = '#/quick-add';

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('quick-add-window')).toBeInTheDocument();
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
// FIX 3: diag:resolve-conflict buttons
// ═══════════════════════════════════════════════════════════════════════

describe('Wire Fix 3: diag:resolve-conflict buttons', () => {
  const onClose = vi.fn();

  it('conflict rows have Accept Server and Reapply Local buttons', async () => {
    const conflicts: Conflict[] = [
      makeConflict({ id: 'c-resolve-1', taskId: 'task-111' }),
    ];
    (mockApi.diagConflicts as ReturnType<typeof vi.fn>).mockResolvedValue(conflicts);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('conflict-accept-server')).toBeInTheDocument();
      expect(screen.getByTestId('conflict-reapply-local')).toBeInTheDocument();
    });
  });

  it('Accept Server button calls diagResolveConflict with accept_server', async () => {
    const conflicts: Conflict[] = [
      makeConflict({ id: 'c-accept-1' }),
    ];
    (mockApi.diagConflicts as ReturnType<typeof vi.fn>).mockResolvedValue(conflicts);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('conflict-accept-server')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('conflict-accept-server'));
    });

    expect(mockApi.diagResolveConflict).toHaveBeenCalledWith({
      id: 'c-accept-1',
      action: 'accept_server',
    });
  });

  it('Reapply Local button calls diagResolveConflict with reapply_local', async () => {
    const conflicts: Conflict[] = [
      makeConflict({ id: 'c-reapply-1' }),
    ];
    (mockApi.diagConflicts as ReturnType<typeof vi.fn>).mockResolvedValue(conflicts);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('conflict-reapply-local')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('conflict-reapply-local'));
    });

    expect(mockApi.diagResolveConflict).toHaveBeenCalledWith({
      id: 'c-reapply-1',
      action: 'reapply_local',
    });
  });

  it('resolving conflict re-fetches diagnostic data', async () => {
    const conflicts: Conflict[] = [
      makeConflict({ id: 'c-refetch-1' }),
    ];
    (mockApi.diagConflicts as ReturnType<typeof vi.fn>).mockResolvedValue(conflicts);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('conflict-accept-server')).toBeInTheDocument();
    });

    // Initial load
    expect(mockApi.diagConflicts).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByTestId('conflict-accept-server'));
    });

    // Should re-fetch after resolve
    expect(mockApi.diagConflicts).toHaveBeenCalledTimes(2);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// FIX 4: Undo-delete flow
// ═══════════════════════════════════════════════════════════════════════

describe('Wire Fix 4: undo-delete flow', () => {
  it('shows UndoToast after deleting a task via keyboard', async () => {
    const listId = 'list-undo-1';
    const task = makeTask({
      id: 'task-undo-1',
      listId,
      title: 'Task to Delete',
      status: 'needsAction',
    });

    const ctx = makeDefaultTaskContext({
      tasks: [task],
      selectedListId: listId,
      currentView: 'list',
    });
    mockUseTasks.mockReturnValue(ctx);

    render(<ListView />);

    // Select the task row
    const taskRow = screen.getByTestId('task-row');
    fireEvent.click(taskRow);

    // Press Delete
    const listView = screen.getByTestId('list-view');

    await act(async () => {
      fireEvent.keyDown(listView, { key: 'Delete' });
    });

    // Wait for deleteTask to resolve
    await waitFor(() => {
      expect(ctx.deleteTask).toHaveBeenCalledWith('task-undo-1');
    });

    // UndoToast should appear - use role to find it
    await waitFor(() => {
      const toast = screen.getByRole('alert');
      expect(toast).toBeInTheDocument();
      expect(within(toast).getByText(/Task to Delete/)).toBeInTheDocument();
    });
  });

  it('clicking Undo calls undoDelete with correct taskId and opId', async () => {
    const listId = 'list-undo-2';
    const task = makeTask({
      id: 'task-undo-2',
      listId,
      title: 'Undoable Task',
      status: 'needsAction',
    });

    const ctx = makeDefaultTaskContext({
      tasks: [task],
      selectedListId: listId,
      currentView: 'list',
    });
    mockUseTasks.mockReturnValue(ctx);

    render(<ListView />);

    // Select and delete
    fireEvent.click(screen.getByTestId('task-row'));
    const listView = screen.getByTestId('list-view');

    await act(async () => {
      fireEvent.keyDown(listView, { key: 'Delete' });
    });

    // Wait for UndoToast
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    // Click Undo
    const undoBtn = screen.getByText('Undo');
    fireEvent.click(undoBtn);

    expect(ctx.undoDelete).toHaveBeenCalledWith('task-undo-2', 'undo-op-123');
  });

  it('clicking Undo removes the toast', async () => {
    const listId = 'list-undo-3';
    const task = makeTask({
      id: 'task-undo-3',
      listId,
      title: 'Dismiss Me',
      status: 'needsAction',
    });

    const ctx = makeDefaultTaskContext({
      tasks: [task],
      selectedListId: listId,
      currentView: 'list',
    });
    mockUseTasks.mockReturnValue(ctx);

    render(<ListView />);

    fireEvent.click(screen.getByTestId('task-row'));
    const listView = screen.getByTestId('list-view');

    await act(async () => {
      fireEvent.keyDown(listView, { key: 'Delete' });
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    // Click Undo to dismiss (which clears state)
    fireEvent.click(screen.getByText('Undo'));

    // Toast should be gone immediately (state cleared)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// FIX 5: ListSelector sidebar mounting
// ═══════════════════════════════════════════════════════════════════════

describe('Wire Fix 5: ListSelector sidebar mounting', () => {
  it('sidebar renders ListSelector with task lists', () => {
    const lists = [
      makeTaskList({ id: 'ls-1', title: 'Work' }),
      makeTaskList({ id: 'ls-2', title: 'Personal' }),
    ];

    mockUseTasks.mockReturnValue(makeDefaultTaskContext({
      taskLists: lists,
      selectedListId: 'ls-1',
      currentView: 'list',
    }));

    render(<App />);

    // Sidebar should contain list titles
    const sidebar = screen.getByTestId('sidebar');
    expect(sidebar).toBeInTheDocument();

    // ListSelector renders list items
    expect(screen.getByText('Work')).toBeInTheDocument();
    expect(screen.getByText('Personal')).toBeInTheDocument();
  });

  it('sidebar New List button is present', () => {
    mockUseTasks.mockReturnValue(makeDefaultTaskContext({
      taskLists: [makeTaskList({ id: 'ls-3', title: 'Tasks' })],
      selectedListId: 'ls-3',
      currentView: 'list',
    }));

    render(<App />);

    expect(screen.getByText('New List')).toBeInTheDocument();
  });

  it('sidebar Today/Upcoming views are clickable', () => {
    const ctx = makeDefaultTaskContext({
      taskLists: [makeTaskList({ id: 'ls-4', title: 'Tasks' })],
      selectedListId: 'ls-4',
      currentView: 'list',
    });
    mockUseTasks.mockReturnValue(ctx);

    render(<App />);

    // ListSelector provides Today and Upcoming buttons in the sidebar
    const todayBtn = screen.getByLabelText('Today view');
    fireEvent.click(todayBtn);
    expect(ctx.setView).toHaveBeenCalledWith('today');
  });
});
