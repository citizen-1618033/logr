"use server";

import { getAuthedPb } from "@/lib/pocketbase-server";
import { filterValue } from "@/lib/pocketbase";
import { toTaskRow, fromTask } from "@/lib/pocketbase-mappers";
import type { Task, TaskInsert, TaskUpdate } from "@/types/database";

export async function list(): Promise<Task[]> {
  const { pb, userId } = await getAuthedPb();
  const records = await pb.collection("tasks").getFullList({
    filter: `user = "${filterValue(userId)}"`,
    sort: "-created",
  });
  return records.map(toTaskRow);
}

export async function create(data: TaskInsert): Promise<Task> {
  const { pb, userId } = await getAuthedPb();
  const record = await pb.collection("tasks").create({ ...fromTask(data), user: userId });
  return toTaskRow(record);
}

export async function update(id: string, data: TaskUpdate): Promise<Task> {
  const { pb } = await getAuthedPb();
  const record = await pb.collection("tasks").update(id, fromTask(data));
  return toTaskRow(record);
}

/** Delete a task without losing the time tracked against it. The sessions
 *  keep their duration and their original label; only the link goes, so the
 *  report shows that time under "No task" rather than dropping it. */
async function remove(id: string): Promise<void> {
  const { pb, userId } = await getAuthedPb();
  const sessions = await pb.collection("sessions").getFullList({
    filter: `user = "${filterValue(userId)}" && task = "${filterValue(id)}"`,
  });
  for (const session of sessions) {
    await pb.collection("sessions").update(session.id, { task: "" });
  }
  await pb.collection("tasks").delete(id);
}

export { remove as delete };
