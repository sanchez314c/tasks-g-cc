/**
 * OpQueueInspector -- Diagnostic modal for pending operations.
 * Shows pending ops, quarantined ops, sync cursors, and conflicts.
 * Live-updates via push events. Retry/discard actions via IPC.
 */
import { type ReactNode, useState, useEffect, useCallback, useRef } from 'react';
import type { PendingOp, SyncCursor, Conflict } from '../../shared/ipc-types';

export interface OpQueueInspectorProps {
  onClose: () => void;
}

type OpCategory = 'active' | 'quarantined';

function categorizeOps(ops: PendingOp[]): Record<OpCategory, PendingOp[]> {
  const active: PendingOp[] = [];
  const quarantined: PendingOp[] = [];
  for (const op of ops) {
    if (op.status === 'quarantined') {
      quarantined.push(op);
    } else {
      active.push(op);
    }
  }
  return { active, quarantined };
}

function OpBadge({ opType }: { opType: string }): ReactNode {
  return (
    <span className="op-type-badge" data-testid="op-type-badge">
      {opType}
    </span>
  );
}

function OpRow({
  op,
  onRetry,
  onDiscard,
}: {
  op: PendingOp;
  onRetry: ((id: string) => void) | null;
  onDiscard: (id: string) => void;
}): ReactNode {
  return (
    <div className="op-row" data-testid="op-row" data-op-id={op.id}>
      <OpBadge opType={op.opType} />
      <span className="op-entity" data-testid="op-entity">
        {op.entityType}
      </span>
      <span className="op-status" data-testid="op-status">
        {op.status}
      </span>
      <span className="op-attempts" data-testid="op-attempts">
        {op.attempts} attempt{op.attempts !== 1 ? 's' : ''}
      </span>
      {op.lastError !== null && (
        <span className="op-error" data-testid="op-error">
          {op.lastError}
        </span>
      )}
      <div className="op-actions">
        {onRetry !== null && (
          <button
            className="btn btn--ghost btn--sm"
            onClick={() => { onRetry(op.id); }}
            aria-label={`Retry operation ${op.opType}`}
            data-testid="op-retry-btn"
          >
            Retry
          </button>
        )}
        <button
          className="btn btn--ghost btn--danger btn--sm"
          onClick={() => { onDiscard(op.id); }}
          aria-label={`Discard operation ${op.opType}`}
          data-testid="op-discard-btn"
        >
          Discard
        </button>
      </div>
    </div>
  );
}

export function OpQueueInspector({ onClose }: OpQueueInspectorProps): ReactNode {
  const [pendingOps, setPendingOps] = useState<PendingOp[]>([]);
  const [syncCursors, setSyncCursors] = useState<SyncCursor[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const unsubRef = useRef<(() => void) | null>(null);

  // Fetch all diagnostic data
  const fetchData = useCallback(async (): Promise<void> => {
    const [ops, cursors, confs] = await Promise.all([
      window.taskdeck.diagPendingOps(),
      window.taskdeck.diagSyncCursors(),
      window.taskdeck.diagConflicts(),
    ]);
    setPendingOps(ops);
    setSyncCursors(cursors);
    setConflicts(confs);
    setIsLoading(false);
  }, []);

  // Load on mount + subscribe to sync changes for live updates
  useEffect(() => {
    void fetchData();

    const unsub = window.taskdeck.onSyncChanged(() => {
      void fetchData();
    });
    unsubRef.current = unsub;
    return () => { unsub(); };
  }, [fetchData]);

  // Escape to close
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => { window.removeEventListener('keydown', handleKey); };
  }, [onClose]);

  // Retry a failed op
  const handleRetry = useCallback(async (id: string): Promise<void> => {
    await window.taskdeck.diagRetryOp({ id });
    void fetchData();
  }, [fetchData]);

  // Discard an op
  const handleDiscard = useCallback(async (id: string): Promise<void> => {
    await window.taskdeck.diagDiscardOp({ id });
    void fetchData();
  }, [fetchData]);

  // Resolve a conflict
  const handleResolveConflict = useCallback(async (id: string, action: 'accept_server' | 'reapply_local'): Promise<void> => {
    await window.taskdeck.diagResolveConflict({ id, action });
    void fetchData();
  }, [fetchData]);

  const { active, quarantined } = categorizeOps(pendingOps);
  const hasNoData = active.length === 0 && quarantined.length === 0 && conflicts.length === 0;

  return (
    <div
      className="modal-overlay inspector-overlay"
      data-testid="inspector-modal"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspector-heading"
    >
      <div className="modal-panel inspector-panel">
        <div className="modal-header">
          <h2 id="inspector-heading" className="modal-title">Operation Queue</h2>
          <button
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close inspector"
            data-testid="inspector-close"
          >
            &#10005;
          </button>
        </div>

        <div className="modal-body inspector-body">
          {isLoading ? (
            <div className="inspector-loading" data-testid="inspector-loading">
              Loading...
            </div>
          ) : hasNoData ? (
            <div className="empty-state" data-testid="inspector-empty" role="status">
              <p className="empty-state-message">No pending operations</p>
            </div>
          ) : (
            <>
              {/* ── PENDING ────────────────────────────────── */}
              {active.length > 0 && (
                <section className="inspector-section" data-testid="inspector-pending">
                  <h3 className="inspector-section-label">
                    Pending
                    <span className="inspector-count-badge inspector-count-badge--teal">
                      {active.length}
                    </span>
                  </h3>
                  {active.map((op) => (
                    <OpRow
                      key={op.id}
                      op={op}
                      onRetry={(id) => { void handleRetry(id); }}
                      onDiscard={(id) => { void handleDiscard(id); }}
                    />
                  ))}
                </section>
              )}

              {/* ── QUARANTINED ────────────────────────────── */}
              {quarantined.length > 0 && (
                <section className="inspector-section" data-testid="inspector-quarantined">
                  <h3 className="inspector-section-label">
                    Quarantined
                    <span className="inspector-count-badge inspector-count-badge--red">
                      {quarantined.length}
                    </span>
                  </h3>
                  {quarantined.map((op) => (
                    <OpRow
                      key={op.id}
                      op={op}
                      onRetry={null}
                      onDiscard={(id) => { void handleDiscard(id); }}
                    />
                  ))}
                </section>
              )}

              {/* ── CONFLICTS ──────────────────────────────── */}
              {conflicts.length > 0 && (
                <section className="inspector-section" data-testid="inspector-conflicts">
                  <h3 className="inspector-section-label">
                    Conflicts
                    <span className="inspector-count-badge inspector-count-badge--warning">
                      {conflicts.length}
                    </span>
                  </h3>
                  {conflicts.map((c) => (
                    <div key={c.id} className="conflict-row" data-testid="conflict-row" data-conflict-id={c.id}>
                      <div className="conflict-info">
                        <span className="conflict-task" data-testid="conflict-task-id">
                          Task: {c.taskId.slice(0, 8)}
                        </span>
                        <span className="conflict-created" data-testid="conflict-created">
                          {new Date(c.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="conflict-versions">
                        <span className="conflict-local" data-testid="conflict-local">
                          Local: {c.localVersion}
                        </span>
                        <span className="conflict-server" data-testid="conflict-server">
                          Server: {c.serverVersion}
                        </span>
                      </div>
                      <div className="conflict-actions">
                        <button
                          className="btn btn--ghost btn--sm"
                          onClick={() => { void handleResolveConflict(c.id, 'accept_server'); }}
                          aria-label="Accept server version"
                          data-testid="conflict-accept-server"
                        >
                          Accept Server
                        </button>
                        <button
                          className="btn btn--ghost btn--sm"
                          onClick={() => { void handleResolveConflict(c.id, 'reapply_local'); }}
                          aria-label="Reapply local version"
                          data-testid="conflict-reapply-local"
                        >
                          Reapply Local
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}

          {/* ── SYNC CURSORS ─────────────────────────────── */}
          {syncCursors.length > 0 && (
            <section className="inspector-section" data-testid="inspector-cursors">
              <h3 className="inspector-section-label">Sync Cursors</h3>
              {syncCursors.map((cursor) => (
                <div key={cursor.listId} className="cursor-row" data-testid="cursor-row">
                  <span className="cursor-list" data-testid="cursor-list-id">
                    {cursor.listId.slice(0, 8)}
                  </span>
                  <span className="cursor-time" data-testid="cursor-last-sync">
                    {cursor.lastSync}
                  </span>
                  {cursor.fullSync && (
                    <span className="cursor-full-sync" data-testid="cursor-full-sync">
                      full sync
                    </span>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
