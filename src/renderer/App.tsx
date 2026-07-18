/**
 * App.tsx — Application shell.
 * Provider nesting, route handling, title bar, BYOK wizard,
 * about modal, keyboard shortcuts, conflict toast.
 */
import {
  type ReactNode,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ListSelector } from './components/ListSelector';
import { AuthProvider } from './state/auth-context';
import { SyncProvider } from './state/sync-context';
import { TaskProvider } from './state/task-context';
import { useAuth, useTasks, useSyncStatus } from './state/hooks';
import { ListView } from './views/ListView';
import { TodayView } from './views/TodayView';
import { UpcomingView } from './views/UpcomingView';
import { SettingsView } from './views/SettingsView';
import { OpQueueInspector } from './views/OpQueueInspector';
import type { Conflict } from '../shared/ipc-types';

// ─── Title Bar ─────────────────────────────────────────────────────────────

function TitleBar({ onAboutClick, onSettingsClick }: { onAboutClick: () => void; onSettingsClick: () => void }): ReactNode {
  const handleMinimize = useCallback(() => { void window.taskdeck.windowMinimize(); }, []);
  const handleMaximize = useCallback(() => { void window.taskdeck.windowMaximize(); }, []);
  const handleClose = useCallback(() => { void window.taskdeck.windowClose(); }, []);

  return (
    <div className="title-bar" data-testid="title-bar">
      <div className="title-bar-drag" />
      <div className="title-bar-left">
        <span className="app-name" data-testid="app-name">TaskDeck</span>
        <button
          className="title-bar-action about-btn"
          onClick={onAboutClick}
          aria-label="About TaskDeck"
          data-testid="about-btn"
        >
          &#9432;
        </button>
        <button
          className="title-bar-action settings-btn"
          onClick={onSettingsClick}
          aria-label="Settings"
          data-testid="settings-btn"
        >
          &#9881;
        </button>
      </div>
      <div className="title-bar-right">
        <button
          className="window-ctrl-btn window-ctrl-btn--minimize"
          onClick={handleMinimize}
          aria-label="Minimize"
          data-testid="window-minimize"
        >
          &#8722;
        </button>
        <button
          className="window-ctrl-btn window-ctrl-btn--maximize"
          onClick={handleMaximize}
          aria-label="Maximize"
          data-testid="window-maximize"
        >
          &#9633;
        </button>
        <button
          className="window-ctrl-btn window-ctrl-btn--close"
          onClick={handleClose}
          aria-label="Close"
          data-testid="window-close"
        >
          &#10005;
        </button>
      </div>
    </div>
  );
}

// ─── About Modal ───────────────────────────────────────────────────────────

function AboutModal({ onClose }: { onClose: () => void }): ReactNode {
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => { window.removeEventListener('keydown', handleKey); };
  }, [onClose]);

  return (
    <div
      className="modal-overlay about-overlay"
      data-testid="about-modal"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="modal-panel about-modal">
        <div className="modal-header">
          <span className="app-name">TaskDeck</span>
        </div>
        <div className="modal-body">
          <p className="about-version">
            v{window.taskdeck.version}
          </p>
          <p className="about-description">
            Premium Google Tasks desktop client for Linux.
            Neo-Noir Glass Monitor design system.
          </p>
        </div>
        <button className="about-close-btn" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

// ─── BYOK Wizard (FirstRunWizard) ──────────────────────────────────────────

type WizardStep = 3 | 4 | 5;

function FirstRunWizard(): ReactNode {
  const { login } = useAuth();
  const [step, setStep] = useState<WizardStep>(3);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const clientIdValid = clientId.endsWith('.apps.googleusercontent.com') && clientId.length > 30;
  const clientSecretValid = clientSecret.length > 0;

  const handleConnect = useCallback(async () => {
    if (!clientIdValid || !clientSecretValid) return;
    setIsConnecting(true);
    setError(null);
    try {
      const result = await login(clientId, clientSecret);
      if (result.success) {
        setStep(5);
      } else {
        setError(result.error ?? 'Connection failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setIsConnecting(false);
    }
  }, [clientId, clientSecret, clientIdValid, clientSecretValid, login]);

  const progressPercent = step === 3 ? 33 : step === 4 ? 66 : 100;

  return (
    <div className="wizard-overlay" data-testid="wizard">
      <div className="wizard-panel">
        <div className="wizard-progress" data-testid="wizard-progress">
          <div
            className="wizard-progress-fill"
            style={{ width: `${String(progressPercent)}%` }}
          />
        </div>

        <div className="wizard-header">
          <span className="app-name">TaskDeck</span>
          <p className="wizard-subtitle">Connect your Google account</p>
        </div>

        {step === 3 && (
          <div className="wizard-step" data-testid="wizard-step-3">
            <h3 className="wizard-step-title">Enter your credentials</h3>
            <p className="wizard-step-desc">
              TaskDeck uses your own Google Cloud OAuth credentials.
              Your data stays on your machine.
            </p>
            <div className="wizard-field">
              <label className="wizard-label" htmlFor="client-id">Client ID</label>
              <input
                id="client-id"
                className={`wizard-input${clientId.length > 0 && !clientIdValid ? ' wizard-input--error' : ''}`}
                type="text"
                placeholder="xxxx.apps.googleusercontent.com"
                value={clientId}
                onChange={(e) => { setClientId(e.target.value); }}
                data-testid="wizard-client-id"
              />
              {clientId.length > 0 && !clientIdValid && (
                <span className="wizard-error">Must end with .apps.googleusercontent.com</span>
              )}
            </div>
            <div className="wizard-field">
              <label className="wizard-label" htmlFor="client-secret">Client Secret</label>
              <input
                id="client-secret"
                className="wizard-input"
                type="password"
                placeholder="Your client secret"
                value={clientSecret}
                onChange={(e) => { setClientSecret(e.target.value); }}
                data-testid="wizard-client-secret"
              />
            </div>
            <button
              className="wizard-btn wizard-btn--primary"
              disabled={!clientIdValid || !clientSecretValid}
              onClick={() => { setStep(4); }}
              data-testid="wizard-next"
            >
              Next
            </button>
          </div>
        )}

        {step === 4 && (
          <div className="wizard-step" data-testid="wizard-step-4">
            <h3 className="wizard-step-title">Connect to Google Tasks</h3>
            <p className="wizard-step-desc">
              Click Connect to authorize TaskDeck with your Google account.
            </p>
            {error !== null && error !== '' && (
              <div className="wizard-error-banner" data-testid="wizard-error">{error}</div>
            )}
            <button
              className="wizard-btn wizard-btn--primary"
              disabled={isConnecting}
              onClick={() => { void handleConnect(); }}
              data-testid="wizard-connect"
            >
              {isConnecting ? 'Connecting...' : 'Connect'}
            </button>
            <button
              className="wizard-btn wizard-btn--secondary"
              onClick={() => { setStep(3); }}
              disabled={isConnecting}
            >
              Back
            </button>
          </div>
        )}

        {step === 5 && (
          <div className="wizard-step" data-testid="wizard-step-5">
            <div className="wizard-success">
              <span className="wizard-success-icon">&#10003;</span>
              <h3 className="wizard-step-title">Connected</h3>
              <p className="wizard-step-desc">
                TaskDeck is ready. Your tasks will sync automatically.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── View Switcher Tabs ────────────────────────────────────────────────────

function ViewTabs(): ReactNode {
  const { currentView, setView } = useTasks();

  return (
    <div className="view-switcher" data-testid="view-switcher" role="tablist">
      <button
        className={`view-tab${currentView === 'list' ? ' view-tab--active' : ''}`}
        onClick={() => { setView('list'); }}
        role="tab"
        aria-selected={currentView === 'list'}
        data-testid="view-tab-list"
      >
        Lists
      </button>
      <button
        className={`view-tab${currentView === 'today' ? ' view-tab--active' : ''}`}
        onClick={() => { setView('today'); }}
        role="tab"
        aria-selected={currentView === 'today'}
        data-testid="view-tab-today"
      >
        Today
      </button>
      <button
        className={`view-tab${currentView === 'upcoming' ? ' view-tab--active' : ''}`}
        onClick={() => { setView('upcoming'); }}
        role="tab"
        aria-selected={currentView === 'upcoming'}
        data-testid="view-tab-upcoming"
      >
        Upcoming
      </button>
    </div>
  );
}

// ─── Conflict Toast ────────────────────────────────────────────────────────

function ConflictToast({
  conflict: _conflict,
  onDismiss,
}: {
  conflict: Conflict;
  onDismiss: () => void;
}): ReactNode {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 8000);
    return () => { clearTimeout(timer); };
  }, [onDismiss]);

  return (
    <div className="toast" data-testid="conflict-toast">
      <div className="toast-content">
        <span className="conflict-badge">Conflict</span>
        <span className="toast-text">
          A task was modified on another device
        </span>
      </div>
      <button className="toast-dismiss" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

// ─── Quick-Add Route (standalone, no context providers) ───────────────────

function QuickAddRoute(): ReactNode {
  const [title, setTitle] = useState('');
  const [lists, setLists] = useState<{ id: string; title: string }[]>([]);
  const [selectedListId, setSelectedListId] = useState('');
  const [confirmation, setConfirmation] = useState<string | null>(null);

  useEffect(() => {
    void window.taskdeck.listTaskLists().then((fetched) => {
      const active = fetched.filter((l) => !l.deleted);
      setLists(active.map((l) => ({ id: l.id, title: l.title })));
      if (active.length > 0 && active[0] !== undefined) {
        setSelectedListId(active[0].id);
      }
    });
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void window.taskdeck.windowClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => { window.removeEventListener('keydown', handleKey); };
  }, []);

  const handleSubmit = useCallback(() => {
    const trimmed = title.trim();
    if (!trimmed || !selectedListId) return;

    void window.taskdeck.quickAddSubmit({ listId: selectedListId, title: trimmed }).then(() => {
      setTitle('');
      const listName = lists.find((l) => l.id === selectedListId)?.title ?? 'list';
      setConfirmation(`Added to ${listName}`);
      setTimeout(() => { setConfirmation(null); }, 1500);
    });
  }, [title, selectedListId, lists]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  }, [handleSubmit]);

  return (
    <div className="quick-add-window" data-testid="quick-add-window">
      <div className="quick-add-bar">
        <input
          className="quick-add-input"
          type="text"
          placeholder="Quick add task..."
          value={title}
          onChange={(e) => { setTitle(e.target.value); }}
          onKeyDown={handleKeyDown}
          autoFocus
          data-testid="quick-add-input"
        />
        {lists.length > 1 && (
          <select
            className="quick-add-list-select"
            value={selectedListId}
            onChange={(e) => { setSelectedListId(e.target.value); }}
            aria-label="Select list"
            data-testid="quick-add-list-select"
          >
            {lists.map((list) => (
              <option key={list.id} value={list.id}>{list.title}</option>
            ))}
          </select>
        )}
      </div>
      {confirmation !== null && (
        <span className="quick-add-confirmation" aria-live="polite" data-testid="quick-add-confirmation">
          {confirmation}
        </span>
      )}
    </div>
  );
}

// ─── Main App Content ──────────────────────────────────────────────────────

function AppContent(): ReactNode {
  const { authState } = useAuth();
  const {
    taskLists,
    selectedListId,
    currentView,
    selectList,
    setView,
    createTaskList,
    updateTaskList,
    deleteTaskList,
  } = useTasks();
  const [showAbout, setShowAbout] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const conflictCleanupRef = useRef<(() => void) | null>(null);

  // Quick-add hash route
  const isQuickAdd = typeof window !== 'undefined' && window.location.hash === '#/quick-add';

  // Register keyboard shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      // Escape: close modals
      if (e.key === 'Escape') {
        setShowAbout(false);
        setShowSettings(false);
        setShowInspector(false);
        return;
      }

      // Only process Ctrl shortcuts when not in an input
      if (!e.ctrlKey) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;

      switch (e.key) {
        case '1': {
          e.preventDefault();
          setView('list');
          break;
        }
        case '2': {
          e.preventDefault();
          setView('today');
          break;
        }
        case '3': {
          e.preventDefault();
          setView('upcoming');
          break;
        }
        case ',': {
          e.preventDefault();
          setShowSettings(true);
          break;
        }
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => { window.removeEventListener('keydown', handleKey); };
  }, [setView]);

  // Subscribe to sync:conflict push events
  useEffect(() => {
    const unsub = window.taskdeck.onSyncConflict((conflict) => {
      setConflicts((prev) => [...prev, conflict]);
    });
    conflictCleanupRef.current = unsub;
    return () => { unsub(); };
  }, []);

  // Quick-add route: standalone component with its own IPC wiring
  if (isQuickAdd) {
    return <QuickAddRoute />;
  }

  // Unauthenticated / revoked: show wizard
  if (authState.status === 'unauthenticated' || authState.status === 'revoked') {
    return <FirstRunWizard />;
  }

  // Network error state
  if (authState.status === 'network_error') {
    return (
      <div className="app-container" data-testid="app-container">
        <TitleBar onAboutClick={() => { setShowAbout(true); }} onSettingsClick={() => { setShowSettings(true); }} />
        <div className="app-error-state">
          <p className="error-text">Network error: {authState.message}</p>
          <p className="error-hint">Check your connection and try again</p>
        </div>
        {showAbout && <AboutModal onClose={() => { setShowAbout(false); }} />}
      </div>
    );
  }

  // Authenticated: full shell
  const currentViewComponent = (() => {
    switch (currentView) {
      case 'list': return <ListView />;
      case 'today': return <TodayView />;
      case 'upcoming': return <UpcomingView />;
    }
  })();

  return (
    <div className="app-container" data-testid="app-container">
      <TitleBar onAboutClick={() => { setShowAbout(true); }} onSettingsClick={() => { setShowSettings(true); }} />

      <div className="app-body" data-testid="app-body">
        <div className="sidebar" data-testid="sidebar">
          <ListSelector
            lists={taskLists}
            selectedId={selectedListId}
            onSelect={selectList}
            onCreateList={(title) => { void createTaskList(title); }}
            onDeleteList={(id) => { void deleteTaskList(id); }}
            onRenameList={(id, title) => { void updateTaskList(id, title); }}
            currentView={currentView}
            onViewChange={setView}
          />
        </div>
        <div className="main-content" data-testid="main-content">
          <ViewTabs />
          <div className="view-content" data-testid="view-content">
            {currentViewComponent}
          </div>
        </div>
      </div>

      <div className="status-bar" data-testid="status-bar">
        <SyncStatusDisplay onPendingClick={() => { setShowInspector(true); }} />
      </div>

      {/* Settings modal */}
      {showSettings && <SettingsView onClose={() => { setShowSettings(false); }} />}

      {/* Op-queue inspector */}
      {showInspector && <OpQueueInspector onClose={() => { setShowInspector(false); }} />}

      {/* About modal */}
      {showAbout && <AboutModal onClose={() => { setShowAbout(false); }} />}

      {/* Conflict toasts */}
      {conflicts.length > 0 && (
        <div className="toast-container" data-testid="toast-container">
          {conflicts.map((c) => (
            <ConflictToast
              key={c.id}
              conflict={c}
              onDismiss={() => {
                setConflicts((prev) => prev.filter((x) => x.id !== c.id));
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Sync Status Display (bottom bar content) ─────────────────────────────

function SyncStatusDisplay({ onPendingClick }: { onPendingClick: () => void }): ReactNode {
  const { syncStatus } = useSyncStatus();

  const dotClass =
    syncStatus.state === 'idle'
      ? 'sync-dot sync-dot--idle'
      : syncStatus.state === 'pushing'
        ? 'sync-dot sync-dot--pushing'
        : 'sync-dot sync-dot--pulling';

  const statusText =
    syncStatus.isOffline
      ? 'Offline'
      : syncStatus.state === 'idle'
        ? syncStatus.lastSync !== null
          ? `Last sync: ${new Date(syncStatus.lastSync).toLocaleTimeString()}`
          : 'Ready'
        : syncStatus.state === 'pushing'
          ? 'Pushing...'
          : 'Pulling...';

  return (
    <>
      <span className={dotClass} data-testid="sync-dot" />
      <span className="status-text" data-testid="status-text">{statusText}</span>
      {syncStatus.pendingCount > 0 && (
        <button
          className="op-count op-count--clickable"
          onClick={onPendingClick}
          data-testid="op-count"
          aria-label="Open operation queue"
        >
          {syncStatus.pendingCount} pending
        </button>
      )}
    </>
  );
}

// ─── App (root) ────────────────────────────────────────────────────────────

export function App(): ReactNode {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SyncProvider>
          <TaskProvider>
            <AppContent />
          </TaskProvider>
        </SyncProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
