import { type ReactNode, createContext } from 'react';
import type { SyncStatus } from '../../shared/ipc-types';

export interface SyncContextValue {
  syncStatus: SyncStatus;
  syncNow: () => Promise<void>;
}

export const SyncContext = createContext<SyncContextValue | null>(null);

export function SyncProvider(_props: { children: ReactNode }): ReactNode {
  throw new Error('NotImplemented: SyncProvider -- Skill 11');
}
