import { describe, expect, it } from "vitest";
import { matchesTaskFilter } from "./session-filter";
import type { Task } from "@/types/database";

const task: Task = {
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
};

describe("matchesTaskFilter", () => {
  it("matches the sessions tracked against the task", () => {
    expect(matchesTaskFilter({ name: "Fix the login loop", task_id: "t1" }, "t1", task)).toBe(true);
  });

  it("does not match another task's session", () => {
    expect(matchesTaskFilter({ name: "Something else", task_id: "t2" }, "t1", task)).toBe(false);
  });

  it("does not match a session without a task", () => {
    expect(matchesTaskFilter({ name: "Fix the login loop", task_id: null }, "t1", task)).toBe(false);
  });

  it("falls back to the name when the filter is not a known task id", () => {
    expect(matchesTaskFilter({ name: "Fix the login loop", task_id: null }, "Fix the login loop", undefined)).toBe(true);
    expect(matchesTaskFilter({ name: "Something else", task_id: null }, "Fix the login loop", undefined)).toBe(false);
  });

  it("does not match a session whose task has a different id but the same name", () => {
    expect(matchesTaskFilter({ name: "Fix the login loop", task_id: "t2" }, "t1", task)).toBe(false);
  });
});
