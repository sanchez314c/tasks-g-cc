import type { ReactNode } from 'react';

export interface EmptyStateProps {
  view: 'list' | 'today' | 'upcoming' | 'queue';
  message?: string;
}

const VIEW_CONFIG: Record<string, { icon: ReactNode; defaultMessage: string; hint?: string }> = {
  list: {
    icon: (
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <rect x="8" y="10" width="24" height="20" rx="3" stroke="currentColor" strokeWidth="1.5" />
        <path d="M14 17H26M14 22H22M14 27H18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
    defaultMessage: 'No tasks yet',
    hint: 'Press Ctrl+N',
  },
  today: {
    icon: (
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <circle cx="20" cy="20" r="12" stroke="currentColor" strokeWidth="1.5" />
        <path d="M20 12V20L26 24" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
    defaultMessage: 'Nothing due today',
  },
  upcoming: {
    icon: (
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <rect x="8" y="10" width="24" height="22" rx="3" stroke="currentColor" strokeWidth="1.5" />
        <path d="M14 6V12M26 6V12M8 16H32" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="20" cy="24" r="2" fill="currentColor" />
      </svg>
    ),
    defaultMessage: 'All clear ahead',
  },
  queue: {
    icon: (
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path d="M12 20H28M12 14H28M12 26H28" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="20" cy="20" r="12" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
    ),
    defaultMessage: 'No pending operations',
  },
};

export function EmptyState({ view, message }: EmptyStateProps): ReactNode {
  const config = VIEW_CONFIG[view] ?? VIEW_CONFIG.list ?? { icon: null, defaultMessage: '' };

  return (
    <div className="empty-state" role="status">
      <div className="empty-state-icon">
        {config.icon}
      </div>
      <p className="empty-state-message">
        {message ?? config.defaultMessage}
      </p>
      {config.hint !== undefined && message === undefined && (
        <p className="empty-state-hint">
          {config.hint}
        </p>
      )}
    </div>
  );
}
