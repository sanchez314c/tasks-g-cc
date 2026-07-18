/**
 * inspector.test.tsx -- Tests for OpQueueInspector modal.
 * Covers: ops/conflicts rendering, retry/discard actions,
 * push-event live update, empty state, keyboard/a11y.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import { OpQueueInspector } from '../views/OpQueueInspector';
import {
  installMockTaskDeck,
  makePendingOp,
  makeConflict,
  triggerSyncChanged,
} from './mock-taskdeck';
import type { TaskDeckAPI, PendingOp, SyncCursor, Conflict } from '../../shared/ipc-types';

// ── Setup/teardown ─────────────────────────────────────────────────────

let mockApi: TaskDeckAPI;
const onClose = vi.fn();

beforeEach(() => {
  onClose.mockClear();
  mockApi = installMockTaskDeck();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════
// Rendering Operations
// ═══════════════════════════════════════════════════════════════════════

describe('OpQueueInspector rendering', () => {
  it('shows empty state when no ops or conflicts', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-empty')).toBeInTheDocument();
    });

    expect(screen.getByText('No pending operations')).toBeInTheDocument();
  });

  it('renders pending ops with op type, entity, status, and attempts', async () => {
    const ops: PendingOp[] = [
      makePendingOp({
        id: 'op-1',
        opType: 'CREATE',
        entityType: 'task',
        status: 'pending',
        attempts: 1,
      }),
      makePendingOp({
        id: 'op-2',
        opType: 'UPDATE',
        entityType: 'task',
        status: 'failed',
        attempts: 3,
        lastError: 'Rate limited',
      }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(ops);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-pending')).toBeInTheDocument();
    });

    const rows = screen.getAllByTestId('op-row');
    expect(rows).toHaveLength(2);

    // Check op type badges
    const badges = screen.getAllByTestId('op-type-badge');
    expect(badges[0]).toHaveTextContent('CREATE');
    expect(badges[1]).toHaveTextContent('UPDATE');

    // Check entity types
    const entities = screen.getAllByTestId('op-entity');
    expect(entities[0]).toHaveTextContent('task');

    // Check statuses
    const statuses = screen.getAllByTestId('op-status');
    expect(statuses[0]).toHaveTextContent('pending');
    expect(statuses[1]).toHaveTextContent('failed');

    // Check attempts
    const attempts = screen.getAllByTestId('op-attempts');
    expect(attempts[0]).toHaveTextContent('1 attempt');
    expect(attempts[1]).toHaveTextContent('3 attempts');

    // Check error on failed op
    const errors = screen.getAllByTestId('op-error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toHaveTextContent('Rate limited');
  });

  it('renders quarantined ops separately with no retry button', async () => {
    const ops: PendingOp[] = [
      makePendingOp({
        id: 'op-q1',
        opType: 'CREATE',
        status: 'quarantined',
        attempts: 5,
        lastError: 'Permanent failure',
      }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(ops);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-quarantined')).toBeInTheDocument();
    });

    // Quarantined section should exist
    expect(screen.queryByTestId('inspector-pending')).not.toBeInTheDocument();

    // No retry button for quarantined ops
    expect(screen.queryByTestId('op-retry-btn')).not.toBeInTheDocument();

    // But discard button exists
    expect(screen.getByTestId('op-discard-btn')).toBeInTheDocument();
  });

  it('renders conflicts from conflicts table', async () => {
    const conflicts: Conflict[] = [
      makeConflict({ id: 'c-1', taskId: 'task-abc123' }),
      makeConflict({ id: 'c-2', taskId: 'task-def456' }),
    ];
    (mockApi.diagConflicts as ReturnType<typeof vi.fn>).mockResolvedValue(conflicts);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-conflicts')).toBeInTheDocument();
    });

    const conflictRows = screen.getAllByTestId('conflict-row');
    expect(conflictRows).toHaveLength(2);
  });

  it('renders sync cursors per list', async () => {
    const cursors: SyncCursor[] = [
      {
        listId: '11111111-1111-1111-1111-111111111111',
        updatedMin: '2026-07-17T10:00:00Z',
        lastSync: '2026-07-17T12:00:00Z',
        fullSync: false,
      },
      {
        listId: '22222222-2222-2222-2222-222222222222',
        updatedMin: '2026-07-17T09:00:00Z',
        lastSync: '2026-07-17T11:45:00Z',
        fullSync: true,
      },
    ];
    (mockApi.diagSyncCursors as ReturnType<typeof vi.fn>).mockResolvedValue(cursors);
    // Need at least one op or conflict to not show empty state;
    // cursors alone show in separate section
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue([
      makePendingOp({ id: 'op-x' }),
    ]);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-cursors')).toBeInTheDocument();
    });

    const cursorRows = screen.getAllByTestId('cursor-row');
    expect(cursorRows).toHaveLength(2);

    // Check timestamps are rendered
    const lastSyncs = screen.getAllByTestId('cursor-last-sync');
    expect(lastSyncs[0]).toHaveTextContent('2026-07-17T12:00:00Z');
    expect(lastSyncs[1]).toHaveTextContent('2026-07-17T11:45:00Z');

    // Full sync marker
    expect(screen.getAllByTestId('cursor-full-sync')).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Actions
// ═══════════════════════════════════════════════════════════════════════

describe('OpQueueInspector actions', () => {
  it('retry button calls diagRetryOp with correct id', async () => {
    const ops: PendingOp[] = [
      makePendingOp({ id: 'op-retry-1', opType: 'UPDATE', status: 'failed' }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(ops);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('op-retry-btn')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('op-retry-btn'));
    });

    expect(mockApi.diagRetryOp).toHaveBeenCalledWith({ id: 'op-retry-1' });
  });

  it('discard button calls diagDiscardOp with correct id', async () => {
    const ops: PendingOp[] = [
      makePendingOp({ id: 'op-discard-1', opType: 'DELETE', status: 'failed' }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(ops);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('op-discard-btn')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('op-discard-btn'));
    });

    expect(mockApi.diagDiscardOp).toHaveBeenCalledWith({ id: 'op-discard-1' });
  });

  it('retry and discard re-fetch data after action', async () => {
    const ops: PendingOp[] = [
      makePendingOp({ id: 'op-r1', opType: 'UPDATE', status: 'failed' }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(ops);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('op-retry-btn')).toBeInTheDocument();
    });

    // Initial load calls once
    expect(mockApi.diagPendingOps).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByTestId('op-retry-btn'));
    });

    // Should re-fetch after retry
    expect(mockApi.diagPendingOps).toHaveBeenCalledTimes(2);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Live Updates
// ═══════════════════════════════════════════════════════════════════════

describe('OpQueueInspector live updates', () => {
  it('re-fetches data when sync:changed push event fires', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-empty')).toBeInTheDocument();
    });

    // Initial load
    expect(mockApi.diagPendingOps).toHaveBeenCalledTimes(1);

    // Now simulate a sync:changed event and provide new data
    const newOps: PendingOp[] = [
      makePendingOp({ id: 'live-op-1', opType: 'CREATE', status: 'pending' }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(newOps);

    await act(async () => {
      triggerSyncChanged({ listIds: ['list-1'] });
    });

    // Should have re-fetched
    expect(mockApi.diagPendingOps).toHaveBeenCalledTimes(2);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-pending')).toBeInTheDocument();
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Keyboard & Accessibility
// ═══════════════════════════════════════════════════════════════════════

describe('OpQueueInspector keyboard/a11y', () => {
  it('Escape closes inspector', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-modal')).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('close button (X) closes inspector', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-close')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('inspector-close'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('clicking overlay backdrop closes inspector', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId('inspector-modal')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('inspector-modal'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('has role=dialog and aria-modal=true', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
    });
  });

  it('has aria-labelledby pointing to heading', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-labelledby', 'inspector-heading');
    });

    expect(document.getElementById('inspector-heading')).toHaveTextContent('Operation Queue');
  });

  it('retry buttons have accessible labels', async () => {
    const ops: PendingOp[] = [
      makePendingOp({ id: 'op-a11y', opType: 'UPDATE', status: 'failed' }),
    ];
    (mockApi.diagPendingOps as ReturnType<typeof vi.fn>).mockResolvedValue(ops);

    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      const retryBtn = screen.getByTestId('op-retry-btn');
      expect(retryBtn).toHaveAttribute('aria-label', 'Retry operation UPDATE');
    });

    const discardBtn = screen.getByTestId('op-discard-btn');
    expect(discardBtn).toHaveAttribute('aria-label', 'Discard operation UPDATE');
  });

  it('empty state has role=status', async () => {
    render(<OpQueueInspector onClose={onClose} />);

    await waitFor(() => {
      const emptyState = screen.getByTestId('inspector-empty');
      expect(emptyState).toHaveAttribute('role', 'status');
    });
  });
});
