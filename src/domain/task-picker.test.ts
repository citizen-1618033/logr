import { describe, expect, it } from "vitest";
import {
  filterTasksForPicker,
  hasTaskNamed,
  matchesTaskProject,
  matchesTaskQuery,
  sortPickerTasks,
  taskPickerOptions,
} from "./task-picker";
import type { Task, TaskStatus } from "@/types/database";

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: "t1",
    user_id: "u1",
    project_id: "p1",
    name: "Fix the login loop",
    description: null,
    status: "todo",
    priority: "normal",
    estimate_minutes: null,
    due_date: null,
    position: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

const tasks: Task[] = [
  makeTask({ id: "t1", name: "Fix the login loop", status: "todo" }),
  makeTask({
    id: "t2",
    name: "Ship the release",
    description: "Cut the branch",
    status: "in_progress",
    project_id: "p2",
    position: 1,
  }),
  makeTask({
    id: "t3",
    name: "Write the docs",
    status: "done",
    project_id: null,
    position: 2,
  }),
];

describe("matchesTaskQuery", () => {
  it("matches everything when nothing was typed", () => {
    expect(matchesTaskQuery(tasks[0], "")).toBe(true);
    expect(matchesTaskQuery(tasks[0], "   ")).toBe(true);
  });

  it("matches the title and the description, ignoring case", () => {
    expect(matchesTaskQuery(tasks[0], "LOGIN")).toBe(true);
    expect(matchesTaskQuery(tasks[1], "cut the branch")).toBe(true);
    expect(matchesTaskQuery(tasks[0], "release")).toBe(false);
  });
});

describe("matchesTaskProject", () => {
  it("keeps every task when no project is given", () => {
    expect(matchesTaskProject(tasks[0], undefined)).toBe(true);
    expect(matchesTaskProject(tasks[0], null)).toBe(true);
  });

  it("keeps the project's tasks and the no-project bucket", () => {
    expect(matchesTaskProject(tasks[0], "p1")).toBe(true);
    expect(matchesTaskProject(tasks[2], "p1")).toBe(true);
    expect(matchesTaskProject(tasks[1], "p1")).toBe(false);
  });
});

describe("sortPickerTasks", () => {
  it("orders by the board's columns, then by title", () => {
    // todo → in_progress → done, the board's column order.
    const sorted = sortPickerTasks([tasks[2], tasks[0], tasks[1]]);
    expect(sorted.map((task) => task.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("leaves the argument alone", () => {
    const input = [tasks[2], tasks[0]];
    sortPickerTasks(input);
    expect(input.map((task) => task.id)).toEqual(["t3", "t1"]);
  });
});

describe("filterTasksForPicker", () => {
  it("filters by the typed text", () => {
    const visible = filterTasksForPicker(tasks, { query: "login" });
    expect(visible.map((task) => task.id)).toEqual(["t1"]);
  });

  it("filters to the project and keeps the no-project bucket", () => {
    const visible = filterTasksForPicker(tasks, { query: "", projectId: "p1" });
    expect(visible.map((task) => task.id)).toEqual(["t1", "t3"]);
  });
});

describe("hasTaskNamed", () => {
  it("finds a task by its exact title, ignoring case and padding", () => {
    expect(hasTaskNamed(tasks, "fix the login loop")).toBe(true);
    expect(hasTaskNamed(tasks, "  Ship the release ")).toBe(true);
    expect(hasTaskNamed(tasks, "Ship")).toBe(false);
    expect(hasTaskNamed(tasks, "")).toBe(false);
  });
});

describe("taskPickerOptions", () => {
  it("lists the matching tasks", () => {
    const options = taskPickerOptions(tasks, { query: "o" }, false);
    expect(options.tasks.map((task) => task.id)).toEqual(["t1", "t3"]);
    expect(options.createName).toBeNull();
  });

  it("offers to create a task that does not exist yet", () => {
    const options = taskPickerOptions(tasks, { query: "New thing" }, true);
    expect(options.createName).toBe("New thing");
    expect(options.tasks).toHaveLength(0);
  });

  it("does not offer to create a task that already exists", () => {
    const options = taskPickerOptions(tasks, { query: "Ship the release" }, true);
    expect(options.createName).toBeNull();
    expect(options.tasks.map((task) => task.id)).toEqual(["t2"]);
  });

  it("never offers to create a task when creation was not asked for", () => {
    const options = taskPickerOptions(tasks, { query: "New thing" }, false);
    expect(options.createName).toBeNull();
  });

  it("never offers to create a task from an empty title", () => {
    expect(taskPickerOptions(tasks, { query: "   " }, true).createName).toBeNull();
  });

  it("offers to create a task when the same title lives in another project", () => {
    const options = taskPickerOptions(
      tasks,
      { query: "Ship the release", projectId: "p1" },
      true,
    );
    // "Ship the release" belongs to another project, so it is not on the
    // list — and it can be created here.
    expect(options.tasks).toHaveLength(0);
    expect(options.createName).toBe("Ship the release");
  });
});

describe("column order", () => {
  it("keeps the board's column order", () => {
    const statuses: TaskStatus[] = ["in_progress", "backlog"];
    const sorted = sortPickerTasks(
      statuses.map((status, i) => makeTask({ id: `t${i}`, name: "Same", status })),
    );
    expect(sorted.map((task) => task.status)).toEqual(["backlog", "in_progress"]);
  });
});
