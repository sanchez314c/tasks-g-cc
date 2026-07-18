/**
 * app.test.tsx — Tests for App shell.
 * BYOK wizard gating, keyboard shortcuts, conflict toasts,
 * title bar window controls.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import type { AuthContextValue } from '../state/auth-context';
import type { TaskContextValue } from '../state/task-context';
import type { SyncContextValue } from '../state/sync-context';
import { makeTask, makeTaskList, makeConflict, installMockTaskDeck } from './mock-taskdeck';
import type { TaskDeckAPI } from '../../shared/ipc-types';

// ── Mock values we'll configure per test ───────────────────────────────

let mockAuthValue: AuthContextValue;
let mockTaskValue: TaskContextValue;
let mockSyncValue: SyncContextValue;

const mockSetView = vi.fn();

function resetMockValues(): void {
  mockAuthValue = {
    authState: { status: 'authenticated' },
    login: vi.fn().mockResolvedValue({ success: true }),
    logout: vi.fn().mockResolvedValue(undefined),
  };

  mockTaskValue = {
    taskLists: [makeTaskList({ id: 'list-1', title: 'My Tasks' })],
    tasks: [makeTask({ id: 'task-1', listId: 'list-1', title: 'Test Task' })],
    selectedListId: 'list-1',
    currentView: 'list',
    selectList: vi.fn(),
    setView: mockSetView,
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
  };

  mockSyncValue = {
    syncStatus: {
      state: 'idle',
      isOffline: false,
      lastSync: '2026-07-17T12:00:00Z',
      lastError: null,
      pendingCount: 0,
    },
    syncNow: vi.fn().mockResolvedValue(undefined),
  };
}

// ── Mock the hooks ─────────────────────────────────────────────────────

vi.mock('../state/hooks', () => ({
  useAuth: () => mockAuthValue,
  useTasks: () => mockTaskValue,
  useSyncStatus: () => mockSyncValue,
}));

// ── Mock the providers to just render children ─────────────────────────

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

// ── Import App AFTER mocks are set up ──────────────────────────────────

// Dynamic import isn't needed; vi.mock hoists automatically
import { App } from '../App';

// ── Setup/teardown ─────────────────────────────────────────────────────

let mockApi: TaskDeckAPI;

beforeEach(() => {
  resetMockValues();
  mockApi = installMockTaskDeck();
  // Reset hash
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════
// BYOK Wizard Gating
// ═══════════════════════════════════════════════════════════════════════

describe('BYOK wizard gating', () => {
  it('shows wizard when auth state is unauthenticated', () => {
    mockAuthValue = {
      ...mockAuthValue,
      authState: { status: 'unauthenticated' },
    };

    render(<App />);
    expect(screen.getByTestId('wizard')).toBeInTheDocument();
    expect(screen.queryByTestId('app-container')).not.toBeInTheDocument();
  });

  it('shows wizard when auth state is revoked', () => {
    mockAuthValue = {
      ...mockAuthValue,
      authState: { status: 'revoked' },
    };

    render(<App />);
    expect(screen.getByTestId('wizard')).toBeInTheDocument();
  });

  it('shows main app when authenticated', () => {
    mockAuthValue = {
      ...mockAuthValue,
      authState: { status: 'authenticated' },
    };

    render(<App />);
    expect(screen.queryByTestId('wizard')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-container')).toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Keyboard Shortcuts
// ═══════════════════════════════════════════════════════════════════════

describe('keyboard shortcuts', () => {
  it('Ctrl+1 switches to list view', () => {
    render(<App />);

    fireEvent.keyDown(window, { key: '1', ctrlKey: true });
    expect(mockSetView).toHaveBeenCalledWith('list');
  });

  it('Ctrl+2 switches to today view', () => {
    render(<App />);

    fireEvent.keyDown(window, { key: '2', ctrlKey: true });
    expect(mockSetView).toHaveBeenCalledWith('today');
  });

  it('Ctrl+3 switches to upcoming view', () => {
    render(<App />);

    fireEvent.keyDown(window, { key: '3', ctrlKey: true });
    expect(mockSetView).toHaveBeenCalledWith('upcoming');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Conflict Toast
// ═══════════════════════════════════════════════════════════════════════

describe('conflict toast', () => {
  it('appears when sync:conflict push event fires', () => {
    render(<App />);

    // Initially no toast
    expect(screen.queryByTestId('conflict-toast')).not.toBeInTheDocument();

    // Trigger the onSyncConflict callback that was registered
    const conflict = makeConflict({ id: 'conflict-1' });

    act(() => {
      // The App registers an onSyncConflict listener. Invoke it.
      const onSyncConflictCalls = (mockApi.onSyncConflict as ReturnType<typeof vi.fn>).mock.calls;
      expect(onSyncConflictCalls.length).toBeGreaterThan(0);
      const callback = onSyncConflictCalls[0]![0] as (data: typeof conflict) => void;
      callback(conflict);
    });

    expect(screen.getByTestId('conflict-toast')).toBeInTheDocument();
    expect(screen.getByText('A task was modified on another device')).toBeInTheDocument();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Title Bar Window Controls
// ═══════════════════════════════════════════════════════════════════════

describe('title bar window controls', () => {
  it('minimize button calls windowMinimize', () => {
    render(<App />);

    const minimizeBtn = screen.getByTestId('window-minimize');
    fireEvent.click(minimizeBtn);
    expect(mockApi.windowMinimize).toHaveBeenCalled();
  });

  it('maximize button calls windowMaximize', () => {
    render(<App />);

    const maximizeBtn = screen.getByTestId('window-maximize');
    fireEvent.click(maximizeBtn);
    expect(mockApi.windowMaximize).toHaveBeenCalled();
  });

  it('close button calls windowClose', () => {
    render(<App />);

    const closeBtn = screen.getByTestId('window-close');
    fireEvent.click(closeBtn);
    expect(mockApi.windowClose).toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// App Shell Structure
// ═══════════════════════════════════════════════════════════════════════

describe('app shell structure', () => {
  it('renders title bar, body, sidebar, main content, status bar', () => {
    render(<App />);

    expect(screen.getByTestId('title-bar')).toBeInTheDocument();
    expect(screen.getByTestId('app-body')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('main-content')).toBeInTheDocument();
    expect(screen.getByTestId('status-bar')).toBeInTheDocument();
  });

  it('renders app name in title bar', () => {
    render(<App />);
    expect(screen.getByTestId('app-name')).toHaveTextContent('TaskDeck');
  });

  it('renders view switcher tabs', () => {
    render(<App />);
    expect(screen.getByTestId('view-switcher')).toBeInTheDocument();
    expect(screen.getByTestId('view-tab-list')).toBeInTheDocument();
    expect(screen.getByTestId('view-tab-today')).toBeInTheDocument();
    expect(screen.getByTestId('view-tab-upcoming')).toBeInTheDocument();
  });

  it('about button opens about modal', () => {
    render(<App />);

    expect(screen.queryByTestId('about-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('about-btn'));
    expect(screen.getByTestId('about-modal')).toBeInTheDocument();
  });

  it('escape closes about modal', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('about-btn'));
    expect(screen.getByTestId('about-modal')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('about-modal')).not.toBeInTheDocument();
  });
});
