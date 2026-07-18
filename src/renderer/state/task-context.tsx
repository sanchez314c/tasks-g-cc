import { type ReactNode, createContext } from 'react';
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

export function TaskProvider(_props: { children: ReactNode }): ReactNode {
  throw new Error('NotImplemented: TaskProvider -- Skill 11');
}
