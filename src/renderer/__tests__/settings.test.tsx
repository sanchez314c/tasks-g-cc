/**
 * settings.test.tsx -- Tests for SettingsView modal.
 * Covers: load/save round-trip, disconnect flow confirmation,
 * sync actions, auto-start toggle, keyboard/a11y.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import { SettingsView } from '../views/SettingsView';
import { installMockTaskDeck, DEFAULT_SETTINGS } from './mock-taskdeck';
import type { TaskDeckAPI, Settings } from '../../shared/ipc-types';
import type { AuthContextValue } from '../state/auth-context';
import type { SyncContextValue } from '../state/sync-context';

// ── Mock hook values ──────────────────────────────────────────────────

let mockAuthValue: AuthContextValue;
let mockSyncValue: SyncContextValue;

vi.mock('../state/hooks', () => ({
  useAuth: () => mockAuthValue,
  useSyncStatus: () => mockSyncValue,
  useTasks: () => ({
    taskLists: [],
    tasks: [],
    selectedListId: null,
    currentView: 'list' as const,
    selectList: vi.fn(),
    setView: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    completeTask: vi.fn(),
    uncompleteTask: vi.fn(),
    moveTask: vi.fn(),
    createTaskList: vi.fn(),
    updateTaskList: vi.fn(),
    deleteTaskList: vi.fn(),
    clearCompleted: vi.fn(),
    undoDelete: vi.fn(),
  }),
}));

// ── Setup/teardown ─────────────────────────────────────────────────────

let mockApi: TaskDeckAPI;
const onClose = vi.fn();

beforeEach(() => {
  onClose.mockClear();
  mockApi = installMockTaskDeck();

  mockAuthValue = {
    authState: { status: 'authenticated' },
    login: vi.fn().mockResolvedValue({ success: true }),
    logout: vi.fn().mockResolvedValue(undefined),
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
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════
// Settings Load/Save
// ═══════════════════════════════════════════════════════════════════════

describe('SettingsView load/save', () => {
  it('loads settings from IPC on mount and displays them', async () => {
    const customSettings: Settings = {
      ...DEFAULT_SETTINGS,
      pollIntervalFocused: 60,
      pollIntervalUnfocused: 600,
      autoStart: true,
      globalHotkey: 'Ctrl+Shift+G',
    };
    (mockApi.settingsGet as ReturnType<typeof vi.fn>).mockResolvedValue(customSettings);

    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-poll-focused')).toHaveValue(60);
    });

    expect(screen.getByTestId('settings-poll-unfocused')).toHaveValue(600);
    expect(screen.getByTestId('settings-autostart-checkbox')).toBeChecked();
    expect(screen.getByTestId('settings-hotkey')).toHaveTextContent('Ctrl+Shift+G');
  });

  it('updates poll interval focused via settingsUpdate IPC', async () => {
    const updatedSettings: Settings = { ...DEFAULT_SETTINGS, pollIntervalFocused: 45 };
    (mockApi.settingsUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(updatedSettings);

    render(<SettingsView onClose={onClose} />);

    // Wait for initial load
    await waitFor(() => {
      expect(screen.getByTestId('settings-poll-focused')).toHaveValue(30);
    });

    // Change the value
    fireEvent.change(screen.getByTestId('settings-poll-focused'), { target: { value: '45' } });

    await waitFor(() => {
      expect(mockApi.settingsUpdate).toHaveBeenCalledWith({ pollIntervalFocused: 45 });
    });
  });

  it('toggles auto-start via settingsUpdate IPC', async () => {
    const updatedSettings: Settings = { ...DEFAULT_SETTINGS, autoStart: true };
    (mockApi.settingsUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(updatedSettings);

    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-autostart-checkbox')).not.toBeChecked();
    });

    fireEvent.click(screen.getByTestId('settings-autostart-checkbox'));

    await waitFor(() => {
      expect(mockApi.settingsUpdate).toHaveBeenCalledWith({ autoStart: true });
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Account Section
// ═══════════════════════════════════════════════════════════════════════

describe('SettingsView account', () => {
  it('shows Connected status when authenticated', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-status-text')).toHaveTextContent('Connected');
    });

    expect(screen.getByTestId('settings-status-dot')).toHaveClass('settings-status-dot--connected');
  });

  it('shows last sync time', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-last-sync')).toBeInTheDocument();
    });
  });

  it('disconnect button shows confirmation dialog', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-disconnect-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-disconnect-btn'));

    expect(screen.getByTestId('disconnect-confirm')).toBeInTheDocument();
    expect(screen.getByText('Disconnect account?')).toBeInTheDocument();
  });

  it('confirming disconnect calls logout and closes settings', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-disconnect-btn')).toBeInTheDocument();
    });

    // Open confirmation
    fireEvent.click(screen.getByTestId('settings-disconnect-btn'));

    // Confirm disconnect
    await act(async () => {
      fireEvent.click(screen.getByTestId('disconnect-confirm-btn'));
    });

    expect(mockAuthValue.logout).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('canceling disconnect hides confirmation dialog', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-disconnect-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-disconnect-btn'));
    expect(screen.getByTestId('disconnect-confirm')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('disconnect-cancel'));
    expect(screen.queryByTestId('disconnect-confirm')).not.toBeInTheDocument();
  });

  it('re-authorize calls logout and closes settings', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-reauthorize-btn')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('settings-reauthorize-btn'));
    });

    expect(mockAuthValue.logout).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Sync Section
// ═══════════════════════════════════════════════════════════════════════

describe('SettingsView sync', () => {
  it('sync now button calls syncNow', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-sync-now')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-sync-now'));
    expect(mockSyncValue.syncNow).toHaveBeenCalledOnce();
  });

  it('reset cache button shows confirmation', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-reset-cache')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-reset-cache'));
    expect(screen.getByTestId('reset-confirm')).toBeInTheDocument();
  });

  it('reset cache confirmation shows warning when pending ops exist', async () => {
    mockSyncValue = {
      ...mockSyncValue,
      syncStatus: { ...mockSyncValue.syncStatus, pendingCount: 3 },
    };

    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-reset-cache')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-reset-cache'));

    expect(screen.getByTestId('reset-pending-warning')).toBeInTheDocument();
    expect(screen.getByTestId('reset-pending-warning')).toHaveTextContent('3 pending operations will be lost');
  });

  it('confirming reset cache calls dbRebuild', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-reset-cache')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-reset-cache'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('reset-confirm-btn'));
    });

    expect(mockApi.dbRebuild).toHaveBeenCalledOnce();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// About Section
// ═══════════════════════════════════════════════════════════════════════

describe('SettingsView about', () => {
  it('shows version number', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-version')).toHaveTextContent('TaskDeck v0.1.0');
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Keyboard & Accessibility
// ═══════════════════════════════════════════════════════════════════════

describe('SettingsView keyboard/a11y', () => {
  it('Escape closes settings', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-modal')).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('Escape first closes disconnect confirm, not settings', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-disconnect-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-disconnect-btn'));
    expect(screen.getByTestId('disconnect-confirm')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });

    // Confirm should be gone, settings still open
    expect(screen.queryByTestId('disconnect-confirm')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('close button (X) closes settings', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-close')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('settings-close'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('clicking overlay backdrop closes settings', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-modal')).toBeInTheDocument();
    });

    // Click the overlay itself (not the panel)
    fireEvent.click(screen.getByTestId('settings-modal'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('has role=dialog and aria-modal=true', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
    });
  });

  it('has aria-labelledby pointing to heading', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-labelledby', 'settings-heading');
    });

    expect(document.getElementById('settings-heading')).toHaveTextContent('Settings');
  });

  it('renders all five sections', async () => {
    render(<SettingsView onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('settings-account')).toBeInTheDocument();
    });

    expect(screen.getByTestId('settings-sync')).toBeInTheDocument();
    expect(screen.getByTestId('settings-shortcuts')).toBeInTheDocument();
    expect(screen.getByTestId('settings-autostart')).toBeInTheDocument();
    expect(screen.getByTestId('settings-about')).toBeInTheDocument();
  });
});
