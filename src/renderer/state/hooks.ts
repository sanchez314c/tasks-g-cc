import { useContext } from 'react';
import { AuthContext } from './auth-context';
import { TaskContext } from './task-context';
import { SyncContext } from './sync-context';
import type { AuthContextValue } from './auth-context';
import type { TaskContextValue } from './task-context';
import type { SyncContextValue } from './sync-context';

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

export function useTasks(): TaskContextValue {
  const ctx = useContext(TaskContext);
  if (ctx === null) {
    throw new Error('useTasks must be used within a TaskProvider');
  }
  return ctx;
}

export function useSyncStatus(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (ctx === null) {
    throw new Error('useSyncStatus must be used within a SyncProvider');
  }
  return ctx;
}
