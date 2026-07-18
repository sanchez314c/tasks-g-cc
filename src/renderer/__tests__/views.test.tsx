/**
 * views.test.tsx — Tests for ListView, TodayView, UpcomingView.
 * Mocks the state hooks to inject test data without requiring
 * the actual providers (which may not be implemented yet).
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ListView } from '../views/ListView';
import { TodayView } from '../views/TodayView';
import { UpcomingView } from '../views/UpcomingView';
import { makeTask, makeTaskList } from './mock-taskdeck';
import type { TaskContextValue } from '../state/task-context';
import type { Task, TaskList } from '../../shared/ipc-types';

// ── Mock the hooks module ──────────────────────────────────────────────

const mockUseTasks = vi.fn<() => TaskContextValue>();

vi.mock('../state/hooks', () => ({
  useAuth: vi.fn(() => ({
    authState: { status: 'authenticated' as const },
    login: vi.fn(),
    logout: vi.fn(),
  })),
  useTasks: () => mockUseTasks(),
  useSyncStatus: vi.fn(() => ({
    syncStatus: {
      state: 'idle' as const,
      isOffline: false,
      lastSync: null,
      lastError: null,
      pendingCount: 0,
    },
    syncNow: vi.fn(),
  })),
}));

// ── Helpers ────────────────────────────────────────────────────────────

function makeTaskContext(overrides: Partial<TaskContextValue> = {}): TaskContextValue {
  return {
    taskLists: [],
    tasks: [],
    selectedListId: null,
    currentView: 'list',
    selectList: vi.fn(),
    setView: vi.fn(),
    createTask: vi.fn().mockResolvedValue(makeTask()),
    updateTask: vi.fn().mockResolvedValue(makeTask()),
    deleteTask: vi.fn().mockResolvedValue({ opId: crypto.randomUUID() }),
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

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

// ═══════════════════════════════════════════════════════════════════════
// ListView
// ═══════════════════════════════════════════════════════════════════════

describe('ListView', () => {
  it('renders tasks from useTasks context', () => {
    const listId = 'list-001';
    const tasks: Task[] = [
      makeTask({ id: 'task-1', listId, title: 'Buy groceries', parent: null, position: '0' }),
      makeTask({ id: 'task-2', listId, title: 'Call dentist', parent: null, position: '1' }),
      makeTask({ id: 'task-3', listId, title: 'Pick up prescription', parent: null, position: '2' }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      selectedListId: listId,
    }));

    render(<ListView />);

    expect(screen.getByTestId('list-view')).toBeInTheDocument();
    expect(screen.getByTestId('task-list')).toBeInTheDocument();

    const rows = screen.getAllByTestId('task-row');
    expect(rows).toHaveLength(3);

    // Verify titles render in order
    const titles = screen.getAllByTestId('task-title');
    expect(titles[0]!.textContent).toBe('Buy groceries');
    expect(titles[1]!.textContent).toBe('Call dentist');
    expect(titles[2]!.textContent).toBe('Pick up prescription');
  });

  it('shows empty state when no tasks exist', () => {
    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks: [],
      selectedListId: 'list-001',
    }));

    render(<ListView />);
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
  });

  it('renders subtasks indented (tasks with parent get data-indent=true)', () => {
    const listId = 'list-001';
    const parentId = 'task-parent';
    const tasks: Task[] = [
      makeTask({ id: parentId, listId, title: 'Parent Task', parent: null, position: '0' }),
      makeTask({ id: 'task-child-1', listId, title: 'Child Task 1', parent: parentId, position: '0' }),
      makeTask({ id: 'task-child-2', listId, title: 'Child Task 2', parent: parentId, position: '1' }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      selectedListId: listId,
    }));

    render(<ListView />);

    const rows = screen.getAllByTestId('task-row');
    expect(rows).toHaveLength(3);

    // First row is parent -- not indented
    expect(rows[0]!.getAttribute('data-indent')).toBe('false');

    // Child rows are indented
    expect(rows[1]!.getAttribute('data-indent')).toBe('true');
    expect(rows[2]!.getAttribute('data-indent')).toBe('true');

    // Also verify CSS class
    expect(rows[1]!.classList.contains('task-row--indent')).toBe(true);
    expect(rows[2]!.classList.contains('task-row--indent')).toBe(true);
  });

  it('shows quick-add bar when list is selected', () => {
    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks: [],
      selectedListId: 'list-001',
    }));

    render(<ListView />);
    expect(screen.getByTestId('quick-add-bar')).toBeInTheDocument();
    expect(screen.getByTestId('quick-add-input')).toBeInTheDocument();
  });

  it('filters out deleted and hidden tasks', () => {
    const listId = 'list-001';
    const tasks: Task[] = [
      makeTask({ id: 'visible', listId, title: 'Visible', deleted: false, hidden: false }),
      makeTask({ id: 'deleted', listId, title: 'Deleted', deleted: true, hidden: false }),
      makeTask({ id: 'hidden', listId, title: 'Hidden', deleted: false, hidden: true }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      selectedListId: listId,
    }));

    render(<ListView />);
    const rows = screen.getAllByTestId('task-row');
    expect(rows).toHaveLength(1);
    expect(screen.getByText('Visible')).toBeInTheDocument();
  });

  it('ArrowDown moves selection to next task (task-row--selected class)', () => {
    const listId = 'list-kb';
    const tasks: Task[] = [
      makeTask({ id: 'kb-1', listId, title: 'Task Alpha', parent: null, position: '0' }),
      makeTask({ id: 'kb-2', listId, title: 'Task Beta', parent: null, position: '1' }),
      makeTask({ id: 'kb-3', listId, title: 'Task Gamma', parent: null, position: '2' }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      selectedListId: listId,
    }));

    render(<ListView />);

    const container = screen.getByTestId('list-view');

    // Initial state: no row selected (selectedIndex starts at -1)
    const rowsBefore = screen.getAllByTestId('task-row');
    for (const row of rowsBefore) {
      expect(row.classList.contains('task-row--selected')).toBe(false);
    }

    // ArrowDown: -1 -> 0 (first task selected)
    fireEvent.keyDown(container, { key: 'ArrowDown' });
    const rowsAfterFirst = screen.getAllByTestId('task-row');
    expect(rowsAfterFirst[0]!.classList.contains('task-row--selected')).toBe(true);
    expect(rowsAfterFirst[1]!.classList.contains('task-row--selected')).toBe(false);

    // ArrowDown again: 0 -> 1 (second task selected)
    fireEvent.keyDown(container, { key: 'ArrowDown' });
    const rowsAfterSecond = screen.getAllByTestId('task-row');
    expect(rowsAfterSecond[0]!.classList.contains('task-row--selected')).toBe(false);
    expect(rowsAfterSecond[1]!.classList.contains('task-row--selected')).toBe(true);
    expect(rowsAfterSecond[2]!.classList.contains('task-row--selected')).toBe(false);
  });

  it('Space on selected task calls completeTask for needsAction task', () => {
    const listId = 'list-kb';
    const mockCompleteTask = vi.fn().mockResolvedValue(makeTask({ status: 'completed' }));
    const tasks: Task[] = [
      makeTask({
        id: 'kb-sp-1', listId, title: 'Complete Me',
        status: 'needsAction', parent: null, position: '0',
      }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      selectedListId: listId,
      completeTask: mockCompleteTask,
    }));

    render(<ListView />);

    const container = screen.getByTestId('list-view');

    // Select first task
    fireEvent.keyDown(container, { key: 'ArrowDown' });
    // Press Space to toggle complete
    fireEvent.keyDown(container, { key: ' ' });

    expect(mockCompleteTask).toHaveBeenCalledWith('kb-sp-1');
  });

  it('Delete on selected task calls deleteTask', () => {
    const listId = 'list-kb';
    const mockDeleteTask = vi.fn().mockResolvedValue({ opId: 'op-del-1' });
    const tasks: Task[] = [
      makeTask({
        id: 'kb-del-1', listId, title: 'Delete Me',
        parent: null, position: '0',
      }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      selectedListId: listId,
      deleteTask: mockDeleteTask,
    }));

    render(<ListView />);

    const container = screen.getByTestId('list-view');

    // Select first task
    fireEvent.keyDown(container, { key: 'ArrowDown' });
    // Press Delete to remove
    fireEvent.keyDown(container, { key: 'Delete' });

    expect(mockDeleteTask).toHaveBeenCalledWith('kb-del-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// TodayView
// ═══════════════════════════════════════════════════════════════════════

describe('TodayView', () => {
  it('shows EmptyState when no tasks due today', () => {
    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks: [],
      taskLists: [],
    }));

    render(<TodayView />);
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    expect(screen.getByText('Nothing due today')).toBeInTheDocument();
  });

  it('groups tasks by list and shows list name', () => {
    const today = new Date();
    const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const list1: TaskList = makeTaskList({ id: 'list-A', title: 'Work' });
    const list2: TaskList = makeTaskList({ id: 'list-B', title: 'Personal' });

    const tasks: Task[] = [
      makeTask({ id: 't1', listId: 'list-A', title: 'Standup', due: todayStr }),
      makeTask({ id: 't2', listId: 'list-B', title: 'Gym', due: todayStr }),
      makeTask({ id: 't3', listId: 'list-A', title: 'Review PR', due: todayStr }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      taskLists: [list1, list2],
    }));

    render(<TodayView />);

    // Should have 2 groups
    const groups = screen.getAllByTestId('task-group');
    expect(groups).toHaveLength(2);

    // Group headers should show list names
    const headers = screen.getAllByTestId('task-group-header');
    expect(headers[0]!.textContent).toBe('Work');
    expect(headers[1]!.textContent).toBe('Personal');

    // Total 3 task rows
    expect(screen.getAllByTestId('task-row')).toHaveLength(3);
  });

  it('excludes tasks with different due dates', () => {
    const today = new Date();
    const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const tasks: Task[] = [
      makeTask({ id: 't1', listId: 'list-A', title: 'Today Task', due: todayStr }),
      makeTask({ id: 't2', listId: 'list-A', title: 'Tomorrow Task', due: '2099-12-31' }),
      makeTask({ id: 't3', listId: 'list-A', title: 'No Due', due: null }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      taskLists: [makeTaskList({ id: 'list-A', title: 'Work' })],
    }));

    render(<TodayView />);
    expect(screen.getAllByTestId('task-row')).toHaveLength(1);
    expect(screen.getByText('Today Task')).toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// UpcomingView
// ═══════════════════════════════════════════════════════════════════════

describe('UpcomingView', () => {
  it('shows EmptyState when no upcoming tasks', () => {
    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks: [],
      taskLists: [],
    }));

    render(<UpcomingView />);
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    expect(screen.getByText('All clear ahead')).toBeInTheDocument();
  });

  it('groups tasks by date with date headers', () => {
    const date1 = '2099-01-15';
    const date2 = '2099-01-20';

    const tasks: Task[] = [
      makeTask({ id: 'u1', listId: 'list-X', title: 'Task A', due: date1 }),
      makeTask({ id: 'u2', listId: 'list-X', title: 'Task B', due: date1 }),
      makeTask({ id: 'u3', listId: 'list-X', title: 'Task C', due: date2 }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      taskLists: [makeTaskList({ id: 'list-X', title: 'Planning' })],
    }));

    render(<UpcomingView />);

    // 2 date groups
    const groups = screen.getAllByTestId('task-group');
    expect(groups).toHaveLength(2);

    // Date headers exist
    const headers = screen.getAllByTestId('date-header');
    expect(headers).toHaveLength(2);

    // Total 3 rows
    expect(screen.getAllByTestId('task-row')).toHaveLength(3);
  });

  it('excludes tasks due today or earlier', () => {
    const today = new Date();
    const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const tasks: Task[] = [
      makeTask({ id: 'past', listId: 'list-X', title: 'Past', due: '2020-01-01' }),
      makeTask({ id: 'today', listId: 'list-X', title: 'Today', due: todayStr }),
      makeTask({ id: 'future', listId: 'list-X', title: 'Future', due: '2099-06-15' }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      taskLists: [makeTaskList({ id: 'list-X', title: 'Work' })],
    }));

    render(<UpcomingView />);
    expect(screen.getAllByTestId('task-row')).toHaveLength(1);
    expect(screen.getByText('Future')).toBeInTheDocument();
  });

  it('sorts groups by date ascending', () => {
    const date1 = '2099-03-01';
    const date2 = '2099-01-15';
    const date3 = '2099-06-30';

    const tasks: Task[] = [
      makeTask({ id: 'u1', listId: 'list-X', title: 'March', due: date1 }),
      makeTask({ id: 'u2', listId: 'list-X', title: 'January', due: date2 }),
      makeTask({ id: 'u3', listId: 'list-X', title: 'June', due: date3 }),
    ];

    mockUseTasks.mockReturnValue(makeTaskContext({
      tasks,
      taskLists: [makeTaskList({ id: 'list-X', title: 'Work' })],
    }));

    render(<UpcomingView />);

    const groups = screen.getAllByTestId('task-group');
    expect(groups).toHaveLength(3);

    // First task in each group should be in date order
    const rows = screen.getAllByTestId('task-row');
    const titles = rows.map((r) => r.querySelector('.task-title')?.textContent);
    expect(titles).toEqual(['January', 'March', 'June']);
  });
});
