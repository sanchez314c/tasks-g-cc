/**
 * ListView — displays tasks for the currently selected list.
 * Orders by parent (nulls first) then position.
 * Subtasks with a parent render indented.
 * Quick-add input at top, keyboard navigation, empty/loading states.
 */
import { type ReactNode, useState, useCallback, useRef, useEffect } from 'react';
import { useTasks } from '../state/hooks';
import type { Task } from '../../shared/ipc-types';
import { UndoToast } from '../components/UndoToast';

function sortTasks(tasks: Task[]): Task[] {
  const topLevel = tasks
    .filter((t) => t.parent === null)
    .sort((a, b) => a.position.localeCompare(b.position));

  const childrenByParent = new Map<string, Task[]>();
  for (const t of tasks) {
    if (t.parent !== null) {
      const existing = childrenByParent.get(t.parent) ?? [];
      existing.push(t);
      childrenByParent.set(t.parent, existing);
    }
  }
  for (const children of childrenByParent.values()) {
    children.sort((a, b) => a.position.localeCompare(b.position));
  }

  const result: Task[] = [];
  for (const parent of topLevel) {
    result.push(parent);
    const children = childrenByParent.get(parent.id);
    if (children) {
      for (const child of children) {
        result.push(child);
      }
    }
  }
  return result;
}

function formatDueChip(due: string | null, status: string): { label: string; className: string } | null {
  if (due === null) return null;
  const dueDate = new Date(due + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffMs = dueDate.getTime() - today.getTime();
  const diffDays = Math.round(diffMs / 86400000);

  if (status === 'completed') {
    return { label: due, className: 'due-chip due-chip--completed' };
  }
  if (diffDays < 0) {
    return { label: `Overdue (${due})`, className: 'due-chip due-chip--overdue' };
  }
  if (diffDays === 0) {
    return { label: 'Today', className: 'due-chip due-chip--today' };
  }
  return { label: due, className: 'due-chip due-chip--future' };
}

export function ListView(): ReactNode {
  const {
    tasks,
    selectedListId,
    createTask,
    completeTask,
    uncompleteTask,
    deleteTask,
    undoDelete,
  } = useTasks();

  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [quickAddValue, setQuickAddValue] = useState('');
  const [undoInfo, setUndoInfo] = useState<{ taskTitle: string; taskId: string; opId: string } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const quickAddRef = useRef<HTMLInputElement>(null);

  // Filter visible tasks for the selected list
  const listTasks = tasks.filter(
    (t) => t.listId === selectedListId && !t.deleted && !t.hidden,
  );
  const sorted = sortTasks(listTasks);

  const handleQuickAdd = useCallback(
    async (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== 'Enter') return;
      const title = quickAddValue.trim();
      if (!title || selectedListId === null) return;
      setQuickAddValue('');
      await createTask({ listId: selectedListId, title });
    },
    [selectedListId, createTask, quickAddValue],
  );

  const handleToggle = useCallback(
    (task: Task) => {
      if (task.status === 'needsAction') {
        void completeTask(task.id);
      } else {
        void uncompleteTask(task.id);
      }
    },
    [completeTask, uncompleteTask],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (editingTaskId !== null) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT') return;

      switch (e.key) {
        case 'ArrowUp': {
          e.preventDefault();
          setSelectedIndex((prev) => Math.max(0, prev - 1));
          break;
        }
        case 'ArrowDown': {
          e.preventDefault();
          setSelectedIndex((prev) => Math.min(sorted.length - 1, prev + 1));
          break;
        }
        case ' ': {
          e.preventDefault();
          const task = sorted[selectedIndex];
          if (task) handleToggle(task);
          break;
        }
        case 'Delete': {
          e.preventDefault();
          const task = sorted[selectedIndex];
          if (task) {
            void deleteTask(task.id).then((result) => {
              setUndoInfo({ taskTitle: task.title, taskId: task.id, opId: result.opId });
            });
          }
          break;
        }
        case 'Enter': {
          e.preventDefault();
          const task = sorted[selectedIndex];
          if (task) setEditingTaskId(task.id);
          break;
        }
      }
    },
    [sorted, selectedIndex, editingTaskId, handleToggle, deleteTask],
  );

  // Expose quick-add focus for Ctrl+N
  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        quickAddRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => { window.removeEventListener('keydown', handleGlobalKey); };
  }, []);

  if (selectedListId === null) {
    return (
      <div className="list-view" data-testid="list-view">
        <div className="empty-state" data-testid="empty-state">
          <span className="empty-state-icon">&#9776;</span>
          <p className="empty-state-text">Select a list to get started</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="list-view"
      data-testid="list-view"
      ref={containerRef}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="list"
    >
      <div className="quick-add-bar" data-testid="quick-add-bar">
        <input
          ref={quickAddRef}
          className="quick-add-input"
          type="text"
          placeholder="Add a task..."
          value={quickAddValue}
          onChange={(e) => { setQuickAddValue(e.target.value); }}
          onKeyDown={(e) => { void handleQuickAdd(e); }}
          data-testid="quick-add-input"
        />
      </div>

      {sorted.length === 0 ? (
        <div className="empty-state" data-testid="empty-state">
          <span className="empty-state-icon">&#10003;</span>
          <p className="empty-state-text">No tasks yet</p>
          <p className="empty-state-hint">Press Ctrl+N to add one</p>
        </div>
      ) : (
        <div className="task-list-scroll" data-testid="task-list">
          {sorted.map((task, index) => {
            const isIndented = task.parent !== null;
            const isSelected = index === selectedIndex;
            const due = formatDueChip(task.due, task.status);

            return (
              <div
                key={task.id}
                className={`task-row${isSelected ? ' task-row--selected' : ''}${isIndented ? ' task-row--indent' : ''}${task.status === 'completed' ? ' task-row--completed' : ''}`}
                data-testid="task-row"
                data-task-id={task.id}
                data-indent={isIndented}
                onClick={() => { setSelectedIndex(index); }}
                role="listitem"
              >
                <button
                  className={`task-checkbox${task.status === 'completed' ? ' task-checkbox--checked' : ''}`}
                  onClick={(e) => { e.stopPropagation(); handleToggle(task); }}
                  aria-label={task.status === 'completed' ? 'Mark incomplete' : 'Mark complete'}
                  data-testid="task-checkbox"
                >
                  {task.status === 'completed' ? '✓' : ''}
                </button>
                <div className="task-body">
                  <span className="task-title" data-testid="task-title">{task.title}</span>
                  {task.notes && (
                    <span className="task-notes">{task.notes}</span>
                  )}
                </div>
                {due && (
                  <span className={due.className} data-testid="due-chip">{due.label}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
      {undoInfo !== null && (
        <UndoToast
          taskTitle={undoInfo.taskTitle}
          onUndo={() => {
            undoDelete(undoInfo.taskId, undoInfo.opId);
            setUndoInfo(null);
          }}
          onDismiss={() => { setUndoInfo(null); }}
        />
      )}
    </div>
  );
}
