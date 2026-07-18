import { type ReactNode, useState, useCallback } from 'react';
import type { TaskList } from '../../shared/ipc-types';

export interface ListSelectorProps {
  lists: TaskList[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreateList: (title: string) => void;
  onDeleteList: (id: string) => void;
  onRenameList: (id: string, title: string) => void;
  currentView: 'list' | 'today' | 'upcoming';
  onViewChange: (view: 'list' | 'today' | 'upcoming') => void;
}

export function ListSelector({
  lists,
  selectedId,
  onSelect,
  onCreateList,
  onDeleteList,
  onRenameList,
  currentView,
  onViewChange,
}: ListSelectorProps): ReactNode {
  const [newListTitle, setNewListTitle] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const handleCreateSubmit = useCallback(() => {
    const trimmed = newListTitle.trim();
    if (!trimmed) return;
    onCreateList(trimmed);
    setNewListTitle('');
    setIsCreating(false);
  }, [newListTitle, onCreateList]);

  const handleCreateKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleCreateSubmit();
      } else if (e.key === 'Escape') {
        setIsCreating(false);
        setNewListTitle('');
      }
    },
    [handleCreateSubmit],
  );

  const startRename = useCallback((list: TaskList) => {
    setEditingId(list.id);
    setEditTitle(list.title);
  }, []);

  const submitRename = useCallback(() => {
    if (editingId !== null && editTitle.trim() !== '') {
      onRenameList(editingId, editTitle.trim());
    }
    setEditingId(null);
    setEditTitle('');
  }, [editingId, editTitle, onRenameList]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitRename();
      } else if (e.key === 'Escape') {
        setEditingId(null);
        setEditTitle('');
      }
    },
    [submitRename],
  );

  return (
    <nav className="sidebar" aria-label="Task lists">
      {/* Smart views */}
      <div className="sidebar-section">
        <span className="sidebar-section-label">Views</span>
        <button
          className={`sidebar-item${currentView === 'today' ? ' sidebar-item-active' : ''}`}
          onClick={() => { onViewChange('today'); }}
          aria-label="Today view"
          type="button"
        >
          <svg className="sidebar-item-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M8 4.5V8L10.5 10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          <span>Today</span>
        </button>
        <button
          className={`sidebar-item${currentView === 'upcoming' ? ' sidebar-item-active' : ''}`}
          onClick={() => { onViewChange('upcoming'); }}
          aria-label="Upcoming view"
          type="button"
        >
          <svg className="sidebar-item-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M5 1.5V4M11 1.5V4M2.5 6.5H13.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          <span>Upcoming</span>
        </button>
      </div>

      {/* Task lists */}
      <div className="sidebar-section">
        <span className="sidebar-section-label">Lists</span>
        <div role="listbox" aria-label="Task lists">
          {lists.map((list) => (
            <div
              key={list.id}
              className={`sidebar-item${currentView === 'list' && selectedId === list.id ? ' sidebar-item-active' : ''}`}
              role="option"
              aria-selected={currentView === 'list' && selectedId === list.id}
              tabIndex={0}
              onClick={() => {
                onViewChange('list');
                onSelect(list.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onViewChange('list');
                  onSelect(list.id);
                }
              }}
            >
              <svg className="sidebar-item-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 4H12M4 8H12M4 12H9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              </svg>

              {editingId === list.id ? (
                <input
                  className="sidebar-rename-input"
                  type="text"
                  value={editTitle}
                  onChange={(e) => { setEditTitle(e.target.value); }}
                  onKeyDown={handleRenameKeyDown}
                  onBlur={submitRename}
                  aria-label="Rename list"
                  autoFocus
                  onClick={(e) => { e.stopPropagation(); }}
                />
              ) : (
                <>
                  <span className="sidebar-item-title">{list.title}</span>
                  <div className="sidebar-item-actions">
                    <button
                      className="sidebar-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        startRename(list);
                      }}
                      aria-label={`Rename "${list.title}"`}
                      type="button"
                    >
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path d="M9 1L11 3L4 10H2V8L9 1Z" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                      </svg>
                    </button>
                    <button
                      className="sidebar-action-btn sidebar-action-btn-danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteList(list.id);
                      }}
                      aria-label={`Delete "${list.title}"`}
                      type="button"
                    >
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path d="M2 3.5H10M4.5 3.5V2H7.5V3.5M5 5.5V9M7 5.5V9M3 3.5L3.5 10H8.5L9 3.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* New list */}
      <div className="sidebar-bottom">
        {isCreating ? (
          <div className="sidebar-create-form">
            <input
              className="sidebar-create-input"
              type="text"
              placeholder="List name"
              value={newListTitle}
              onChange={(e) => { setNewListTitle(e.target.value); }}
              onKeyDown={handleCreateKeyDown}
              onBlur={() => {
                if (!newListTitle.trim()) {
                  setIsCreating(false);
                }
              }}
              aria-label="New list name"
              autoFocus
            />
          </div>
        ) : (
          <button
            className="sidebar-new-list-btn"
            onClick={() => { setIsCreating(true); }}
            type="button"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M7 2V12M2 7H12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span>New List</span>
          </button>
        )}
      </div>
    </nav>
  );
}
