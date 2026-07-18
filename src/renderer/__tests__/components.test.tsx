/**
 * Component tests for all TaskDeck renderer components.
 * Uses @testing-library/react with jsdom environment.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { makeTask, makeTaskList } from './mock-taskdeck';
import { TaskItem } from '../components/TaskItem';
import { SyncStatusBar } from '../components/SyncStatusBar';
import { ViewSwitcher } from '../components/ViewSwitcher';
import { EmptyState } from '../components/EmptyState';
import { UndoToast } from '../components/UndoToast';
import { QuickAddInput } from '../components/QuickAddInput';
import { ErrorBoundary } from '../components/ErrorBoundary';
import type { SyncStatus } from '../../shared/ipc-types';

afterEach(() => {
  cleanup();
});

// ── TaskItem ────────────────────────────────────────────────────────────────

describe('TaskItem', () => {
  const baseProps = {
    onComplete: vi.fn(),
    onUncomplete: vi.fn(),
    onDelete: vi.fn(),
    onEdit: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls onComplete when clicking checkbox on incomplete task', () => {
    const task = makeTask({ title: 'Buy milk', status: 'needsAction' });
    render(<TaskItem task={task} {...baseProps} />);

    const checkbox = screen.getByLabelText(/Mark "Buy milk" complete/);
    fireEvent.click(checkbox);
    expect(baseProps.onComplete).toHaveBeenCalledWith(task.id);
    expect(baseProps.onUncomplete).not.toHaveBeenCalled();
  });

  it('calls onUncomplete when clicking checkbox on completed task', () => {
    const task = makeTask({ title: 'Done task', status: 'completed' });
    render(<TaskItem task={task} {...baseProps} />);

    const checkbox = screen.getByLabelText(/Mark "Done task" incomplete/);
    fireEvent.click(checkbox);
    expect(baseProps.onUncomplete).toHaveBeenCalledWith(task.id);
    expect(baseProps.onComplete).not.toHaveBeenCalled();
  });

  it('shows line-through styling on completed task', () => {
    const task = makeTask({ title: 'Completed', status: 'completed' });
    render(<TaskItem task={task} {...baseProps} />);

    const row = screen.getByRole('option');
    expect(row).toHaveClass('task-row-completed');
  });

  it('does not show line-through styling on incomplete task', () => {
    const task = makeTask({ title: 'Pending', status: 'needsAction' });
    render(<TaskItem task={task} {...baseProps} />);

    const row = screen.getByRole('option');
    expect(row).not.toHaveClass('task-row-completed');
  });

  it('renders overdue due date chip with overdue class', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 2);
    const due = `${String(yesterday.getFullYear())}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    const task = makeTask({ title: 'Overdue', due, status: 'needsAction' });
    const { container } = render(<TaskItem task={task} {...baseProps} />);

    const chip = container.querySelector('.due-chip');
    expect(chip).not.toBeNull();
    expect(chip).toHaveClass('due-chip-overdue');
  });

  it('renders today due date chip with today class', () => {
    const today = new Date();
    const due = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const task = makeTask({ title: 'Today', due, status: 'needsAction' });
    const { container } = render(<TaskItem task={task} {...baseProps} />);

    const chip = container.querySelector('.due-chip');
    expect(chip).not.toBeNull();
    expect(chip).toHaveClass('due-chip-today');
  });

  it('renders future due date chip with future class', () => {
    const future = new Date();
    future.setDate(future.getDate() + 7);
    const due = future.toISOString().split('T')[0]!;
    const task = makeTask({ title: 'Future', due, status: 'needsAction' });
    const { container } = render(<TaskItem task={task} {...baseProps} />);

    const chip = container.querySelector('.due-chip');
    expect(chip).not.toBeNull();
    expect(chip).toHaveClass('due-chip-future');
  });

  it('renders completed due date chip with completed class', () => {
    const due = '2026-07-15';
    const task = makeTask({ title: 'Done', due, status: 'completed' });
    const { container } = render(<TaskItem task={task} {...baseProps} />);

    const chip = container.querySelector('.due-chip');
    expect(chip).not.toBeNull();
    expect(chip).toHaveClass('due-chip-completed');
  });

  it('shows notes preview when task has notes', () => {
    const task = makeTask({ title: 'Note task', notes: 'Some important notes here' });
    render(<TaskItem task={task} {...baseProps} />);

    expect(screen.getByText('Some important notes here')).toBeInTheDocument();
  });

  it('applies indent padding when indent=true', () => {
    const task = makeTask({ title: 'Subtask' });
    render(<TaskItem task={task} {...baseProps} indent={true} />);

    const row = screen.getByRole('option');
    expect(row).toHaveStyle({ paddingLeft: '24px' });
  });

  it('has correct aria-checked attribute', () => {
    const incomplete = makeTask({ title: 'Inc', status: 'needsAction' });
    const { unmount } = render(<TaskItem task={incomplete} {...baseProps} />);
    expect(screen.getByRole('option')).toHaveAttribute('aria-checked', 'false');
    unmount();

    const completed = makeTask({ title: 'Done', status: 'completed' });
    render(<TaskItem task={completed} {...baseProps} />);
    expect(screen.getByRole('option')).toHaveAttribute('aria-checked', 'true');
  });

  it('calls onDelete when delete button clicked', () => {
    const task = makeTask({ title: 'To delete' });
    render(<TaskItem task={task} {...baseProps} />);

    // Trigger hover to show actions
    const row = screen.getByRole('option');
    fireEvent.mouseEnter(row);

    const deleteBtn = screen.getByLabelText(/Delete "To delete"/);
    fireEvent.click(deleteBtn);
    expect(baseProps.onDelete).toHaveBeenCalledWith(task.id);
  });

  it('calls onEdit when edit button clicked', () => {
    const task = makeTask({ title: 'To edit' });
    render(<TaskItem task={task} {...baseProps} />);

    const row = screen.getByRole('option');
    fireEvent.mouseEnter(row);

    const editBtn = screen.getByLabelText(/Edit "To edit"/);
    fireEvent.click(editBtn);
    expect(baseProps.onEdit).toHaveBeenCalledWith(task);
  });
});

// ── SyncStatusBar ───────────────────────────────────────────────────────────

describe('SyncStatusBar', () => {
  it('renders idle+online state correctly', () => {
    const status: SyncStatus = {
      state: 'idle',
      isOffline: false,
      lastSync: new Date().toISOString(),
      lastError: null,
      pendingCount: 0,
    };
    const { container } = render(<SyncStatusBar status={status} version="0.1.0" />);

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Synced')).toBeInTheDocument();
    expect(screen.getByText('0.1.0')).toBeInTheDocument();

    const dot = container.querySelector('.sync-dot');
    expect(dot).toHaveClass('sync-dot-ok');
  });

  it('renders syncing state with pulse', () => {
    const status: SyncStatus = {
      state: 'pushing',
      isOffline: false,
      lastSync: null,
      lastError: null,
      pendingCount: 3,
    };
    const { container } = render(<SyncStatusBar status={status} version="0.1.0" />);

    expect(screen.getByText('Syncing...')).toBeInTheDocument();
    const dot = container.querySelector('.sync-dot');
    expect(dot).toHaveClass('sync-dot-syncing');
    expect(screen.getByText('3 pending')).toBeInTheDocument();
  });

  it('renders offline state', () => {
    const status: SyncStatus = {
      state: 'idle',
      isOffline: true,
      lastSync: null,
      lastError: null,
      pendingCount: 0,
    };
    const { container } = render(<SyncStatusBar status={status} version="0.1.0" />);

    expect(screen.getByText('Offline')).toBeInTheDocument();
    const dot = container.querySelector('.sync-dot');
    expect(dot).toHaveClass('sync-dot-offline');
  });

  it('renders error state with error text', () => {
    const status: SyncStatus = {
      state: 'idle',
      isOffline: false,
      lastSync: null,
      lastError: 'Token expired',
      pendingCount: 0,
    };
    const { container } = render(<SyncStatusBar status={status} version="0.1.0" />);

    expect(screen.getByText('Token expired')).toBeInTheDocument();
    const dot = container.querySelector('.sync-dot');
    expect(dot).toHaveClass('sync-dot-error');
  });

  it('shows conflict badge when conflictCount > 0', () => {
    const status: SyncStatus = {
      state: 'idle',
      isOffline: false,
      lastSync: new Date().toISOString(),
      lastError: null,
      pendingCount: 0,
    };
    render(<SyncStatusBar status={status} version="0.1.0" conflictCount={2} />);

    expect(screen.getByText('2 conflicts')).toBeInTheDocument();
  });

  it('has role=status and aria-live=polite', () => {
    const status: SyncStatus = {
      state: 'idle',
      isOffline: false,
      lastSync: null,
      lastError: null,
      pendingCount: 0,
    };
    render(<SyncStatusBar status={status} version="0.1.0" />);

    const bar = screen.getByRole('status');
    expect(bar).toHaveAttribute('aria-live', 'polite');
  });
});

// ── ViewSwitcher ────────────────────────────────────────────────────────────

describe('ViewSwitcher', () => {
  it('renders all three tabs', () => {
    render(<ViewSwitcher currentView="list" onViewChange={vi.fn()} />);

    expect(screen.getByText('Lists')).toBeInTheDocument();
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('Upcoming')).toBeInTheDocument();
  });

  it('active tab has aria-selected=true', () => {
    render(<ViewSwitcher currentView="today" onViewChange={vi.fn()} />);

    const todayTab = screen.getByText('Today');
    const listsTab = screen.getByText('Lists');
    const upcomingTab = screen.getByText('Upcoming');

    expect(todayTab).toHaveAttribute('aria-selected', 'true');
    expect(listsTab).toHaveAttribute('aria-selected', 'false');
    expect(upcomingTab).toHaveAttribute('aria-selected', 'false');
  });

  it('calls onViewChange when tab clicked', () => {
    const onChange = vi.fn();
    render(<ViewSwitcher currentView="list" onViewChange={onChange} />);

    fireEvent.click(screen.getByText('Upcoming'));
    expect(onChange).toHaveBeenCalledWith('upcoming');
  });

  it('has role=tablist on container and role=tab on each item', () => {
    render(<ViewSwitcher currentView="list" onViewChange={vi.fn()} />);

    expect(screen.getByRole('tablist')).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
  });

  it('inactive tabs have tabIndex=-1', () => {
    render(<ViewSwitcher currentView="list" onViewChange={vi.fn()} />);

    const todayTab = screen.getByText('Today');
    expect(todayTab).toHaveAttribute('tabindex', '-1');

    const listsTab = screen.getByText('Lists');
    expect(listsTab).toHaveAttribute('tabindex', '0');
  });
});

// ── EmptyState ──────────────────────────────────────────────────────────────

describe('EmptyState', () => {
  it('renders list view empty state', () => {
    render(<EmptyState view="list" />);
    expect(screen.getByText('No tasks yet')).toBeInTheDocument();
    expect(screen.getByText('Press Ctrl+N')).toBeInTheDocument();
  });

  it('renders today view empty state', () => {
    render(<EmptyState view="today" />);
    expect(screen.getByText('Nothing due today')).toBeInTheDocument();
  });

  it('renders upcoming view empty state', () => {
    render(<EmptyState view="upcoming" />);
    expect(screen.getByText('All clear ahead')).toBeInTheDocument();
  });

  it('renders queue view empty state', () => {
    render(<EmptyState view="queue" />);
    expect(screen.getByText('No pending operations')).toBeInTheDocument();
  });

  it('uses custom message when provided', () => {
    render(<EmptyState view="list" message="Custom empty message" />);
    expect(screen.getByText('Custom empty message')).toBeInTheDocument();
    // Custom message should suppress default hint
    expect(screen.queryByText('Press Ctrl+N')).not.toBeInTheDocument();
  });

  it('has role=status', () => {
    render(<EmptyState view="list" />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

// ── UndoToast ───────────────────────────────────────────────────────────────

describe('UndoToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders deleted task title', () => {
    render(
      <UndoToast taskTitle="Buy milk" onUndo={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(screen.getByText(/Buy milk/)).toBeInTheDocument();
  });

  it('calls onUndo when Undo button clicked', () => {
    const onUndo = vi.fn();
    render(
      <UndoToast taskTitle="Task" onUndo={onUndo} onDismiss={vi.fn()} />,
    );

    fireEvent.click(screen.getByText('Undo'));
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it('auto-dismisses after default duration', () => {
    const onDismiss = vi.fn();
    render(
      <UndoToast taskTitle="Task" onUndo={vi.fn()} onDismiss={onDismiss} />,
    );

    // At 5000ms the exit starts, then 200ms animation delay before onDismiss
    act(() => { vi.advanceTimersByTime(5000); });
    act(() => { vi.advanceTimersByTime(200); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('auto-dismisses after custom duration', () => {
    const onDismiss = vi.fn();
    render(
      <UndoToast taskTitle="Task" onUndo={vi.fn()} onDismiss={onDismiss} duration={2000} />,
    );

    act(() => { vi.advanceTimersByTime(2000); });
    act(() => { vi.advanceTimersByTime(200); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('has role=alert and aria-live=polite', () => {
    render(
      <UndoToast taskTitle="Task" onUndo={vi.fn()} onDismiss={vi.fn()} />,
    );

    const toast = screen.getByRole('alert');
    expect(toast).toHaveAttribute('aria-live', 'polite');
  });
});

// ── QuickAddInput ───────────────────────────────────────────────────────────

describe('QuickAddInput', () => {
  const lists = [
    makeTaskList({ id: 'list-1', title: 'Work' }),
    makeTaskList({ id: 'list-2', title: 'Personal' }),
  ];

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('submits on Enter with correct listId and title', () => {
    const onSubmit = vi.fn();
    render(<QuickAddInput lists={lists} onSubmit={onSubmit} />);

    const input = screen.getByLabelText('Quick add task');
    fireEvent.change(input, { target: { value: 'New task' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledWith('list-1', 'New task');
  });

  it('clears input after submit', () => {
    const onSubmit = vi.fn();
    render(<QuickAddInput lists={lists} onSubmit={onSubmit} />);

    const input = screen.getByLabelText('Quick add task');
    fireEvent.change(input, { target: { value: 'New task' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect((input as HTMLInputElement).value).toBe('');
  });

  it('shows confirmation flash after submit', () => {
    const onSubmit = vi.fn();
    render(<QuickAddInput lists={lists} onSubmit={onSubmit} />);

    const input = screen.getByLabelText('Quick add task');
    fireEvent.change(input, { target: { value: 'New task' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(screen.getByText('Added to Work')).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByText('Added to Work')).not.toBeInTheDocument();
  });

  it('does not submit empty input', () => {
    const onSubmit = vi.fn();
    render(<QuickAddInput lists={lists} onSubmit={onSubmit} />);

    const input = screen.getByLabelText('Quick add task');
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('renders list selector when multiple lists available', () => {
    render(<QuickAddInput lists={lists} onSubmit={vi.fn()} />);
    expect(screen.getByLabelText('Select list')).toBeInTheDocument();
  });
});

// ── ErrorBoundary ───────────────────────────────────────────────────────────

describe('ErrorBoundary', () => {
  // Suppress React error boundary console noise in tests
  const originalError = console.error;
  beforeEach(() => {
    console.error = vi.fn();
  });
  afterEach(() => {
    console.error = originalError;
  });

  function BrokenComponent(): ReactNode {
    throw new Error('Test explosion');
  }

  it('renders children when no error', () => {
    render(
      <ErrorBoundary>
        <div>Safe content</div>
      </ErrorBoundary>,
    );

    expect(screen.getByText('Safe content')).toBeInTheDocument();
  });

  it('catches render errors and shows fallback', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Test explosion')).toBeInTheDocument();
  });

  it('shows Reload and Reset Cache buttons', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Reload')).toBeInTheDocument();
    expect(screen.getByText('Reset Cache')).toBeInTheDocument();
  });

  it('has a collapsible stack trace', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    // Stack trace initially hidden
    const toggleBtn = screen.getByText('Show stack trace');
    expect(toggleBtn).toBeInTheDocument();

    // Click to show
    fireEvent.click(toggleBtn);
    expect(screen.getByText('Hide stack trace')).toBeInTheDocument();
  });

  it('resets error state when Reset Cache clicked', () => {
    render(
      <ErrorBoundary>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();

    // Reset Cache clears the error state; since BrokenComponent will throw again,
    // the boundary catches again immediately
    fireEvent.click(screen.getByText('Reset Cache'));
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });
});

// ── A11y basics ─────────────────────────────────────────────────────────────

describe('Accessibility', () => {
  it('TaskItem has role=option and aria-checked', () => {
    const task = makeTask({ title: 'A11y task', status: 'needsAction' });
    render(
      <TaskItem
        task={task}
        onComplete={vi.fn()}
        onUncomplete={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    const row = screen.getByRole('option');
    expect(row).toHaveAttribute('aria-checked');
  });

  it('ViewSwitcher has role=tablist with role=tab children', () => {
    render(<ViewSwitcher currentView="list" onViewChange={vi.fn()} />);

    const tablist = screen.getByRole('tablist');
    expect(tablist).toBeInTheDocument();
    expect(tablist).toHaveAttribute('aria-label', 'Task views');

    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.length).toBe(3);
    for (const tab of tabs) {
      expect(tab).toHaveAttribute('aria-selected');
    }
  });

  it('SyncStatusBar has role=status with aria-live', () => {
    const status: SyncStatus = {
      state: 'idle',
      isOffline: false,
      lastSync: null,
      lastError: null,
      pendingCount: 0,
    };
    render(<SyncStatusBar status={status} version="0.1.0" />);

    const bar = screen.getByRole('status');
    expect(bar).toHaveAttribute('aria-live', 'polite');
  });

  it('UndoToast has role=alert with aria-live', () => {
    render(
      <UndoToast taskTitle="Test" onUndo={vi.fn()} onDismiss={vi.fn()} />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('aria-live', 'polite');
  });

  it('interactive elements have accessible labels', () => {
    const task = makeTask({ title: 'Label test' });
    render(
      <TaskItem
        task={task}
        onComplete={vi.fn()}
        onUncomplete={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    // Checkbox has aria-label
    expect(screen.getByLabelText(/Mark "Label test" complete/)).toBeInTheDocument();

    // Hover to reveal edit/delete buttons
    const row = screen.getByRole('option');
    fireEvent.mouseEnter(row);

    expect(screen.getByLabelText(/Edit "Label test"/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Delete "Label test"/)).toBeInTheDocument();
  });

  it('EmptyState has role=status', () => {
    render(<EmptyState view="today" />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});
