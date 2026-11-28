import { describe, expect, it } from "vitest";
import {
  findTaskByTitle,
  importedSessionName,
  importedTask,
  rowTaskTitle,
  taskLookupKey,
} from "./task-import";
import type { Task } from "@/types/database";

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: "t1",
    user_id: "u1",
    project_id: "p1",
    name: "Fix the login loop",
    description: null,
    status: "todo",
    priority: null,
    estimate_minutes: null,
    due_date: null,
    position: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

describe("rowTaskTitle", () => {
  it("prefers the Task column", () => {
    expect(rowTaskTitle({ Task: "Ship it", Description: "some notes" })).toBe("Ship it");
  });

  it("falls back to the Description column", () => {
    expect(rowTaskTitle({ Description: "Fix the login loop" })).toBe("Fix the login loop");
  });

  it("trims the cell", () => {
    expect(rowTaskTitle({ Task: "  Ship it  " })).toBe("Ship it");
  });

  it("returns null when the row carries no title at all", () => {
    expect(rowTaskTitle({})).toBeNull();
    expect(rowTaskTitle({ Task: "  ", Description: "" })).toBeNull();
  });

  it("falls back to the description when the Task cell is empty", () => {
    expect(rowTaskTitle({ Task: "", Description: "Fix the login loop" })).toBe("Fix the login loop");
  });
});

describe("taskLookupKey", () => {
  it("separates the project from the title", () => {
    expect(taskLookupKey("p1", "Fix")).not.toBe(taskLookupKey("p2", "Fix"));
  });

  it("gives the no-project bucket its own key", () => {
    expect(taskLookupKey(null, "Fix")).not.toBe(taskLookupKey("p1", "Fix"));
  });

  it("ignores the case of the title", () => {
    expect(taskLookupKey("p1", "Fix The Loop")).toBe(taskLookupKey("p1", "fix the loop"));
  });
});

describe("findTaskByTitle", () => {
  const tasks = [
    makeTask({ id: "t1", name: "Fix the login loop", project_id: "p1" }),
    makeTask({ id: "t2", name: "Fix the login loop", project_id: "p2" }),
    makeTask({ id: "t3", name: "Write the docs", project_id: null }),
  ];

  it("finds the task of that project", () => {
    expect(findTaskByTitle(tasks, "p2", "Fix the login loop")?.id).toBe("t2");
  });

  it("matches without regard to case", () => {
    expect(findTaskByTitle(tasks, "p1", "fix the login loop")?.id).toBe("t1");
  });

  it("does not link a task of another project", () => {
    expect(findTaskByTitle(tasks, "p3", "Fix the login loop")).toBeUndefined();
  });

  it("links the no-project bucket to a task without a project", () => {
    expect(findTaskByTitle(tasks, null, "Write the docs")?.id).toBe("t3");
  });
});

describe("importedTask", () => {
  it("creates an ordinary task waiting in To do", () => {
    expect(importedTask("  Fix the login loop  ", "p1")).toEqual({
      project_id: "p1",
      name: "Fix the login loop",
      description: null,
      status: "todo",
      priority: null,
      estimate_minutes: null,
      due_date: null,
      position: null,
    });
  });

  it("carries the no-project bucket", () => {
    expect(importedTask("Fix the login loop", null).project_id).toBeNull();
  });
});

describe("importedSessionName", () => {
  it("names the session after its task", () => {
    expect(
      importedSessionName({ name: "Fix the login loop" }, "Fix the login loop", "notes", "Untitled"),
    ).toBe("Fix the login loop");
  });

  it("names the session after the task that is about to be created", () => {
    expect(importedSessionName(null, "Ship it", "notes", "Untitled")).toBe("Ship it");
  });

  it("keeps the free text when the row has no task", () => {
    expect(importedSessionName(null, null, "some notes", "Untitled")).toBe("some notes");
  });

  it("falls back when there is neither a task nor a text", () => {
    expect(importedSessionName(null, null, "", "Untitled")).toBe("Untitled");
  });
});
