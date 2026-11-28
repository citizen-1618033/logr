import { describe, it, expect } from "vitest";
import type { Client, JiraProjectMapping, Project, Task } from "@/types/database";
import {
  findProjectByName,
  findTaskByIssueKey,
  jiraTask,
  planWorklogImport,
  worklogStartToIso,
  type JiraWorklogEntry,
} from "./jira-sync";

function client(over: Partial<Client> = {}): Client {
  return {
    id: "c1", user_id: "u1", name: "Acme",
    email: null, phone: null, company: null, address: null, country: null,
    website: null, tags: [], notes: null,
    client_type: "client", salary_amount: null, salary_period: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function project(over: Partial<Project> = {}): Project {
  return {
    id: "p1", user_id: "u1", client_id: "c1", name: "Sprint 42",
    billing_type: "hourly", rate: 90, fixed_budget: null, status: "active",
    created_at: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function mapping(over: Partial<JiraProjectMapping> = {}): JiraProjectMapping {
  return {
    id: "m1", user_id: "u1", jira_project_key: "ENG", jira_project_name: "Engineering",
    client_id: "c1", project_id: "p1",
    ...over,
  };
}

function worklog(over: Partial<JiraWorklogEntry> = {}): JiraWorklogEntry {
  return {
    worklogId: "10001",
    issueKey: "ENG-7",
    issueSummary: "Fix the importer",
    projectKey: "ENG",
    startedAt: "2026-02-01T09:00:00.000Z",
    durationSeconds: 3600,
    ...over,
  };
}

function task(over: Partial<Task> = {}): Task {
  return {
    id: "t1", user_id: "u1", project_id: "p1", name: "ENG-7 Fix the importer",
    description: null, status: "todo", priority: null, estimate_minutes: null,
    due_date: null, position: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

const ctx = (over: Partial<Parameters<typeof planWorklogImport>[1]> = {}) => ({
  mappings: [mapping()],
  existingWorklogIds: [],
  clients: [client()],
  projects: [project()],
  tasks: [] as Task[],
  settings: { weekly_goal_hours: 40, default_rate: 50 },
  ...over,
});

describe("worklogStartToIso", () => {
  it("parses Jira's colon-less UTC offset", () => {
    expect(worklogStartToIso("2026-02-01T12:00:00.000+0000")).toBe("2026-02-01T12:00:00.000Z");
  });

  it("parses a non-zero offset", () => {
    expect(worklogStartToIso("2026-02-01T12:00:00.000+0200")).toBe("2026-02-01T10:00:00.000Z");
  });
});

describe("findProjectByName", () => {
  const existing = project({ id: "p9", name: "Crypto Attention (old EVAI)" });

  it("reuses the project already created for that Jira project", () => {
    expect(findProjectByName([existing], "c1", "Crypto Attention (old EVAI)")?.id).toBe("p9");
  });

  it("ignores surrounding whitespace and case", () => {
    expect(findProjectByName([existing], "c1", "  crypto attention (OLD EVAI) ")?.id).toBe("p9");
  });

  it("does not reuse a same-named project of another client", () => {
    expect(findProjectByName([existing], "c2", "Crypto Attention (old EVAI)")).toBeUndefined();
  });
});

describe("planWorklogImport", () => {
  it("builds one session per mapped worklog", () => {
    const plan = planWorklogImport([worklog()], ctx());
    expect(plan.inserts).toHaveLength(1);
    expect(plan.inserts[0]).toMatchObject({
      client_id: "c1",
      project_id: "p1",
      name: "ENG-7 Fix the importer",
      duration_seconds: 3600,
      payment_status: "unpaid",
      jira_worklog_id: "10001",
    });
  });

  it("skips worklogs from projects with no mapping", () => {
    const plan = planWorklogImport([worklog({ projectKey: "OPS" })], ctx());
    expect(plan.inserts).toHaveLength(0);
    expect(plan.skippedUnmapped).toBe(1);
  });

  it("skips a mapping that points at neither a client nor a project", () => {
    const plan = planWorklogImport(
      [worklog()],
      ctx({ mappings: [mapping({ client_id: null, project_id: null })] }),
    );
    expect(plan.skippedUnmapped).toBe(1);
  });

  it("skips worklogs already imported", () => {
    const plan = planWorklogImport([worklog()], ctx({ existingWorklogIds: ["10001"] }));
    expect(plan.inserts).toHaveLength(0);
    expect(plan.skippedDuplicate).toBe(1);
  });

  it("dedups repeats inside the same batch", () => {
    const plan = planWorklogImport([worklog(), worklog()], ctx());
    expect(plan.inserts).toHaveLength(1);
    expect(plan.skippedDuplicate).toBe(1);
  });

  it("takes the project's rate for a regular client", () => {
    expect(planWorklogImport([worklog()], ctx()).inserts[0].rate).toBe(90);
  });

  it("falls back to the default rate when the project has none", () => {
    const plan = planWorklogImport([worklog()], ctx({ projects: [project({ rate: null })] }));
    expect(plan.inserts[0].rate).toBe(50);
  });

  it("prefers an employer client's salary-implied rate over the project rate", () => {
    const employer = client({ client_type: "employer", salary_amount: 6000, salary_period: "monthly" });
    const plan = planWorklogImport([worklog()], ctx({ clients: [employer] }));
    // 6000 / (40 * 52 / 12) ≈ 34.6153…, the same figure the timer bakes in.
    expect(plan.inserts[0].rate).toBeCloseTo(6000 / ((40 * 52) / 12), 6);
  });

  it("derives the client from the mapped project when the mapping has none", () => {
    const plan = planWorklogImport([worklog()], ctx({ mappings: [mapping({ client_id: null })] }));
    expect(plan.inserts[0].client_id).toBe("c1");
  });

  it("uses the issue key alone when the summary is empty", () => {
    const plan = planWorklogImport([worklog({ issueSummary: "  " })], ctx());
    expect(plan.inserts[0].name).toBe("ENG-7");
  });
});

describe("findTaskByIssueKey", () => {
  const tasks = [
    task({ id: "t1", name: "ENG-7 Fix the importer", project_id: "p1" }),
    task({ id: "t2", name: "ENG-70 Something else", project_id: "p1" }),
    task({ id: "t3", name: "ENG-8 Another issue", project_id: "p2" }),
  ];

  it("finds the task named after the issue", () => {
    expect(findTaskByIssueKey(tasks, "p1", "ENG-7")?.id).toBe("t1");
  });

  it("matches without regard to case", () => {
    expect(findTaskByIssueKey(tasks, "p1", "eng-7")?.id).toBe("t1");
  });

  it("does not match a longer issue key that starts the same", () => {
    expect(findTaskByIssueKey([task({ name: "ENG-70 Something else" })], "p1", "ENG-7")).toBeUndefined();
  });

  it("does not match a task of another project", () => {
    expect(findTaskByIssueKey(tasks, "p3", "ENG-7")).toBeUndefined();
  });

  it("finds a task that is only the issue key", () => {
    expect(findTaskByIssueKey([task({ name: "ENG-7" })], "p1", "ENG-7")?.id).toBe("t1");
  });
});

describe("jiraTask", () => {
  it("names the task after the issue and puts it in the project", () => {
    expect(jiraTask("ENG-7 Fix the importer", "p1")).toEqual({
      project_id: "p1",
      name: "ENG-7 Fix the importer",
      description: null,
      status: "todo",
      priority: null,
      estimate_minutes: null,
      due_date: null,
      position: null,
    });
  });
});

describe("planWorklogImport — tasks", () => {
  it("plans one task per issue key", () => {
    const plan = planWorklogImport([worklog()], ctx());
    expect(plan.taskInserts).toHaveLength(1);
    expect(plan.taskInserts[0].issueKey).toBe("ENG-7");
    expect(plan.taskInserts[0].task.name).toBe("ENG-7 Fix the importer");
    expect(plan.taskInserts[0].task.project_id).toBe("p1");
    expect(plan.taskInserts[0].sessionIndexes).toEqual([0]);
  });

  it("reuses the task of an issue the user already has", () => {
    const plan = planWorklogImport([worklog()], ctx({ tasks: [task()] }));
    expect(plan.taskInserts).toHaveLength(0);
    expect(plan.inserts[0].task_id).toBe("t1");
  });

  it("does not plan a second task for the same issue key", () => {
    const plan = planWorklogImport(
      [worklog({ worklogId: "1" }), worklog({ worklogId: "2" })],
      ctx(),
    );
    expect(plan.taskInserts).toHaveLength(1);
    expect(plan.taskInserts[0].sessionIndexes).toEqual([0, 1]);
  });

  it("plans one task per issue key", () => {
    const plan = planWorklogImport(
      [worklog({ worklogId: "1" }), worklog({ worklogId: "2", issueKey: "ENG-8" })],
      ctx(),
    );
    expect(plan.taskInserts.map((t) => t.issueKey)).toEqual(["ENG-7", "ENG-8"]);
  });

  it("leaves the task of a new issue empty until it is created", () => {
    const plan = planWorklogImport([worklog()], ctx());
    expect(plan.inserts[0].task_id).toBeNull();
  });

  it("plans no task for a worklog without an issue key", () => {
    const plan = planWorklogImport([worklog({ issueKey: "  " })], ctx());
    expect(plan.taskInserts).toHaveLength(0);
    expect(plan.inserts[0].task_id).toBeNull();
  });
});
