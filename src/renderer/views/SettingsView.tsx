/**
 * SettingsView -- Settings modal.
 * Sections: Account, Sync, Shortcuts, Auto-Start, About.
 * Uses context hooks for auth/sync state, window.taskdeck for settings IPC.
 */
import { type ReactNode, useState, useEffect, useCallback } from 'react';
import { useAuth, useSyncStatus } from '../state/hooks';
import type { Settings } from '../../shared/ipc-types';

export interface SettingsViewProps {
  onClose: () => void;
}

export function SettingsView({ onClose }: SettingsViewProps): ReactNode {
  const { authState, logout } = useAuth();
  const { syncStatus, syncNow } = useSyncStatus();

  const [settings, setSettings] = useState<Settings | null>(null);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);

  // Load settings on mount
  useEffect(() => {
    void window.taskdeck.settingsGet().then((s) => {
      setSettings(s);
    });
  }, []);

  // Escape to close
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showDisconnectConfirm) {
          setShowDisconnectConfirm(false);
        } else if (showResetConfirm) {
          setShowResetConfirm(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => { window.removeEventListener('keydown', handleKey); };
  }, [onClose, showDisconnectConfirm, showResetConfirm]);

  // Update a single setting
  const updateSetting = useCallback(async <K extends keyof Settings>(
    key: K,
    value: Settings[K],
  ): Promise<void> => {
    if (settings === null) return;
    const updated = await window.taskdeck.settingsUpdate({ [key]: value });
    setSettings(updated);
  }, [settings]);

  // Disconnect (logout)
  const handleDisconnect = useCallback(async (): Promise<void> => {
    await logout();
    setShowDisconnectConfirm(false);
    onClose();
  }, [logout, onClose]);

  // Re-authorize: logout then close (wizard will appear)
  const handleReauthorize = useCallback(async (): Promise<void> => {
    await logout();
    onClose();
  }, [logout, onClose]);

  // Reset cache / DB rebuild
  const handleResetCache = useCallback(async (): Promise<void> => {
    setIsRebuilding(true);
    try {
      await window.taskdeck.dbRebuild();
    } finally {
      setIsRebuilding(false);
      setShowResetConfirm(false);
    }
  }, []);

  const isConnected = authState.status === 'authenticated';

  return (
    <div
      className="modal-overlay settings-overlay"
      data-testid="settings-modal"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-heading"
    >
      <div className="modal-panel settings-panel">
        <div className="modal-header">
          <h2 id="settings-heading" className="modal-title">Settings</h2>
          <button
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close settings"
            data-testid="settings-close"
          >
            &#10005;
          </button>
        </div>

        <div className="modal-body settings-body">
          {/* ── ACCOUNT ──────────────────────────────────── */}
          <section className="settings-section" data-testid="settings-account">
            <h3 className="settings-section-label">Account</h3>
            <div className="settings-status-card">
              <span
                className={`settings-status-dot${isConnected ? ' settings-status-dot--connected' : ''}`}
                data-testid="settings-status-dot"
                aria-hidden="true"
              />
              <div className="settings-status-info">
                <span className="settings-status-text" data-testid="settings-status-text">
                  {isConnected ? 'Connected' : 'Disconnected'}
                </span>
                {syncStatus.lastSync !== null && (
                  <span className="settings-last-sync" data-testid="settings-last-sync">
                    Last sync: {new Date(syncStatus.lastSync).toLocaleTimeString()}
                  </span>
                )}
              </div>
            </div>
            <div className="settings-actions">
              <button
                className="btn btn--ghost btn--danger"
                onClick={() => { setShowDisconnectConfirm(true); }}
                data-testid="settings-disconnect-btn"
              >
                Disconnect
              </button>
              <button
                className="btn btn--ghost"
                onClick={() => { void handleReauthorize(); }}
                data-testid="settings-reauthorize-btn"
              >
                Re-authorize
              </button>
            </div>
          </section>

          {/* ── SYNC ─────────────────────────────────────── */}
          <section className="settings-section" data-testid="settings-sync">
            <h3 className="settings-section-label">Sync</h3>
            {settings !== null && (
              <>
                <div className="settings-field">
                  <label className="settings-field-label" htmlFor="poll-focused">
                    Focused interval (seconds)
                  </label>
                  <input
                    id="poll-focused"
                    className="settings-input"
                    type="number"
                    min={10}
                    max={600}
                    value={settings.pollIntervalFocused}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!isNaN(val) && val >= 10 && val <= 600) {
                        void updateSetting('pollIntervalFocused', val);
                      }
                    }}
                    data-testid="settings-poll-focused"
                  />
                </div>
                <div className="settings-field">
                  <label className="settings-field-label" htmlFor="poll-unfocused">
                    Unfocused interval (seconds)
                  </label>
                  <input
                    id="poll-unfocused"
                    className="settings-input"
                    type="number"
                    min={60}
                    max={3600}
                    value={settings.pollIntervalUnfocused}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!isNaN(val) && val >= 60 && val <= 3600) {
                        void updateSetting('pollIntervalUnfocused', val);
                      }
                    }}
                    data-testid="settings-poll-unfocused"
                  />
                </div>
              </>
            )}
            <div className="settings-actions">
              <button
                className="btn btn--primary"
                onClick={() => { void syncNow(); }}
                data-testid="settings-sync-now"
              >
                Sync Now
              </button>
              <button
                className="btn btn--ghost btn--danger"
                onClick={() => { setShowResetConfirm(true); }}
                data-testid="settings-reset-cache"
              >
                Reset Cache
              </button>
            </div>
          </section>

          {/* ── SHORTCUTS ────────────────────────────────── */}
          <section className="settings-section" data-testid="settings-shortcuts">
            <h3 className="settings-section-label">Shortcuts</h3>
            <div className="settings-field">
              <span className="settings-field-label">Global hotkey</span>
              <kbd className="settings-hotkey" data-testid="settings-hotkey">
                {settings?.globalHotkey ?? 'Loading...'}
              </kbd>
            </div>
          </section>

          {/* ── AUTO-START ───────────────────────────────── */}
          <section className="settings-section" data-testid="settings-autostart">
            <h3 className="settings-section-label">Auto-Start</h3>
            {settings !== null && (
              <label className="settings-toggle" data-testid="settings-autostart-toggle">
                <input
                  type="checkbox"
                  checked={settings.autoStart}
                  onChange={(e) => {
                    void updateSetting('autoStart', e.target.checked);
                  }}
                  data-testid="settings-autostart-checkbox"
                />
                <span className="settings-toggle-text">Launch on login</span>
              </label>
            )}
          </section>

          {/* ── ABOUT ────────────────────────────────────── */}
          <section className="settings-section" data-testid="settings-about">
            <h3 className="settings-section-label">About</h3>
            <p className="settings-about-version" data-testid="settings-version">
              TaskDeck v{window.taskdeck.version}
            </p>
            <p className="settings-about-desc">
              Premium Google Tasks desktop client for Linux.
            </p>
          </section>
        </div>

        {/* ── Disconnect confirmation ──────────────────── */}
        {showDisconnectConfirm && (
          <div
            className="settings-confirm-overlay"
            data-testid="disconnect-confirm"
            role="alertdialog"
            aria-labelledby="disconnect-confirm-heading"
          >
            <div className="settings-confirm-panel">
              <h3 id="disconnect-confirm-heading" className="settings-confirm-title">
                Disconnect account?
              </h3>
              <p className="settings-confirm-text">
                Your credentials will be removed. You can reconnect later.
              </p>
              <div className="settings-confirm-actions">
                <button
                  className="btn btn--ghost"
                  onClick={() => { setShowDisconnectConfirm(false); }}
                  data-testid="disconnect-cancel"
                >
                  Cancel
                </button>
                <button
                  className="btn btn--ghost btn--danger"
                  onClick={() => { void handleDisconnect(); }}
                  data-testid="disconnect-confirm-btn"
                >
                  Disconnect
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Reset cache confirmation ────────────────── */}
        {showResetConfirm && (
          <div
            className="settings-confirm-overlay"
            data-testid="reset-confirm"
            role="alertdialog"
            aria-labelledby="reset-confirm-heading"
          >
            <div className="settings-confirm-panel">
              <h3 id="reset-confirm-heading" className="settings-confirm-title">
                Reset local cache?
              </h3>
              {syncStatus.pendingCount > 0 && (
                <div className="settings-warning-box" data-testid="reset-pending-warning">
                  {syncStatus.pendingCount} pending operation{syncStatus.pendingCount !== 1 ? 's' : ''} will be lost.
                </div>
              )}
              <p className="settings-confirm-text">
                All local data will be rebuilt from Google Tasks.
              </p>
              <div className="settings-confirm-actions">
                <button
                  className="btn btn--ghost"
                  onClick={() => { setShowResetConfirm(false); }}
                  data-testid="reset-cancel"
                >
                  Cancel
                </button>
                <button
                  className="btn btn--ghost btn--danger"
                  onClick={() => { void handleResetCache(); }}
                  disabled={isRebuilding}
                  data-testid="reset-confirm-btn"
                >
                  {isRebuilding ? 'Rebuilding...' : 'Reset Cache'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
