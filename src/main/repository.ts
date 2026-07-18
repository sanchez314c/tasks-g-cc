/**
 * src/main/repository.ts
 *
 * All SQLite query logic. 40+ exported functions. Stable local UUID
 * primary keys via crypto.randomUUID(). Atomic mutation+enqueue
 * (cache write + PendingOp insert in one transaction). Dedup rules
 * for op merging/cancellation. No ORM, no query builder.
 */

import type Database from 'better-sqlite3';
import type {
  Conflict,
  GoogleTask,
  GoogleTaskList,
  PendingOp,
  SyncCursor,
  Task,
  TaskList,
} from '../shared/ipc-types.js';

// ─── Task Lists ─────────────────────────────────────────────────────────────

export function getAllTaskLists(_db: Database.Database): TaskList[] {
  throw new Error('NotImplemented: repository.getAllTaskLists -- Skill 11');
}

export function getTaskListById(_db: Database.Database, _id: string): TaskList | undefined {
  throw new Error('NotImplemented: repository.getTaskListById -- Skill 11');
}

export function getTaskListByGoogleId(_db: Database.Database, _googleId: string): TaskList | undefined {
  throw new Error('NotImplemented: repository.getTaskListByGoogleId -- Skill 11');
}

export function createTaskList(
  _db: Database.Database,
  _input: { title: string },
): { taskList: TaskList; op: PendingOp } {
  throw new Error('NotImplemented: repository.createTaskList -- Skill 11');
}

export function updateTaskList(
  _db: Database.Database,
  _id: string,
  _input: { title: string },
): { taskList: TaskList; op: PendingOp } {
  throw new Error('NotImplemented: repository.updateTaskList -- Skill 11');
}

export function deleteTaskList(
  _db: Database.Database,
  _id: string,
): { op: PendingOp } {
  throw new Error('NotImplemented: repository.deleteTaskList -- Skill 11');
}

export function hardDeleteTaskList(_db: Database.Database, _id: string): void {
  throw new Error('NotImplemented: repository.hardDeleteTaskList -- Skill 11');
}

// ─── Tasks ──────────────────────────────────────────────────────────────────

export function getTasksByList(
  _db: Database.Database,
  _listId: string,
  _opts?: { includeCompleted?: boolean; includeHidden?: boolean },
): Task[] {
  throw new Error('NotImplemented: repository.getTasksByList -- Skill 11');
}

export function getTasksDueToday(_db: Database.Database): Task[] {
  throw new Error('NotImplemented: repository.getTasksDueToday -- Skill 11');
}

export function getTasksUpcoming(
  _db: Database.Database,
  _opts?: { days?: number },
): Task[] {
  throw new Error('NotImplemented: repository.getTasksUpcoming -- Skill 11');
}

export function getTaskById(_db: Database.Database, _id: string): Task | undefined {
  throw new Error('NotImplemented: repository.getTaskById -- Skill 11');
}

export function getTaskByGoogleId(_db: Database.Database, _googleId: string): Task | undefined {
  throw new Error('NotImplemented: repository.getTaskByGoogleId -- Skill 11');
}

export function createTask(
  _db: Database.Database,
  _input: {
    listId: string;
    title: string;
    notes?: string;
    due?: string;
    parent?: string;
  },
): { task: Task; op: PendingOp } {
  throw new Error('NotImplemented: repository.createTask -- Skill 11');
}

export function updateTask(
  _db: Database.Database,
  _id: string,
  _input: Partial<{ title: string; notes: string; due: string | null }>,
): { task: Task; op: PendingOp } {
  throw new Error('NotImplemented: repository.updateTask -- Skill 11');
}

export function completeTask(
  _db: Database.Database,
  _id: string,
): { task: Task; op: PendingOp } {
  throw new Error('NotImplemented: repository.completeTask -- Skill 11');
}

export function uncompleteTask(
  _db: Database.Database,
  _id: string,
): { task: Task; op: PendingOp } {
  throw new Error('NotImplemented: repository.uncompleteTask -- Skill 11');
}

export function deleteTask(
  _db: Database.Database,
  _id: string,
): { op: PendingOp } {
  throw new Error('NotImplemented: repository.deleteTask -- Skill 11');
}

export function undoDeleteTask(
  _db: Database.Database,
  _taskId: string,
  _opId: string,
): { task: Task } | null {
  throw new Error('NotImplemented: repository.undoDeleteTask -- Skill 11');
}

export function hardDeleteTask(_db: Database.Database, _id: string): void {
  throw new Error('NotImplemented: repository.hardDeleteTask -- Skill 11');
}

export function moveTask(
  _db: Database.Database,
  _id: string,
  _input: { parent?: string | null; previous?: string | null },
): { task: Task; op: PendingOp } {
  throw new Error('NotImplemented: repository.moveTask -- Skill 11');
}

export function clearCompleted(
  _db: Database.Database,
  _listId: string,
): { op: PendingOp } {
  throw new Error('NotImplemented: repository.clearCompleted -- Skill 11');
}

// ─── Search ─────────────────────────────────────────────────────────────────

export function searchTasks(
  _db: Database.Database,
  _query: string,
  _listId?: string,
): Task[] {
  throw new Error('NotImplemented: repository.searchTasks -- Skill 11');
}

// ─── Sync Helpers ───────────────────────────────────────────────────────────

export function upsertTaskListFromServer(
  _db: Database.Database,
  _serverList: GoogleTaskList,
): void {
  throw new Error('NotImplemented: repository.upsertTaskListFromServer -- Skill 11');
}

export function upsertTaskFromServer(
  _db: Database.Database,
  _listId: string,
  _serverTask: GoogleTask,
): void {
  throw new Error('NotImplemented: repository.upsertTaskFromServer -- Skill 11');
}

export function removeStaleEntities(
  _db: Database.Database,
  _listId: string,
  _serverGoogleIds: Set<string>,
): void {
  throw new Error('NotImplemented: repository.removeStaleEntities -- Skill 11');
}

export function mapGoogleId(
  _db: Database.Database,
  _entityType: 'task' | 'tasklist',
  _localId: string,
  _googleId: string,
): void {
  throw new Error('NotImplemented: repository.mapGoogleId -- Skill 11');
}

// ─── Pending Ops ────────────────────────────────────────────────────────────

export function getNextPendingOp(
  _db: Database.Database,
  _excluding?: Set<string>,
): PendingOp | undefined {
  throw new Error('NotImplemented: repository.getNextPendingOp -- Skill 11');
}

export function markOpInFlight(_db: Database.Database, _opId: string, _sentRev: number): void {
  throw new Error('NotImplemented: repository.markOpInFlight -- Skill 11');
}

export function markOpDone(_db: Database.Database, _opId: string): void {
  throw new Error('NotImplemented: repository.markOpDone -- Skill 11');
}

export function markOpFailed(
  _db: Database.Database,
  _opId: string,
  _error: string,
  _nextAttemptAt: string,
): void {
  throw new Error('NotImplemented: repository.markOpFailed -- Skill 11');
}

export function markOpQuarantined(_db: Database.Database, _opId: string, _error: string): void {
  throw new Error('NotImplemented: repository.markOpQuarantined -- Skill 11');
}

export function markOpUncertain(_db: Database.Database, _opId: string): void {
  throw new Error('NotImplemented: repository.markOpUncertain -- Skill 11');
}

export function resetStrandedOps(_db: Database.Database): void {
  throw new Error('NotImplemented: repository.resetStrandedOps -- Skill 11');
}

export function getUncertainCreates(_db: Database.Database): PendingOp[] {
  throw new Error('NotImplemented: repository.getUncertainCreates -- Skill 11');
}

export function getPendingOpsForEntity(_db: Database.Database, _entityId: string): PendingOp[] {
  throw new Error('NotImplemented: repository.getPendingOpsForEntity -- Skill 11');
}

export function getPendingOpCount(_db: Database.Database): number {
  throw new Error('NotImplemented: repository.getPendingOpCount -- Skill 11');
}

export function getAllPendingOps(_db: Database.Database): PendingOp[] {
  throw new Error('NotImplemented: repository.getAllPendingOps -- Skill 11');
}

export function retryOp(_db: Database.Database, _opId: string): void {
  throw new Error('NotImplemented: repository.retryOp -- Skill 11');
}

export function discardOp(_db: Database.Database, _opId: string): void {
  throw new Error('NotImplemented: repository.discardOp -- Skill 11');
}

// ─── Pseudocode Support Functions (DR-13) ───────────────────────────────────

export function markOpPending(_db: Database.Database, _opId: string): void {
  throw new Error('NotImplemented: repository.markOpPending -- Skill 11');
}

export function resetOpToPending(_db: Database.Database, _opId: string): void {
  throw new Error('NotImplemented: repository.resetOpToPending -- Skill 11');
}

export function overwriteLocalWithServer(
  _db: Database.Database,
  _taskId: string,
  _serverTask: GoogleTask,
): void {
  throw new Error('NotImplemented: repository.overwriteLocalWithServer -- Skill 11');
}

export function applyFullServerResponse(
  _db: Database.Database,
  _op: PendingOp,
  _response: GoogleTask | GoogleTaskList,
): void {
  throw new Error('NotImplemented: repository.applyFullServerResponse -- Skill 11');
}

export function applyPartialServerResponse(
  _db: Database.Database,
  _op: PendingOp,
  _response: GoogleTask | GoogleTaskList,
): void {
  throw new Error('NotImplemented: repository.applyPartialServerResponse -- Skill 11');
}

export function hasPendingOps(_db: Database.Database, _entityId: string): boolean {
  throw new Error('NotImplemented: repository.hasPendingOps -- Skill 11');
}

export function applyServerFields(
  _db: Database.Database,
  _taskId: string,
  _serverTask: GoogleTask,
): void {
  throw new Error('NotImplemented: repository.applyServerFields -- Skill 11');
}

// ─── Sync Cursors ───────────────────────────────────────────────────────────

export function getSyncCursor(_db: Database.Database, _listId: string): SyncCursor | undefined {
  throw new Error('NotImplemented: repository.getSyncCursor -- Skill 11');
}

export function upsertSyncCursor(
  _db: Database.Database,
  _listId: string,
  _updatedMin: string,
  _fullSync: boolean,
): void {
  throw new Error('NotImplemented: repository.upsertSyncCursor -- Skill 11');
}

export function clearAllSyncCursors(_db: Database.Database): void {
  throw new Error('NotImplemented: repository.clearAllSyncCursors -- Skill 11');
}

export function markFullSync(_db: Database.Database, _listId: string): void {
  throw new Error('NotImplemented: repository.markFullSync -- Skill 11');
}

// ─── Conflicts ──────────────────────────────────────────────────────────────

export function recordConflict(
  _db: Database.Database,
  _taskId: string,
  _listId: string,
  _localVersion: object,
  _serverVersion: object,
): Conflict {
  throw new Error('NotImplemented: repository.recordConflict -- Skill 11');
}

export function getUnresolvedConflicts(_db: Database.Database): Conflict[] {
  throw new Error('NotImplemented: repository.getUnresolvedConflicts -- Skill 11');
}

export function resolveConflict(
  _db: Database.Database,
  _conflictId: string,
  _action: 'accept_server' | 'reapply_local',
): void {
  throw new Error('NotImplemented: repository.resolveConflict -- Skill 11');
}

export function expireOldConflicts(_db: Database.Database, _daysOld?: number): void {
  throw new Error('NotImplemented: repository.expireOldConflicts -- Skill 11');
}

// ─── Settings ───────────────────────────────────────────────────────────────

export function getSetting(_db: Database.Database, _key: string): string | undefined {
  throw new Error('NotImplemented: repository.getSetting -- Skill 11');
}

export function setSetting(_db: Database.Database, _key: string, _value: string): void {
  throw new Error('NotImplemented: repository.setSetting -- Skill 11');
}

export function getAllSettings(_db: Database.Database): Record<string, string> {
  throw new Error('NotImplemented: repository.getAllSettings -- Skill 11');
}

// ─── Utility ────────────────────────────────────────────────────────────────

export function getLocalDateString(): string {
  throw new Error('NotImplemented: repository.getLocalDateString -- Skill 11');
}

export function stringBetween(_a: string, _b: string): string {
  throw new Error('NotImplemented: repository.stringBetween -- Skill 11');
}
