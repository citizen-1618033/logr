// Pure logic for the task picker: which tasks it offers, in which order,
// and when a "create this task" row belongs in the list. Everything here is a
// function of its arguments — no React, no I/O — so the picker component is a
// thin layer over rules that can be tested without a browser.

import { TASK_STATUSES } from "@/domain/task-board";
import type { Task } from "@/types/database";

export interface TaskPickerFilters {
  /** What the user typed. */
  query: string;
  /**
   * The project the choice is made for. When it is set, the list holds that
   * project's tasks plus the "no project" bucket — a task without a project
   * is still a task the user works on, so it is never hidden away.
   */
  projectId?: string | null;
}

export interface TaskPickerOptions {
  /** The tasks the picker offers, in the order it shows them. */
  tasks: Task[];
  /**
   * The name to create, when the list should offer to create a task. It is
   * null unless creation was asked for and no task carries that exact title.
   */
  createName: string | null;
}

/** True when the task matches what the user typed. */
export function matchesTaskQuery(task: Task, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return (
    task.name.toLowerCase().includes(q) ||
    (task.description ?? "").toLowerCase().includes(q)
  );
}

/**
 * True when the task belongs to the project the choice is made for. A task
 * with no project is offered as well: it is the "no project" bucket every
 * project keeps.
 */
export function matchesTaskProject(task: Task, projectId?: string | null): boolean {
  if (!projectId) return true;
  return task.project_id === projectId || task.project_id === null;
}

/**
 * The order the picker lists tasks in: the board's column order first, so
 * the work in flight sits at the top, then the title.
 */
export function sortPickerTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const column = TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status);
    if (column !== 0) return column;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

/** The tasks the picker offers for the current filters. */
export function filterTasksForPicker(tasks: Task[], filters: TaskPickerFilters): Task[] {
  return sortPickerTasks(
    tasks.filter(
      (task) =>
        matchesTaskProject(task, filters.projectId) &&
        matchesTaskQuery(task, filters.query),
    ),
  );
}

/** True when a task carries exactly this title. */
export function hasTaskNamed(tasks: Task[], name: string): boolean {
  const wanted = name.trim().toLowerCase();
  if (wanted === "") return false;
  return tasks.some((task) => task.name.trim().toLowerCase() === wanted);
}

/**
 * The list the picker shows: the matching tasks, plus — when the user asked
 * for a task that does not exist yet — the explicit "create it" row.
 *
 * Creation is never a side effect of typing (D9): it is offered as a row the
 * user has to choose, and only while no task carries that exact title.
 */
export function taskPickerOptions(
  tasks: Task[],
  filters: TaskPickerFilters,
  allowCreate: boolean,
): TaskPickerOptions {
  const visible = filterTasksForPicker(tasks, filters);
  const name = filters.query.trim();
  const createName =
    allowCreate && name !== "" && !hasTaskNamed(visible, name) ? name : null;
  return { tasks: visible, createName };
}
