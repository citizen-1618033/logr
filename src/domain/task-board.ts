// Pure logic for the kanban board: grouping, ordering, filtering, the tracked
// time rollup and the move maths. Everything here is a function of its
// arguments — no mutation, no React, no I/O — so the board UI stays a thin
// layer over it and the rules can be tested without a browser.

import type { Session, Task, TaskPriority, TaskStatus } from "@/types/database";

/** The board's columns, in board order. */
export const TASK_STATUSES: TaskStatus[] = ["backlog", "todo", "in_progress", "review", "done"];

/**
 * Which tasks the board shows. A task's project is optional, so "no project"
 * is its own bucket rather than the absence of a filter — the two are
 * different things and the board must be able to show either.
 */
export type ProjectFilter =
  | { kind: "all" }
  | { kind: "no_project" }
  | { kind: "project"; projectId: string };

/** How a column is ordered. */
export type TaskSort = "position" | "priority" | "due_date";

export interface BoardFilters {
  project: ProjectFilter;
  search: string;
  /** Defaults to "position". */
  sort?: TaskSort;
}

// ── Filtering and grouping ──

function matchesProject(task: Task, filter: ProjectFilter): boolean {
  switch (filter.kind) {
    case "all":
      return true;
    case "no_project":
      return task.project_id === null;
    case "project":
      return task.project_id === filter.projectId;
  }
}

function matchesSearch(task: Task, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (query === "") return true;
  return (
    task.name.toLowerCase().includes(query) ||
    (task.description ?? "").toLowerCase().includes(query)
  );
}

function columnTasks(tasks: Task[], status: TaskStatus): Task[] {
  return tasks.filter((t) => t.status === status);
}

/** The column's tasks in board order. The caller's list is not ordered — the
 *  server hands it over newest-first — so a move must sort before it slices. */
function orderedColumn(tasks: Task[], status: TaskStatus): Task[] {
  return sortTasks(columnTasks(tasks, status), "position");
}

/**
 * The tasks the board shows, split into one bucket per column. Each column is
 * ordered by the requested sort; "position" falls back to age so a column
 * never depends on a tie-break.
 */
export function groupTasksByStatus(
  tasks: Task[],
  filters: BoardFilters,
): Record<TaskStatus, Task[]> {
  const visible = tasks.filter(
    (t) =>
      TASK_STATUSES.includes(t.status) &&
      matchesProject(t, filters.project) &&
      matchesSearch(t, filters.search),
  );

  const grouped = {} as Record<TaskStatus, Task[]>;
  for (const status of TASK_STATUSES) grouped[status] = [];

  for (const task of visible) grouped[task.status].push(task);

  const sort = filters.sort ?? "position";
  for (const status of TASK_STATUSES) grouped[status] = sortTasks(grouped[status], sort);
  return grouped;
}

// ── Sorting ──

/** Most important first. A task without a priority counts as normal. */
const PRIORITY_ORDER: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

function priorityRank(task: Task): number {
  return PRIORITY_ORDER[task.priority ?? "normal"];
}

/** A task without a position sits at the end of its column. */
function positionRank(task: Task): number {
  return task.position ?? Number.MAX_SAFE_INTEGER;
}

function dueRank(task: Task): number {
  if (!task.due_date) return Number.MAX_SAFE_INTEGER;
  const due = Date.parse(task.due_date);
  return Number.isNaN(due) ? Number.MAX_SAFE_INTEGER : due;
}

/** Age, then id — a stable tie-break so the order survives a reload. */
function ageRank(task: Task): number {
  const created = Date.parse(task.created_at);
  return Number.isNaN(created) ? 0 : created;
}

function byAgeThenId(a: Task, b: Task): number {
  const age = ageRank(a) - ageRank(b);
  return age !== 0 ? age : a.id.localeCompare(b.id);
}

/** Order a set of tasks. Returns a new array; the input is left alone. */
export function sortTasks(tasks: Task[], sort: TaskSort): Task[] {
  const copy = [...tasks];
  switch (sort) {
    case "priority":
      return copy.sort((a, b) => priorityRank(a) - priorityRank(b) || byAgeThenId(a, b));
    case "due_date":
      return copy.sort((a, b) => dueRank(a) - dueRank(b) || byAgeThenId(a, b));
    case "position":
    default:
      return copy.sort(
        (a, b) => positionRank(a) - positionRank(b) || byAgeThenId(a, b),
      );
  }
}

// ── Tracked time ──

/**
 * Seconds tracked against each task. Sessions with no task are left out —
 * they belong to the "No task" bucket of the report, not to the board.
 */
export function trackedSecondsByTask(
  sessions: Pick<Session, "task_id" | "duration_seconds">[],
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const session of sessions) {
    if (!session.task_id) continue;
    totals.set(session.task_id, (totals.get(session.task_id) ?? 0) + session.duration_seconds);
  }
  return totals;
}

/** The estimate in seconds, for comparison against tracked time. */
export function estimateSeconds(task: Task): number | null {
  return task.estimate_minutes === null ? null : task.estimate_minutes * 60;
}

/** True when the due date is on an earlier day than `now`. */
export function isOverdue(task: Task, now: Date = new Date()): boolean {
  if (!task.due_date) return false;
  const due = Date.parse(task.due_date);
  if (Number.isNaN(due)) return false;
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return due < todayStart;
}

// ── Moving tasks ──

/** A task whose column and/or position changed, ready to be persisted. */
export interface TaskMoveUpdate {
  id: string;
  status: TaskStatus;
  position: number;
  /** True when the task changed column — the board starts or stops the timer
   *  on that signal. */
  statusChanged: boolean;
  positionChanged: boolean;
}

export interface TaskMoveResult {
  /** Every task after the move. */
  tasks: Task[];
  /** The tasks whose status and/or position changed. */
  updates: TaskMoveUpdate[];
}

/**
 * Move a task to `toIndex` in `toStatus` and renumber the affected columns
 * from zero so the order never depends on a tie-break. `toIndex` counts
 * positions in the target column *after* the task has been taken out of the
 * column it came from.
 */
export function moveTask(
  tasks: Task[],
  taskId: string,
  toStatus: TaskStatus,
  toIndex: number,
): TaskMoveResult {
  const moving = tasks.find((t) => t.id === taskId);
  if (!moving) return { tasks, updates: [] };

  const sameColumn = moving.status === toStatus;
  const sourceColumn = orderedColumn(tasks, moving.status).filter((t) => t.id !== taskId);
  const targetColumn = sameColumn
    ? sourceColumn
    : orderedColumn(tasks, toStatus).filter((t) => t.id !== taskId);

  const insertAt = Math.max(0, Math.min(toIndex, targetColumn.length));
  const orderedTarget = [...targetColumn];
  orderedTarget.splice(insertAt, 0, moving);

  const positions = new Map<string, number>();
  orderedTarget.forEach((t, i) => positions.set(t.id, i));
  if (!sameColumn) sourceColumn.forEach((t, i) => positions.set(t.id, i));

  const next = tasks.map((task) => {
    const position = positions.get(task.id);
    if (position === undefined) return task;
    const status = task.id === taskId ? toStatus : task.status;
    if (task.status === status && (task.position ?? -1) === position) return task;
    return { ...task, status, position };
  });

  const before = new Map(tasks.map((t) => [t.id, t]));
  const updates: TaskMoveUpdate[] = [];
  for (const task of next) {
    const original = before.get(task.id);
    if (!original) continue;
    const statusChanged = original.status !== task.status;
    const positionChanged = (original.position ?? -1) !== task.position;
    if (!statusChanged && !positionChanged) continue;
    updates.push({
      id: task.id,
      status: task.status,
      position: task.position ?? 0,
      statusChanged,
      positionChanged,
    });
  }

  return { tasks: next, updates };
}

/** The position a newly created task takes at the end of its column. */
export function nextPosition(tasks: Task[], status: TaskStatus): number {
  const positions = columnTasks(tasks, status).map((t) => t.position ?? -1);
  return positions.length ? Math.max(...positions) + 1 : 0;
}

// ── Drag & drop ──

/**
 * A column's droppable id. Namespaced so it can never collide with a task
 * id — the board tells the two apart by the prefix.
 */
const COLUMN_PREFIX = "column:";

/** The droppable id of a column. */
export function columnDroppableId(status: TaskStatus): string {
  return `${COLUMN_PREFIX}${status}`;
}

/** True for a column's droppable id. */
export function isColumnDroppableId(id: string): boolean {
  return id.startsWith(COLUMN_PREFIX);
}

/** The column a droppable id stands for, or null when it is a task. */
export function statusOfDroppableId(id: string): TaskStatus | null {
  if (!isColumnDroppableId(id)) return null;
  const status = id.slice(COLUMN_PREFIX.length);
  return (TASK_STATUSES as string[]).includes(status) ? (status as TaskStatus) : null;
}

/**
 * Where a card lands when it is dropped. It takes the place of the card it
 * was dropped over, or it goes to the end of the column it was dropped on.
 *
 * `columns` is the board's visible columns. The returned index is where the
 * card ends up in that column — the index of the card it was dropped over,
 * which is the index the card takes over.
 */
export function dropPlacement(
  columns: Record<TaskStatus, Task[]>,
  taskId: string,
  overId: string,
): { status: TaskStatus; visibleIndex: number } | null {
  const columnStatus = statusOfDroppableId(overId);
  if (columnStatus) {
    const visible = columns[columnStatus];
    const inColumn = visible.some((task) => task.id === taskId);
    // Dropped on the column itself: the card goes to the end of it.
    return {
      status: columnStatus,
      visibleIndex: Math.max(0, visible.length - (inColumn ? 1 : 0)),
    };
  }

  const status = TASK_STATUSES.find((s) => columns[s].some((task) => task.id === overId));
  if (!status) return null;
  // Dropped on a card: the card takes that card's place.
  return { status, visibleIndex: columns[status].findIndex((task) => task.id === overId) };
}

/**
 * The index a task lands at in the stored column, given where it was
 * dropped in the visible one. A filter hides tasks, so the two are
 * different numbers: the visible index counts the tasks the board shows,
 * the stored index counts every task in the column.
 *
 * `visibleIndex` is the index the task ends up at among the visible tasks
 * of the target column — the index it is dropped at on screen.
 */
export function resolveStoredIndex(
  tasks: Task[],
  taskId: string,
  toStatus: TaskStatus,
  visibleIndex: number,
  filter: ProjectFilter,
  search: string,
): number {
  const column = sortTasks(columnTasks(tasks, toStatus), "position");
  const without = column.filter((task) => task.id !== taskId);
  const visible = without.filter(
    (task) => matchesProject(task, filter) && matchesSearch(task, search),
  );
  if (visibleIndex < 0) return 0;
  if (visibleIndex >= visible.length) return without.length;
  return without.indexOf(visible[visibleIndex]);
}
