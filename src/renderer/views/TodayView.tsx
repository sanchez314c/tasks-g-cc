/**
 * TodayView — shows tasks due today, grouped by list.
 * Uses tasks from context (all tasks), filters to those due today.
 * Groups by listId, shows list name per group.
 */
import { type ReactNode, useCallback } from 'react';
import { useTasks } from '../state/hooks';
import type { Task } from '../../shared/ipc-types';

export function TodayView(): ReactNode {
  const { tasks, taskLists, completeTask, uncompleteTask } = useTasks();

  const today = new Date();
  const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  // Filter to today's tasks that aren't deleted/hidden
  const todayTasks = tasks.filter(
    (t) => !t.deleted && !t.hidden && t.due !== null && t.due === todayStr,
  );

  // Group by listId
  const groupedByList = new Map<string, Task[]>();
  for (const task of todayTasks) {
    const existing = groupedByList.get(task.listId) ?? [];
    existing.push(task);
    groupedByList.set(task.listId, existing);
  }

  // Build list name lookup
  const listNames = new Map<string, string>();
  for (const list of taskLists) {
    listNames.set(list.id, list.title);
  }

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

  if (todayTasks.length === 0) {
    return (
      <div className="today-view" data-testid="today-view">
        <div className="empty-state" data-testid="empty-state">
          <span className="empty-state-icon">&#9788;</span>
          <p className="empty-state-text">Nothing due today</p>
          <p className="empty-state-hint">Enjoy the clear schedule</p>
        </div>
      </div>
    );
  }

  return (
    <div className="today-view" data-testid="today-view">
      <div className="task-list-scroll">
        {Array.from(groupedByList.entries()).map(([listId, groupTasks]) => (
          <div key={listId} className="task-group" data-testid="task-group">
            <div className="task-group-header" data-testid="task-group-header">
              {listNames.get(listId) ?? 'Unknown List'}
            </div>
            {groupTasks.map((task) => (
              <div
                key={task.id}
                className={`task-row${task.status === 'completed' ? ' task-row--completed' : ''}`}
                data-testid="task-row"
                data-task-id={task.id}
                role="listitem"
              >
                <button
                  className={`task-checkbox${task.status === 'completed' ? ' task-checkbox--checked' : ''}`}
                  onClick={() => { handleToggle(task); }}
                  aria-label={task.status === 'completed' ? 'Mark incomplete' : 'Mark complete'}
                  data-testid="task-checkbox"
                >
                  {task.status === 'completed' ? '✓' : ''}
                </button>
                <div className="task-body">
                  <span className="task-title">{task.title}</span>
                  {task.notes && <span className="task-notes">{task.notes}</span>}
                </div>
                <span className="due-chip due-chip--today" data-testid="due-chip">Today</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
