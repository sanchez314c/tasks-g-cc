import type { ReactNode } from 'react';

export interface ViewSwitcherProps {
  currentView: 'list' | 'today' | 'upcoming';
  onViewChange: (view: 'list' | 'today' | 'upcoming') => void;
}

const TABS: { view: 'list' | 'today' | 'upcoming'; label: string }[] = [
  { view: 'list', label: 'Lists' },
  { view: 'today', label: 'Today' },
  { view: 'upcoming', label: 'Upcoming' },
];

export function ViewSwitcher({ currentView, onViewChange }: ViewSwitcherProps): ReactNode {
  return (
    <div className="view-switcher" role="tablist" aria-label="Task views">
      {TABS.map(({ view, label }) => (
        <button
          key={view}
          className={`view-tab${currentView === view ? ' view-tab-active' : ''}`}
          role="tab"
          aria-selected={currentView === view}
          tabIndex={currentView === view ? 0 : -1}
          onClick={() => { onViewChange(view); }}
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
