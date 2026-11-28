/// <reference path="../pb_data/types.d.ts" />
// Time entries point at the task they were tracked against.
//
// `cascadeDelete` is false on purpose: deleting a task must never delete
// tracked time. The task server action unlinks the sessions first so the
// relation never dangles.
migrate(
  (app) => {
    const tasks = app.findCollectionByNameOrId("tasks");
    const collection = app.findCollectionByNameOrId("sessions");

    collection.fields.add(
      new Field({
        type: "relation",
        name: "task",
        required: false,
        collectionId: tasks.id,
        cascadeDelete: false,
        maxSelect: 1,
      }),
    );
    collection.indexes = [
      ...collection.indexes,
      "CREATE INDEX idx_sessions_task ON sessions (task)",
    ];

    app.save(collection);
  },
  (app) => {
    const collection = app.findCollectionByNameOrId("sessions");

    collection.fields.removeByName("task");
    collection.indexes = collection.indexes.filter(
      (index) => !index.includes("idx_sessions_task"),
    );

    app.save(collection);
  },
);
