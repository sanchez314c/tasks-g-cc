/**
 * UpcomingView — shows tasks with future due dates, grouped by date.
 * Filters to tasks with a due date > today, sorted ascending.
 * Date headers for each group.
 */
import { type ReactNode, useCallback, useMemo } from 'react';
import { useTasks } from '../state/hooks';
import type { Task } from '../../shared/ipc-types';

function formatDateHeader(dateStr: string): string {
  const date = new Date(dateStr + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  if (date.getTime() === tomorrow.getTime()) {
    return 'Tomorrow';
  }

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const dayOfWeek = dayNames[date.getDay()] ?? '';
  const month = monthNames[date.getMonth()] ?? '';
  const dayNum = date.getDate();

  // Within next 7 days: show day name
  const diffDays = Math.round((date.getTime() - today.getTime()) / 86400000);
  if (diffDays > 0 && diffDays <= 7) {
    return `${dayOfWeek}, ${month} ${String(dayNum)}`;
  }

  return `${month} ${String(dayNum)}, ${String(date.getFullYear())}`;
}

export function UpcomingView(): ReactNode {
  const { tasks, taskLists, completeTask, uncompleteTask } = useTasks();

  const today = new Date();
  const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  // Filter to upcoming tasks (due date > today, not deleted/hidden)
  const upcomingTasks = useMemo(() => {
    return tasks
      .filter(
        (t) => !t.deleted && !t.hidden && t.due !== null && t.due > todayStr,
      )
      .sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''));
  }, [tasks, todayStr]);

  // Group by due date
  const groupedByDate = useMemo(() => {
    const groups = new Map<string, Task[]>();
    for (const task of upcomingTasks) {
      if (task.due !== null) {
        const existing = groups.get(task.due) ?? [];
        existing.push(task);
        groups.set(task.due, existing);
      }
    }
    return groups;
  }, [upcomingTasks]);

  // Build list name lookup
  const listNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const list of taskLists) {
      names.set(list.id, list.title);
    }
    return names;
  }, [taskLists]);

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

  if (upcomingTasks.length === 0) {
    return (
      <div className="upcoming-view" data-testid="upcoming-view">
        <div className="empty-state" data-testid="empty-state">
          <span className="empty-state-icon">&#9889;</span>
          <p className="empty-state-text">All clear ahead</p>
          <p className="empty-state-hint">No upcoming tasks scheduled</p>
        </div>
      </div>
    );
  }

  return (
    <div className="upcoming-view" data-testid="upcoming-view">
      <div className="task-list-scroll">
        {Array.from(groupedByDate.entries()).map(([dateStr, groupTasks]) => (
          <div key={dateStr} className="task-group" data-testid="task-group">
            <div className="task-group-header" data-testid="date-header">
              {formatDateHeader(dateStr)}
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
                  <span className="task-list-label">{listNames.get(task.listId) ?? ''}</span>
                </div>
                <span className="due-chip due-chip--future" data-testid="due-chip">
                  {task.due}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
