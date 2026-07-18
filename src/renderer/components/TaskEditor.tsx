import { type ReactNode, useState, useCallback, useRef, useEffect } from 'react';
import type { Task } from '../../shared/ipc-types';

export interface TaskEditorProps {
  task?: Task;
  listId: string;
  onSave: (data: { title: string; notes?: string; due?: string }) => void;
  onCancel: () => void;
}

const MAX_TITLE = 1024;
const MAX_NOTES = 8192;

export function TaskEditor({ task, listId: _listId, onSave, onCancel }: TaskEditorProps): ReactNode {
  const [title, setTitle] = useState(task?.title ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [due, setDue] = useState(task?.due ?? '');
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const handleSave = useCallback(() => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const data: { title: string; notes?: string; due?: string } = { title: trimmed };
    const trimmedNotes = notes.trim();
    if (trimmedNotes) data.notes = trimmedNotes;
    if (due) data.due = due;
    onSave(data);
  }, [title, notes, due, onSave]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    },
    [onCancel],
  );

  const handleTitleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSave();
      }
      handleKeyDown(e);
    },
    [handleSave, handleKeyDown],
  );

  return (
    <div className="task-editor" role="form" aria-label={task ? 'Edit task' : 'New task'} onKeyDown={handleKeyDown}>
      <div className="task-editor-field">
        <input
          ref={titleRef}
          className="task-editor-title"
          type="text"
          placeholder="Task title"
          value={title}
          maxLength={MAX_TITLE}
          onChange={(e) => { setTitle(e.target.value); }}
          onKeyDown={handleTitleKeyDown}
          aria-label="Task title"
          required
        />
      </div>

      <div className="task-editor-field">
        <textarea
          className="task-editor-notes"
          placeholder="Notes"
          value={notes}
          maxLength={MAX_NOTES}
          onChange={(e) => { setNotes(e.target.value); }}
          aria-label="Task notes"
          rows={3}
        />
        <span className="task-editor-counter">
          {notes.length}/{MAX_NOTES}
        </span>
      </div>

      <div className="task-editor-field">
        <input
          className="task-editor-due"
          type="date"
          value={due}
          onChange={(e) => { setDue(e.target.value); }}
          aria-label="Due date"
        />
      </div>

      <div className="task-editor-actions">
        <button
          className="task-editor-btn task-editor-btn-ghost"
          type="button"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          className="task-editor-btn task-editor-btn-primary"
          type="button"
          onClick={handleSave}
          disabled={!title.trim()}
        >
          {task ? 'Save' : 'Add'}
        </button>
      </div>
    </div>
  );
}
