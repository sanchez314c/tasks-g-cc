import type { ReactNode } from 'react';
import type { SyncStatus } from '../../shared/ipc-types';

export interface SyncStatusBarProps {
  status: SyncStatus;
  version: string;
  conflictCount?: number;
  onStatusClick?: () => void;
}

function formatLastSync(lastSync: string | null): string {
  if (lastSync === null) return 'Never synced';
  const diff = Date.now() - new Date(lastSync).getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'Synced';
  if (minutes < 60) return `Last sync: ${String(minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last sync: ${String(hours)}h ago`;
  return `Last sync: ${String(Math.floor(hours / 24))}d ago`;
}

function getDotClass(status: SyncStatus): string {
  if (status.lastError !== null) return 'sync-dot sync-dot-error';
  if (status.isOffline) return 'sync-dot sync-dot-offline';
  if (status.state === 'pushing' || status.state === 'pulling') return 'sync-dot sync-dot-syncing';
  return 'sync-dot sync-dot-ok';
}

function getStatusText(status: SyncStatus): string {
  if (status.lastError !== null) return status.lastError;
  if (status.isOffline) return 'Offline';
  if (status.state === 'pushing' || status.state === 'pulling') return 'Syncing...';
  return formatLastSync(status.lastSync);
}

export function SyncStatusBar({ status, version, conflictCount, onStatusClick }: SyncStatusBarProps): ReactNode {
  return (
    <div
      className="status-bar"
      role="status"
      aria-live="polite"
      onClick={onStatusClick}
      style={onStatusClick ? { cursor: 'pointer' } : undefined}
    >
      <div className="status-bar-left">
        <span className={getDotClass(status)} aria-hidden="true" />
        <span className="status-bar-text">{getStatusText(status)}</span>
      </div>

      <div className="status-bar-right">
        {status.pendingCount > 0 && (
          <span className="status-badge op-count">
            {status.pendingCount} pending
          </span>
        )}
        {(conflictCount ?? 0) > 0 && (
          <span className="status-badge conflict-badge">
            {conflictCount} conflict{conflictCount !== 1 ? 's' : ''}
          </span>
        )}
        <span className="version-label">{version}</span>
      </div>
    </div>
  );
}
