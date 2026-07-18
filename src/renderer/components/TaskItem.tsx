import { type ReactNode, useState, useCallback } from 'react';
import type { Task } from '../../shared/ipc-types';

export interface TaskItemProps {
  task: Task;
  onComplete: (id: string) => void;
  onUncomplete: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (task: Task) => void;
  indent?: boolean;
  showListName?: string;
}

function formatDueDate(due: string): string {
  const dueDate = new Date(due + 'T00:00:00');
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dueDay = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());

  if (dueDay.getTime() === today.getTime()) return 'Today';
  if (dueDay.getTime() === tomorrow.getTime()) return 'Tomorrow';

  return dueDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getDueChipClass(due: string, isCompleted: boolean): string {
  if (isCompleted) return 'due-chip due-chip-completed';
  const dueDate = new Date(due + 'T00:00:00');
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dueDay = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());

  if (dueDay.getTime() < today.getTime()) return 'due-chip due-chip-overdue';
  if (dueDay.getTime() === today.getTime()) return 'due-chip due-chip-today';
  return 'due-chip due-chip-future';
}

export function TaskItem({
  task,
  onComplete,
  onUncomplete,
  onDelete,
  onEdit,
  indent = false,
  showListName,
}: TaskItemProps): ReactNode {
  const [hovered, setHovered] = useState(false);
  const isCompleted = task.status === 'completed';

  const handleCheckbox = useCallback(() => {
    if (isCompleted) {
      onUncomplete(task.id);
    } else {
      onComplete(task.id);
    }
  }, [isCompleted, task.id, onComplete, onUncomplete]);

  const handleEdit = useCallback(() => {
    onEdit(task);
  }, [onEdit, task]);

  const handleDelete = useCallback(() => {
    onDelete(task.id);
  }, [onDelete, task.id]);

  return (
    <div
      className={`task-row${isCompleted ? ' task-row-completed' : ''}`}
      role="option"
      aria-checked={isCompleted}
      aria-label={task.title}
      onMouseEnter={() => { setHovered(true); }}
      onMouseLeave={() => { setHovered(false); }}
      style={indent ? { paddingLeft: '24px' } : undefined}
    >
      <button
        className={`task-checkbox${isCompleted ? ' task-checkbox-checked' : ''}`}
        onClick={handleCheckbox}
        aria-label={isCompleted ? `Mark "${task.title}" incomplete` : `Mark "${task.title}" complete`}
        type="button"
      >
        {isCompleted && (
          <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
            <path
              d="M1 3.5L3.5 6L9 1"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>

      <div className="task-body">
        <span className={`task-title${isCompleted ? ' task-title-completed' : ''}`}>
          {task.title}
        </span>
        {task.notes && (
          <span className="task-notes-preview">{task.notes}</span>
        )}
        {showListName !== undefined && showListName !== '' && (
          <span className="task-list-label">{showListName}</span>
        )}
      </div>

      <div className="task-meta">
        {task.due !== null && (
          <span className={getDueChipClass(task.due, isCompleted)}>
            {formatDueDate(task.due)}
          </span>
        )}
      </div>

      <div className={`hover-reveal${hovered ? ' hover-reveal-visible' : ''}`}>
        <button
          className="hover-action-btn"
          onClick={handleEdit}
          aria-label={`Edit "${task.title}"`}
          type="button"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path
              d="M10.5 1.5L12.5 3.5L4.5 11.5H2.5V9.5L10.5 1.5Z"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <button
          className="hover-action-btn hover-action-btn-danger"
          onClick={handleDelete}
          aria-label={`Delete "${task.title}"`}
          type="button"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path
              d="M2.5 4H11.5M5 4V2.5H9V4M5.5 6V10.5M8.5 6V10.5M3.5 4L4 11.5H10L10.5 4"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
