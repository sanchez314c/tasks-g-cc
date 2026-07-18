import {
  type ReactNode,
  createContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import type { Task, TaskList } from '../../shared/ipc-types';

export interface TaskContextValue {
  taskLists: TaskList[];
  tasks: Task[];
  selectedListId: string | null;
  currentView: 'list' | 'today' | 'upcoming';
  selectList: (id: string) => void;
  setView: (view: 'list' | 'today' | 'upcoming') => void;
  createTask: (input: { listId: string; title: string; notes?: string; due?: string; parent?: string }) => Promise<Task>;
  updateTask: (input: { id: string; title?: string; notes?: string; due?: string | null }) => Promise<Task>;
  deleteTask: (id: string) => Promise<{ opId: string }>;
  completeTask: (id: string) => Promise<Task>;
  uncompleteTask: (id: string) => Promise<Task>;
  moveTask: (input: { id: string; parent?: string | null; previous?: string | null }) => Promise<Task>;
  createTaskList: (title: string) => Promise<TaskList>;
  updateTaskList: (id: string, title: string) => Promise<TaskList>;
  deleteTaskList: (id: string) => Promise<void>;
  clearCompleted: (listId: string) => Promise<void>;
  undoDelete: (taskId: string, opId: string) => void;
}

export const TaskContext = createContext<TaskContextValue | null>(null);

export function TaskProvider(props: { children: ReactNode }): ReactNode {
  const [taskLists, setTaskLists] = useState<TaskList[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState<'list' | 'today' | 'upcoming'>('list');

  // Ref to track current list/view for sync handler closure
  const selectedListRef = useRef(selectedListId);
  const currentViewRef = useRef(currentView);
  selectedListRef.current = selectedListId;
  currentViewRef.current = currentView;

  // ── Fetch task lists on mount ──────────────────────────────────────────
  useEffect(() => {
    void window.taskdeck.listTaskLists().then((lists) => {
      const active = lists.filter((l) => !l.deleted);
      setTaskLists(active);
      if (active.length > 0 && active[0] !== undefined) {
        setSelectedListId(active[0].id);
      }
    });
  }, []);

  // ── Fetch tasks when list/view changes ─────────────────────────────────
  const fetchTasks = useCallback(async (
    view: 'list' | 'today' | 'upcoming',
    listId: string | null,
  ): Promise<void> => {
    if (view === 'today') {
      const result = await window.taskdeck.tasksToday();
      setTasks(result.filter((t) => !t.deleted && !t.hidden));
    } else if (view === 'upcoming') {
      const result = await window.taskdeck.tasksUpcoming();
      setTasks(result.filter((t) => !t.deleted && !t.hidden));
    } else if (listId !== null) {
      const result = await window.taskdeck.listTasks({ listId });
      setTasks(result.filter((t) => !t.deleted && !t.hidden));
    } else {
      setTasks([]);
    }
  }, []);

  useEffect(() => {
    void fetchTasks(currentView, selectedListId);
  }, [currentView, selectedListId, fetchTasks]);

  // ── Subscribe to sync changes ──────────────────────────────────────────
  useEffect(() => {
    const unsub = window.taskdeck.onSyncChanged((data) => {
      // Re-fetch task lists
      void window.taskdeck.listTaskLists().then((lists) => {
        setTaskLists(lists.filter((l) => !l.deleted));
      });

      // Re-fetch tasks if current list was affected or in today/upcoming view
      const view = currentViewRef.current;
      const listId = selectedListRef.current;
      if (view !== 'list' || (listId !== null && data.listIds.includes(listId))) {
        void fetchTasks(view, listId);
      }
    });

    return unsub;
  }, [fetchTasks]);

  // ── View/list selection ────────────────────────────────────────────────

  const selectList = useCallback((id: string): void => {
    setSelectedListId(id);
    setCurrentView('list');
  }, []);

  const setView = useCallback((view: 'list' | 'today' | 'upcoming'): void => {
    setCurrentView(view);
  }, []);

  // ── Task mutations with optimistic updates ─────────────────────────────

  const createTask = useCallback(async (
    input: { listId: string; title: string; notes?: string; due?: string; parent?: string },
  ): Promise<Task> => {
    // Optimistic: add placeholder task
    const tempId = crypto.randomUUID();
    const tempTask: Task = {
      id: tempId,
      googleId: null,
      listId: input.listId,
      title: input.title,
      notes: input.notes ?? '',
      status: 'needsAction',
      due: input.due ?? null,
      completed: null,
      parent: input.parent ?? null,
      position: 'zzz', // sorts to end
      etag: null,
      updated: null,
      deleted: false,
      hidden: false,
    };
    setTasks((prev) => [tempTask, ...prev]);

    try {
      const result = await window.taskdeck.createTask(input);
      // Replace temp with server response
      setTasks((prev) => prev.map((t) => (t.id === tempId ? result : t)));
      return result;
    } catch (err) {
      // Rollback
      setTasks((prev) => prev.filter((t) => t.id !== tempId));
      throw err;
    }
  }, []);

  const updateTask = useCallback(async (
    input: { id: string; title?: string; notes?: string; due?: string | null },
  ): Promise<Task> => {
    let previous: Task | undefined;
    setTasks((prev) => prev.map((t) => {
      if (t.id === input.id) {
        previous = t;
        return {
          ...t,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.due !== undefined ? { due: input.due } : {}),
        };
      }
      return t;
    }));

    try {
      const result = await window.taskdeck.updateTask(input);
      setTasks((prev) => prev.map((t) => (t.id === input.id ? result : t)));
      return result;
    } catch {
      // Rollback
      if (previous !== undefined) {
        const snap = previous;
        setTasks((prev) => prev.map((t) => (t.id === input.id ? snap : t)));
      }
      throw new Error('Failed to update task');
    }
  }, []);

  const deleteTask = useCallback(async (id: string): Promise<{ opId: string }> => {
    let removed: Task | undefined;
    setTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx >= 0) {
        removed = prev[idx];
      }
      return prev.filter((t) => t.id !== id);
    });

    try {
      return await window.taskdeck.deleteTask({ id });
    } catch {
      // Rollback
      if (removed !== undefined) {
        const snap = removed;
        setTasks((prev) => [...prev, snap]);
      }
      throw new Error('Failed to delete task');
    }
  }, []);

  const completeTask = useCallback(async (id: string): Promise<Task> => {
    let previous: Task | undefined;
    setTasks((prev) => prev.map((t) => {
      if (t.id === id) {
        previous = t;
        return { ...t, status: 'completed' as const, completed: new Date().toISOString() };
      }
      return t;
    }));

    try {
      const result = await window.taskdeck.completeTask({ id });
      setTasks((prev) => prev.map((t) => (t.id === id ? result : t)));
      return result;
    } catch {
      if (previous !== undefined) {
        const snap = previous;
        setTasks((prev) => prev.map((t) => (t.id === id ? snap : t)));
      }
      throw new Error('Failed to complete task');
    }
  }, []);

  const uncompleteTask = useCallback(async (id: string): Promise<Task> => {
    let previous: Task | undefined;
    setTasks((prev) => prev.map((t) => {
      if (t.id === id) {
        previous = t;
        return { ...t, status: 'needsAction' as const, completed: null };
      }
      return t;
    }));

    try {
      const result = await window.taskdeck.uncompleteTask({ id });
      setTasks((prev) => prev.map((t) => (t.id === id ? result : t)));
      return result;
    } catch {
      if (previous !== undefined) {
        const snap = previous;
        setTasks((prev) => prev.map((t) => (t.id === id ? snap : t)));
      }
      throw new Error('Failed to uncomplete task');
    }
  }, []);

  const moveTask = useCallback(async (
    input: { id: string; parent?: string | null; previous?: string | null },
  ): Promise<Task> => {
    const result = await window.taskdeck.moveTask(input);
    setTasks((prev) => prev.map((t) => (t.id === input.id ? result : t)));
    return result;
  }, []);

  // ── Task list mutations ────────────────────────────────────────────────

  const createTaskList = useCallback(async (title: string): Promise<TaskList> => {
    const result = await window.taskdeck.createTaskList({ title });
    setTaskLists((prev) => [...prev, result]);
    return result;
  }, []);

  const updateTaskList = useCallback(async (id: string, title: string): Promise<TaskList> => {
    const result = await window.taskdeck.updateTaskList({ id, title });
    setTaskLists((prev) => prev.map((l) => (l.id === id ? result : l)));
    return result;
  }, []);

  const deleteTaskList = useCallback(async (id: string): Promise<void> => {
    await window.taskdeck.deleteTaskList({ id });
    setTaskLists((prev) => prev.filter((l) => l.id !== id));
    if (selectedListId === id) {
      setTaskLists((prev) => {
        if (prev.length > 0 && prev[0] !== undefined) {
          setSelectedListId(prev[0].id);
        } else {
          setSelectedListId(null);
        }
        return prev;
      });
    }
  }, [selectedListId]);

  const clearCompleted = useCallback(async (listId: string): Promise<void> => {
    await window.taskdeck.clearCompleted({ id: listId });
    setTasks((prev) => prev.filter((t) => t.listId !== listId || t.status !== 'completed'));
  }, []);

  const undoDelete = useCallback((taskId: string, opId: string): void => {
    void window.taskdeck.undoDelete({ taskId, opId }).then((restored) => {
      if (restored !== null) {
        setTasks((prev) => [...prev, restored]);
      }
    });
  }, []);

  // ── Memoized context value ─────────────────────────────────────────────

  const value = useMemo<TaskContextValue>(() => ({
    taskLists,
    tasks,
    selectedListId,
    currentView,
    selectList,
    setView,
    createTask,
    updateTask,
    deleteTask,
    completeTask,
    uncompleteTask,
    moveTask,
    createTaskList,
    updateTaskList,
    deleteTaskList,
    clearCompleted,
    undoDelete,
  }), [
    taskLists, tasks, selectedListId, currentView,
    selectList, setView, createTask, updateTask, deleteTask,
    completeTask, uncompleteTask, moveTask, createTaskList,
    updateTaskList, deleteTaskList, clearCompleted, undoDelete,
  ]);

  return (
    <TaskContext value={value}>
      {props.children}
    </TaskContext>
  );
}
