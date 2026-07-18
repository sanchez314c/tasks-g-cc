/**
 * src/main/event-bus.ts
 *
 * Typed event emitter. Decouples SyncEngine and AuthManager from
 * BrowserWindow lifecycle. main.ts wires EventBus emissions to
 * webContents.send() with null-safe window checks.
 */

import type { AuthState, Conflict, SyncStatus } from '../shared/ipc-types.js';

export interface EventMap {
  'sync:changed': { listIds: string[] };
  'sync:status-changed': SyncStatus;
  'sync:conflict': Conflict;
  'auth:state-changed': AuthState;
}

type Listener<K extends keyof EventMap> = (data: EventMap[K]) => void;

// Internal storage type. Listeners are stored as (data: never) => void
// which every Listener<K> is assignable to (contravariance of function params).
// On emit, we cast back to Listener<K> where K is statically known.
type StoredListener = (data: never) => void;

export class EventBus {
  private readonly listeners = new Map<keyof EventMap, Set<StoredListener>>();

  on<K extends keyof EventMap>(event: K, listener: Listener<K>): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
  }

  off<K extends keyof EventMap>(event: K, listener: Listener<K>): void {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(listener);
    }
  }

  emit<K extends keyof EventMap>(event: K, data: EventMap[K]): void {
    const set = this.listeners.get(event);
    if (set) {
      for (const fn of set) {
        // Safe: fn was added via on<K> with matching event key.
        // StoredListener erased the data type; cast back for the call.
        const typed = fn as unknown as Listener<K>;
        typed(data);
      }
    }
  }

  removeAllListeners(): void {
    this.listeners.clear();
  }
}
