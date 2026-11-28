/// <reference path="../pb_data/types.d.ts" />
// A task is a first-class entity: it lives on the board, carries its own status
// and priority, and time entries point at it through `sessions.task`.
//
// The project relation is optional on purpose — "No project" is a real bucket
// on the board and in the reports, not an error state.
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId("users");
    const projects = app.findCollectionByNameOrId("projects");

    const collection = new Collection({
      type: "base",
      name: "tasks",
      listRule: "user = @request.auth.id",
      viewRule: "user = @request.auth.id",
      createRule: '@request.auth.id != "" && user = @request.auth.id',
      updateRule: "user = @request.auth.id",
      deleteRule: "user = @request.auth.id",
      fields: [
        { type: "relation", name: "user", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
        { type: "relation", name: "project", required: false, collectionId: projects.id, cascadeDelete: false, maxSelect: 1 },
        { type: "text", name: "name", required: true },
        { type: "text", name: "description", required: false },
        { type: "select", name: "status", required: true, maxSelect: 1, values: ["backlog", "todo", "in_progress", "review", "done"] },
        { type: "select", name: "priority", required: false, maxSelect: 1, values: ["low", "normal", "high", "urgent"] },
        { type: "number", name: "estimate_minutes", required: false },
        { type: "date", name: "due_date", required: false },
        { type: "number", name: "position", required: false },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE INDEX idx_tasks_user ON tasks (user)",
        "CREATE INDEX idx_tasks_project ON tasks (project)",
        "CREATE INDEX idx_tasks_status ON tasks (status)",
      ],
    });

    app.save(collection);
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("tasks"));
  },
);
