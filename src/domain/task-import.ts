// Pure logic for the CSV import: how a row's text becomes a task, and how a
// task is found again so a repeated import links it instead of creating a
// second one. Everything here is a function of its arguments — no React, no
// I/O — so the import dialog stays a thin layer over rules that can be tested
// without a browser.

import type { Task, TaskInsert } from "@/types/database";

/**
 * The title a CSV row's task gets.
 *
 * A Toggl "Detailed" export carries a `Task` column and a `Description`
 * column. The task column names the task outright; the description column is
 * the fallback, because a session's free text is the closest thing to a task
 * name a hand-written export has. A row with neither gets no task at all —
 * it keeps the bare label it has always had.
 */
export function rowTaskTitle(row: Record<string, string>): string | null {
  const task = (row["Task"] ?? "").trim();
  if (task !== "") return task;
  const description = (row["Description"] ?? "").trim();
  return description === "" ? null : description;
}

/**
 * The key a task is found by: its project and its title. Two tasks with the
 * same title in different projects are different tasks, and a task without a
 * project is its own bucket (D3) — so the project is part of the key.
 */
export function taskLookupKey(projectId: string | null, title: string): string {
  return `${projectId ?? ""}\u0000${title.trim().toLocaleLowerCase()}`;
}

/**
 * The task a title belongs to: the same project and the same title, matched
 * without regard to case. This is what keeps a second import from creating a
 * second task for the same work.
 */
export function findTaskByTitle(
  tasks: Task[],
  projectId: string | null,
  title: string,
): Task | undefined {
  const key = taskLookupKey(projectId, title);
  return tasks.find((task) => taskLookupKey(task.project_id, task.name) === key);
}

/**
 * The task an imported row creates when no task carries that title yet.
 *
 * It is an ordinary task waiting in "To do": an import brings in work that
 * happened, but it says nothing about whether that work is finished, and
 * the board's "New task" default is the honest guess (D10 applies to the
 * title bar's picker only).
 */
export function importedTask(
  title: string,
  projectId: string | null,
): Omit<TaskInsert, "user_id"> {
  return {
    project_id: projectId,
    name: title.trim(),
    description: null,
    status: "todo",
    priority: null,
    estimate_minutes: null,
    due_date: null,
    position: null,
  };
}

/**
 * The label an imported session carries.
 *
 * A session's name is a snapshot of its task's title (D16), so a row that
 * ends up on a task is named after it: the task's own title when one exists
 * already, the title that is about to be created otherwise. A row without a
 * task keeps the text it always had.
 */
export function importedSessionName(
  task: Pick<Task, "name"> | null,
  title: string | null,
  description: string,
  fallback: string,
): string {
  if (task) return task.name;
  if (title !== null) return title;
  return description !== "" ? description : fallback;
}
