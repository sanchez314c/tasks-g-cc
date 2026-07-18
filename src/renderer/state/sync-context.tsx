import { type ReactNode, createContext, useState, useEffect, useCallback } from 'react';
import type { SyncStatus } from '../../shared/ipc-types';

export interface SyncContextValue {
  syncStatus: SyncStatus;
  syncNow: () => Promise<void>;
}

const DEFAULT_STATUS: SyncStatus = {
  state: 'idle',
  isOffline: false,
  lastSync: null,
  lastError: null,
  pendingCount: 0,
};

export const SyncContext = createContext<SyncContextValue | null>(null);

export function SyncProvider(props: { children: ReactNode }): ReactNode {
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(DEFAULT_STATUS);

  useEffect(() => {
    // Fetch initial status
    void window.taskdeck.syncStatus().then((status) => {
      setSyncStatus(status);
    });

    // Subscribe to push events -- unsubscribe on unmount (leak prevention)
    const unsub = window.taskdeck.onSyncStatusChanged((data) => {
      setSyncStatus(data);
    });

    return unsub;
  }, []);

  const syncNow = useCallback(async (): Promise<void> => {
    await window.taskdeck.syncForce();
  }, []);

  return (
    <SyncContext value={{ syncStatus, syncNow }}>
      {props.children}
    </SyncContext>
  );
}
