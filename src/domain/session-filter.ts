// Pure logic for narrowing the sessions list by task. A deep link points at
// a task id; links shared before tasks existed point at a name — both keep
// working (D22).

import type { Session, Task } from "@/types/database";

/**
 * Does the session belong to the `?task=` filter?
 *
 * `task` is the task the filter points at when the value is a known task id.
 * Then the filter is the link: only the sessions tracked against that task
 * belong to it. When the value is not a known task id it is a name from an
 * older link, and the filter falls back to the session's own label.
 */
export function matchesTaskFilter(
  session: Pick<Session, "name" | "task_id">,
  filter: string,
  task: Task | undefined,
): boolean {
  if (task) return session.task_id === task.id;
  return session.name === filter;
}
