/// <reference path="../pb_data/types.d.ts" />
// Opt-in backfill: the sessions that were logged before tasks existed are
// grouped by their project and their label, and every group becomes a task
// the sessions point at.
//
// The migration is optional and isolated — delete this file from the folder
// before deploying and nothing happens at all (D21). It never touches a
// session that already has a task, it skips the sessions without a label,
// and running it twice changes nothing: a group whose user, project and name
// already have a task reuses that task instead of making a second one.
migrate(
  (app) => {
    const tasks = app.findCollectionByNameOrId("tasks");

    // The tasks that exist already, by user + project + name.
    const existing = new Map();
    for (const task of app.findAllRecords("tasks")) {
      existing.set(
        taskKey(task.getString("user"), task.getString("project"), task.getString("name")),
        task.id,
      );
    }

    // The sessions that still need a task, grouped by the same key. A
    // session without a project belongs to the "No project" bucket, which is
    // a bucket of its own on the board (D3).
    const groups = new Map();
    for (const session of app.findAllRecords("sessions")) {
      if (session.getString("task") !== "") continue;
      const name = session.getString("name").trim();
      if (name === "") continue;
      const key = taskKey(session.getString("user"), session.getString("project"), name);
      let group = groups.get(key);
      if (!group) {
        group = [];
        groups.set(key, group);
      }
      group.push(session);
    }

    for (const [key, group] of groups) {
      let taskId = existing.get(key);
      if (!taskId) {
        const first = group[0];
        const task = new Record(tasks);
        task.load({
          user: first.getString("user"),
          project: first.getString("project"),
          name: first.getString("name").trim(),
          // The backfilled task waits in "To do": a legacy label says nothing
          // about whether the work behind it is finished.
          status: "todo",
        });
        app.save(task);
        taskId = task.id;
        existing.set(key, taskId);
      }
      for (const session of group) {
        session.set("task", taskId);
        app.save(session);
      }
    }
  },
  // No down step: the sessions cannot be un-linked safely — a session may
  // have been edited since the backfill — so this only ever goes one way.
  // Same pattern as 1758000014_make_legacy_id_optional.js.
  () => {},
);

/** The key a task is found by: its user, its project and its name. */
function taskKey(userId, projectId, name) {
  return `${userId}\u0000${projectId}\u0000${name.trim()}`;
}
