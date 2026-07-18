import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventBus } from '../event-bus.js';
import type { SyncStatus, AuthState, Conflict } from '../../shared/ipc-types.js';

describe('EventBus', () => {
  let bus: EventBus;

  beforeEach(() => {
    bus = new EventBus();
  });

  // ── on / emit ───────────────────────────────────────────────────────────

  it('delivers sync:changed to registered listener', () => {
    const listener = vi.fn();
    bus.on('sync:changed', listener);
    bus.emit('sync:changed', { listIds: ['a', 'b'] });
    expect(listener).toHaveBeenCalledWith({ listIds: ['a', 'b'] });
  });

  it('delivers sync:status-changed with full payload', () => {
    const status: SyncStatus = {
      state: 'pushing',
      isOffline: false,
      lastSync: '2026-01-01T00:00:00Z',
      lastError: null,
      pendingCount: 3,
    };
    const listener = vi.fn();
    bus.on('sync:status-changed', listener);
    bus.emit('sync:status-changed', status);
    expect(listener).toHaveBeenCalledWith(status);
  });

  it('delivers sync:conflict with full payload', () => {
    const conflict: Conflict = {
      id: '00000000-0000-0000-0000-000000000001',
      taskId: '00000000-0000-0000-0000-000000000002',
      listId: '00000000-0000-0000-0000-000000000003',
      localVersion: '{"title":"local"}',
      serverVersion: '{"title":"server"}',
      resolved: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const listener = vi.fn();
    bus.on('sync:conflict', listener);
    bus.emit('sync:conflict', conflict);
    expect(listener).toHaveBeenCalledWith(conflict);
  });

  it('delivers auth:state-changed with discriminated union', () => {
    const state: AuthState = { status: 'revoked' };
    const listener = vi.fn();
    bus.on('auth:state-changed', listener);
    bus.emit('auth:state-changed', state);
    expect(listener).toHaveBeenCalledWith(state);
  });

  // ── multiple listeners ─────────────────────────────────────────────────

  it('calls all listeners for the same event', () => {
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    bus.on('sync:changed', a);
    bus.on('sync:changed', b);
    bus.on('sync:changed', c);
    bus.emit('sync:changed', { listIds: ['x'] });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).toHaveBeenCalledTimes(1);
  });

  // ── isolation between events ───────────────────────────────────────────

  it('does not deliver events to listeners of other events', () => {
    const syncListener = vi.fn();
    const authListener = vi.fn();
    bus.on('sync:changed', syncListener);
    bus.on('auth:state-changed', authListener);
    bus.emit('sync:changed', { listIds: [] });
    expect(syncListener).toHaveBeenCalledTimes(1);
    expect(authListener).not.toHaveBeenCalled();
  });

  // ── off ─────────────────────────────────────────────────────────────────

  it('off() removes a specific listener', () => {
    const listener = vi.fn();
    bus.on('sync:changed', listener);
    bus.off('sync:changed', listener);
    bus.emit('sync:changed', { listIds: [] });
    expect(listener).not.toHaveBeenCalled();
  });

  it('off() only removes the specified listener, others remain', () => {
    const keep = vi.fn();
    const remove = vi.fn();
    bus.on('sync:changed', keep);
    bus.on('sync:changed', remove);
    bus.off('sync:changed', remove);
    bus.emit('sync:changed', { listIds: [] });
    expect(keep).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  });

  it('off() is safe for unregistered listener (no-op)', () => {
    const listener = vi.fn();
    expect(() => { bus.off('sync:changed', listener); }).not.toThrow();
  });

  // ── removeAllListeners ─────────────────────────────────────────────────

  it('removeAllListeners() clears all events', () => {
    const a = vi.fn();
    const b = vi.fn();
    bus.on('sync:changed', a);
    bus.on('auth:state-changed', b);
    bus.removeAllListeners();
    bus.emit('sync:changed', { listIds: [] });
    bus.emit('auth:state-changed', { status: 'unauthenticated' });
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
  });

  // ── no-listener safety ─────────────────────────────────────────────────

  it('emit with no listeners does not throw', () => {
    expect(() => { bus.emit('sync:changed', { listIds: [] }); }).not.toThrow();
  });

  // ── listener leak prevention ───────────────────────────────────────────

  it('same listener added twice is stored once (Set semantics)', () => {
    const listener = vi.fn();
    bus.on('sync:changed', listener);
    bus.on('sync:changed', listener);
    bus.emit('sync:changed', { listIds: [] });
    // Set deduplicates, so listener called once
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('multiple emits call listener each time', () => {
    const listener = vi.fn();
    bus.on('sync:changed', listener);
    bus.emit('sync:changed', { listIds: ['1'] });
    bus.emit('sync:changed', { listIds: ['2'] });
    bus.emit('sync:changed', { listIds: ['3'] });
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
