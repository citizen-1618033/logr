import { describe, expect, it } from "vitest";
import type { Task, TaskStatus } from "@/types/database";
import {
  TASK_STATUSES,
  groupTasksByStatus,
  trackedSecondsByTask,
  moveTask,
  nextPosition,
  sortTasks,
  isOverdue,
  estimateSeconds,
  dropPlacement,
  resolveStoredIndex,
  columnDroppableId,
  isColumnDroppableId,
  statusOfDroppableId,
  type ProjectFilter,
} from "./task-board";

function task(over: Partial<Task> = {}): Task {
  return {
    id: "t1", user_id: "u1", project_id: "p1", name: "Task", description: null,
    status: "todo", priority: "normal", estimate_minutes: null, due_date: null,
    position: 0, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

const ALL: ProjectFilter = { kind: "all" };

describe("TASK_STATUSES", () => {
  it("lists the five board columns in board order", () => {
    expect(TASK_STATUSES).toEqual(["backlog", "todo", "in_progress", "review", "done"]);
  });
});

describe("groupTasksByStatus", () => {
  const tasks = [
    task({ id: "a", name: "Alpha", status: "todo", position: 1, created_at: "2026-01-01T00:00:00.000Z" }),
    task({ id: "b", name: "Beta", status: "todo", position: 0, created_at: "2026-01-02T00:00:00.000Z" }),
    task({ id: "c", name: "Gamma", status: "done", position: 0 }),
    task({ id: "d", name: "Delta", status: "backlog", position: 0 }),
    task({ id: "e", name: "Epsilon", status: "in_progress", position: 0 }),
    task({ id: "f", name: "Zeta", status: "review", position: 0 }),
  ];

  it("always returns a bucket for every column", () => {
    const grouped = groupTasksByStatus(tasks, { project: ALL, search: "" });
    expect(Object.keys(grouped).sort()).toEqual([...TASK_STATUSES].sort());
    for (const status of TASK_STATUSES) expect(Array.isArray(grouped[status])).toBe(true);
  });

  it("files each task in its own column", () => {
    const grouped = groupTasksByStatus(tasks, { project: ALL, search: "" });
    expect(grouped.todo.map((t) => t.id)).toEqual(["b", "a"]);
    expect(grouped.done.map((t) => t.id)).toEqual(["c"]);
    expect(grouped.backlog.map((t) => t.id)).toEqual(["d"]);
    expect(grouped.in_progress.map((t) => t.id)).toEqual(["e"]);
    expect(grouped.review.map((t) => t.id)).toEqual(["f"]);
  });

  it("orders a column by position, then by age", () => {
    const grouped = groupTasksByStatus(
      [
        task({ id: "new", position: 1, created_at: "2026-03-01T00:00:00.000Z" }),
        task({ id: "old", position: 0, created_at: "2026-01-01T00:00:00.000Z" }),
        task({ id: "same", position: 0, created_at: "2026-02-01T00:00:00.000Z" }),
      ],
      { project: ALL, search: "" },
    );
    expect(grouped.todo.map((t) => t.id)).toEqual(["old", "same", "new"]);
  });

  it("puts tasks without a position at the end of their column", () => {
    const grouped = groupTasksByStatus(
      [task({ id: "none", position: null }), task({ id: "first", position: 0 })],
      { project: ALL, search: "" },
    );
    expect(grouped.todo.map((t) => t.id)).toEqual(["first", "none"]);
  });

  it("does not mutate the tasks it was given", () => {
    const input = [task({ id: "a" }), task({ id: "b", position: 1 })];
    const snapshot = structuredClone(input);
    groupTasksByStatus(input, { project: ALL, search: "" });
    expect(input).toEqual(snapshot);
  });

  describe("project filter", () => {
    const mixed = [
      task({ id: "p1", project_id: "p1" }),
      task({ id: "p2", project_id: "p2" }),
      task({ id: "none", project_id: null }),
    ];

    it("shows every project by default", () => {
      const grouped = groupTasksByStatus(mixed, { project: ALL, search: "" });
      expect(grouped.todo.map((t) => t.id).sort()).toEqual(["none", "p1", "p2"]);
    });

    it("shows one project", () => {
      const grouped = groupTasksByStatus(mixed, { project: { kind: "project", projectId: "p2" }, search: "" });
      expect(grouped.todo.map((t) => t.id)).toEqual(["p2"]);
    });

    it("shows the explicit no-project bucket", () => {
      const grouped = groupTasksByStatus(mixed, { project: { kind: "no_project" }, search: "" });
      expect(grouped.todo.map((t) => t.id)).toEqual(["none"]);
    });
  });

  describe("search filter", () => {
    const mixed = [
      task({ id: "a", name: "Fix login", description: "Auth bug" }),
      task({ id: "b", name: "Ship release", description: "Cut the tag" }),
      task({ id: "c", name: "Write docs", description: null }),
    ];

    it("matches the name case-insensitively", () => {
      const grouped = groupTasksByStatus(mixed, { project: ALL, search: "FIX" });
      expect(grouped.todo.map((t) => t.id)).toEqual(["a"]);
    });

    it("matches the description too", () => {
      const grouped = groupTasksByStatus(mixed, { project: ALL, search: "cut the" });
      expect(grouped.todo.map((t) => t.id)).toEqual(["b"]);
    });

    it("treats a blank search as no filter", () => {
      const grouped = groupTasksByStatus(mixed, { project: ALL, search: "   " });
      expect(grouped.todo).toHaveLength(3);
    });

    it("combines with the project filter", () => {
      const scoped = [task({ id: "a", name: "Fix login" }), task({ id: "b", name: "Fix bug", project_id: null })];
      const grouped = groupTasksByStatus(scoped, { project: { kind: "no_project" }, search: "fix" });
      expect(grouped.todo.map((t) => t.id)).toEqual(["b"]);
    });
  });
});

describe("trackedSecondsByTask", () => {
  it("sums the duration of every session against a task", () => {
    const totals = trackedSecondsByTask([
      { task_id: "t1", duration_seconds: 600 },
      { task_id: "t1", duration_seconds: 300 },
      { task_id: "t2", duration_seconds: 120 },
    ]);
    expect(totals.get("t1")).toBe(900);
    expect(totals.get("t2")).toBe(120);
  });

  it("ignores sessions with no task", () => {
    const totals = trackedSecondsByTask([
      { task_id: null, duration_seconds: 600 },
      { task_id: "t1", duration_seconds: 60 },
    ]);
    expect(totals.size).toBe(1);
    expect(totals.get("t1")).toBe(60);
  });

  it("returns an empty map when nothing is tracked against a task", () => {
    expect(trackedSecondsByTask([]).size).toBe(0);
  });
});

describe("moveTask", () => {
  const column = (ids: string[]) => ids.map((id, i) => task({ id, position: i }));

  it("moves a task down inside its own column", () => {
    const tasks = column(["a", "b", "c"]);
    const result = moveTask(tasks, "a", "todo", 2);
    const todo = groupTasksByStatus(result.tasks, { project: ALL, search: "" }).todo;
    expect(todo.map((t) => t.id)).toEqual(["b", "c", "a"]);
  });

  it("moves a task inside a column the list does not keep in board order", () => {
    // The server hands the list over newest-first; a move must still use the
    // column's own order, not the order of the array.
    const tasks = [
      task({ id: "c", position: 2 }),
      task({ id: "a", position: 0 }),
      task({ id: "b", position: 1 }),
    ];
    const result = moveTask(tasks, "c", "todo", 0);
    const todo = groupTasksByStatus(result.tasks, { project: ALL, search: "" }).todo;
    expect(todo.map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("moves a task up inside its own column", () => {
    const tasks = column(["a", "b", "c"]);
    const result = moveTask(tasks, "c", "todo", 0);
    const todo = groupTasksByStatus(result.tasks, { project: ALL, search: "" }).todo;
    expect(todo.map((t) => t.id)).toEqual(["c", "a", "b"]);
  });

  it("moves a task into another column", () => {
    const tasks = [
      ...column(["a", "b"]),
      task({ id: "x", status: "done", position: 0 }),
    ];
    const result = moveTask(tasks, "b", "done", 0);
    const grouped = groupTasksByStatus(result.tasks, { project: ALL, search: "" });
    expect(grouped.todo.map((t) => t.id)).toEqual(["a"]);
    expect(grouped.done.map((t) => t.id)).toEqual(["b", "x"]);
  });

  it("moves a task to the end of the target column", () => {
    const tasks = [
      ...column(["a", "b"]),
      task({ id: "x", status: "done", position: 0 }),
    ];
    const result = moveTask(tasks, "a", "done", 99);
    const grouped = groupTasksByStatus(result.tasks, { project: ALL, search: "" });
    expect(grouped.done.map((t) => t.id)).toEqual(["x", "a"]);
  });

  it("renumbers the affected columns from zero", () => {
    const tasks = [...column(["a", "b", "c"]), task({ id: "x", status: "done", position: 0 })];
    const result = moveTask(tasks, "c", "done", 0);
    const positions = new Map(result.tasks.map((t) => [t.id, t.position]));
    expect(positions.get("a")).toBe(0);
    expect(positions.get("b")).toBe(1);
    expect(positions.get("x")).toBe(1);
    expect(positions.get("c")).toBe(0);
  });

  it("reports the moved task as both a status and a position change", () => {
    const tasks = column(["a", "b"]);
    const result = moveTask(tasks, "a", "done", 0);
    const update = result.updates.find((u) => u.id === "a");
    expect(update).toMatchObject({ id: "a", status: "done", position: 0, statusChanged: true });
  });

  it("reports the tasks that shifted as position-only changes", () => {
    const tasks = column(["a", "b", "c"]);
    const result = moveTask(tasks, "a", "todo", 2);
    const shifted = result.updates.find((u) => u.id === "b");
    expect(shifted).toMatchObject({ id: "b", status: "todo", statusChanged: false });
    expect(shifted?.positionChanged).toBe(true);
  });

  it("leaves untouched columns alone", () => {
    const tasks = [...column(["a", "b"]), task({ id: "x", status: "done", position: 7 })];
    const result = moveTask(tasks, "a", "todo", 1);
    expect(result.updates.map((u) => u.id)).not.toContain("x");
    expect(result.tasks.find((t) => t.id === "x")?.position).toBe(7);
  });

  it("does nothing for a task that does not exist", () => {
    const tasks = column(["a"]);
    const result = moveTask(tasks, "missing", "todo", 0);
    expect(result.updates).toEqual([]);
    expect(result.tasks).toEqual(tasks);
  });

  it("does not mutate the tasks it was given", () => {
    const tasks = column(["a", "b"]);
    const snapshot = structuredClone(tasks);
    moveTask(tasks, "a", "done", 0);
    expect(tasks).toEqual(snapshot);
  });
});

describe("nextPosition", () => {
  it("starts a column at zero", () => {
    expect(nextPosition([], "todo")).toBe(0);
  });

  it("is one past the last position in the column", () => {
    const tasks = [task({ id: "a", status: "todo", position: 0 }), task({ id: "b", status: "todo", position: 1 })];
    expect(nextPosition(tasks, "todo")).toBe(2);
  });

  it("ignores other columns", () => {
    const tasks = [task({ id: "a", status: "todo", position: 0 }), task({ id: "b", status: "done", position: 9 })];
    expect(nextPosition(tasks, "todo")).toBe(1);
  });

  it("treats a missing position as the front of the column", () => {
    const tasks = [task({ id: "a", status: "todo", position: null })];
    expect(nextPosition(tasks, "todo")).toBe(0);
  });
});

describe("sortTasks", () => {
  it("sorts by priority, most urgent first", () => {
    const sorted = sortTasks(
      [
        task({ id: "low", priority: "low" }),
        task({ id: "urgent", priority: "urgent" }),
        task({ id: "normal", priority: "normal" }),
        task({ id: "high", priority: "high" }),
      ],
      "priority",
    );
    expect(sorted.map((t) => t.id)).toEqual(["urgent", "high", "normal", "low"]);
  });

  it("treats a missing priority as normal", () => {
    const sorted = sortTasks(
      [task({ id: "none", priority: null }), task({ id: "high", priority: "high" }), task({ id: "low", priority: "low" })],
      "priority",
    );
    expect(sorted.map((t) => t.id)).toEqual(["high", "none", "low"]);
  });

  it("sorts by due date, soonest first, and puts undated tasks last", () => {
    const sorted = sortTasks(
      [
        task({ id: "none", due_date: null }),
        task({ id: "late", due_date: "2026-12-01T00:00:00.000Z" }),
        task({ id: "soon", due_date: "2026-11-20T00:00:00.000Z" }),
      ],
      "due_date",
    );
    expect(sorted.map((t) => t.id)).toEqual(["soon", "late", "none"]);
  });

  it("sorts by position by default", () => {
    const sorted = sortTasks([task({ id: "b", position: 1 }), task({ id: "a", position: 0 })], "position");
    expect(sorted.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("does not mutate the tasks it was given", () => {
    const tasks = [task({ id: "b", priority: "low" }), task({ id: "a", priority: "urgent" })];
    const snapshot = structuredClone(tasks);
    sortTasks(tasks, "priority");
    expect(tasks).toEqual(snapshot);
  });
});

describe("isOverdue", () => {
  const now = new Date("2026-11-28T12:00:00.000Z");

  it("is false without a due date", () => {
    expect(isOverdue(task({ due_date: null }), now)).toBe(false);
  });

  it("is false for a task due today", () => {
    expect(isOverdue(task({ due_date: "2026-11-28T00:00:00.000Z" }), now)).toBe(false);
  });

  it("is true for a task due yesterday", () => {
    expect(isOverdue(task({ due_date: "2026-11-27T00:00:00.000Z" }), now)).toBe(true);
  });
});

describe("estimateSeconds", () => {
  it("converts minutes to seconds", () => {
    expect(estimateSeconds(task({ estimate_minutes: 90 }))).toBe(5400);
  });

  it("is null without an estimate", () => {
    expect(estimateSeconds(task({ estimate_minutes: null }))).toBeNull();
  });
});

describe("column status values", () => {
  it("covers every status a task can have", () => {
    const statuses: TaskStatus[] = ["backlog", "todo", "in_progress", "review", "done"];
    expect([...TASK_STATUSES].sort()).toEqual([...statuses].sort());
  });
});

describe("droppable ids", () => {
  it("namespaces the columns so they cannot collide with a task id", () => {
    expect(columnDroppableId("todo")).not.toBe("todo");
    expect(isColumnDroppableId(columnDroppableId("todo"))).toBe(true);
    expect(isColumnDroppableId("abc123def456")).toBe(false);
  });

  it("reads the column back out of its id", () => {
    expect(statusOfDroppableId(columnDroppableId("in_progress"))).toBe("in_progress");
    expect(statusOfDroppableId("abc123def456")).toBeNull();
    expect(statusOfDroppableId("column:nonsense")).toBeNull();
  });
});

describe("dropPlacement", () => {
  const columns = (over: Partial<Record<TaskStatus, Task[]>> = {}) => {
    const base = {} as Record<TaskStatus, Task[]>;
    for (const status of TASK_STATUSES) base[status] = [];
    return { ...base, ...over };
  };

  it("puts the card in the place of the card it was dropped over", () => {
    const board = columns({ review: [task({ id: "x" }), task({ id: "y" })] });
    expect(dropPlacement(board, "a", "y")).toEqual({ status: "review", visibleIndex: 1 });
  });

  it("puts the card at the end of the column it was dropped on", () => {
    const board = columns({ review: [task({ id: "x" }), task({ id: "y" })] });
    expect(dropPlacement(board, "a", columnDroppableId("review"))).toEqual({
      status: "review",
      visibleIndex: 2,
    });
  });

  it("counts the card that is moved out of the column it came from", () => {
    const board = columns({ review: [task({ id: "x" }), task({ id: "a" })] });
    expect(dropPlacement(board, "a", columnDroppableId("review"))).toEqual({
      status: "review",
      visibleIndex: 1,
    });
  });

  it("moves a card into another column", () => {
    const board = columns({ todo: [task({ id: "a" })], done: [task({ id: "z" })] });
    expect(dropPlacement(board, "a", "z")).toEqual({ status: "done", visibleIndex: 0 });
  });

  it("is null for something that is not on the board", () => {
    const board = columns({ todo: [task({ id: "a" })] });
    expect(dropPlacement(board, "a", "missing")).toBeNull();
  });
});

describe("resolveStoredIndex", () => {
  const column = (ids: string[]) =>
    ids.map((id, i) => task({ id, status: "todo", position: i, project_id: "p1" }));

  it("is the visible index when nothing is filtered out", () => {
    const tasks = column(["a", "b", "c"]);
    expect(resolveStoredIndex(tasks, "b", "todo", 0, ALL, "")).toBe(0);
    expect(resolveStoredIndex(tasks, "b", "todo", 2, ALL, "")).toBe(2);
  });

  it("counts every task in the column, not only the visible ones", () => {
    // The board shows "a" and "c"; "b" is another project's task.
    const tasks = [
      task({ id: "a", status: "todo", position: 0, project_id: "p1" }),
      task({ id: "b", status: "todo", position: 1, project_id: "p2" }),
      task({ id: "c", status: "todo", position: 2, project_id: "p1" }),
    ];
    const filter: ProjectFilter = { kind: "project", projectId: "p1" };
    // Dropping "a" in front of "c" puts it at "c"'s place in the column.
    expect(resolveStoredIndex(tasks, "a", "todo", 1, filter, "")).toBe(2);
  });

  it("puts a card at the end of the column when it is dropped past the last one", () => {
    const tasks = column(["a", "b", "c"]);
    // "a" is out of the column, so the column it lands in holds "b" and "c".
    expect(resolveStoredIndex(tasks, "a", "todo", 99, ALL, "")).toBe(2);
  });

  it("ignores the card that is being moved", () => {
    const tasks = column(["a", "b", "c"]);
    // "b" is out of the column, so "c" is the second task left in it.
    expect(resolveStoredIndex(tasks, "b", "todo", 1, ALL, "")).toBe(1);
  });

  it("takes the search filter into account", () => {
    const tasks = [
      task({ id: "a", name: "Fix login", status: "todo", position: 0 }),
      task({ id: "b", name: "Ship release", status: "todo", position: 1 }),
    ];
    expect(resolveStoredIndex(tasks, "a", "todo", 1, ALL, "ship")).toBe(1);
  });

  it("clamps a negative index to the front of the column", () => {
    const tasks = column(["a", "b"]);
    expect(resolveStoredIndex(tasks, "b", "todo", -1, ALL, "")).toBe(0);
  });
});
