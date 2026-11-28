import { resolveSessionRate } from "@/domain/employer";
import type {
  Client,
  JiraProjectMapping,
  Project,
  SessionInsert,
  Task,
  TaskInsert,
  UserSettings,
} from "@/types/database";

/** A Jira worklog flattened to only what a session needs, so the planner below
 *  stays pure and testable without any Jira API shapes leaking into it. */
export interface JiraWorklogEntry {
  worklogId: string;
  issueKey: string;
  issueSummary: string;
  projectKey: string;
  /** Jira's `started`, already normalized to ISO. */
  startedAt: string;
  durationSeconds: number;
}

export interface JiraProjectOption {
  key: string;
  name: string;
  /** Jira's own avatar URL for the project. Needs the Jira access token to
   *  fetch, so it is only ever loaded through /api/jira/avatar. */
  avatarUrl: string | null;
}

export interface JiraSyncSummary {
  imported: number;
  skippedUnmapped: number;
  skippedDuplicate: number;
}

export interface ImportContext {
  mappings: JiraProjectMapping[];
  /** `jira_worklog_id` of every session already imported for this user. */
  existingWorklogIds: Iterable<string>;
  clients: Client[];
  projects: Project[];
  /** The user's tasks — a worklog links to the task of its issue key. */
  tasks: Task[];
  settings: Pick<UserSettings, "weekly_goal_hours" | "default_rate"> | null;
}

/** A task the sync has to create: one per Jira issue key. */
export interface JiraTaskPlan {
  /** The Jira issue key the task stands for. */
  issueKey: string;
  /** The task's fields, ready to be created. */
  task: Omit<TaskInsert, "user_id">;
  /**
   * The indexes of the sessions in `ImportPlan.inserts` that belong to this
   * task. The task's id is only known once it is created, so the sessions
   * are pointed at it afterwards.
   */
  sessionIndexes: number[];
}

export interface ImportPlan extends Omit<JiraSyncSummary, "imported"> {
  inserts: Omit<SessionInsert, "user_id">[];
  /** The tasks the sync creates — one per issue key without a task yet. */
  taskInserts: JiraTaskPlan[];
}

/** Jira serialises `started` as "2024-01-31T09:00:00.000+0000" — a numeric
 *  offset with no colon, which is outside the ISO 8601 shape `Date` promises
 *  to parse. */
export function worklogStartToIso(started: string): string {
  const withColon = started.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const parsed = new Date(withColon);
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
}

/** Looks up the project a Jira project's worklogs fall back to when the mapping
 *  names no project: one named after the Jira project, under the mapped client.
 *  Name matching is what keeps a repeated sync from creating a second copy. */
export function findProjectByName(
  projects: Project[],
  clientId: string,
  name: string,
): Project | undefined {
  const wanted = name.trim().toLocaleLowerCase();
  return projects.find(
    (p) => p.client_id === clientId && p.name.trim().toLocaleLowerCase() === wanted,
  );
}

/** Turns Jira worklogs into session inserts, dropping the ones whose Jira
 *  project has no mapping and the ones already imported. `jira_worklog_id` is
 *  the dedup key both here and, as a unique index, in the database.
 *
 *  Every worklog also lands on a task: one task per Jira issue key, named
 *  after the issue. The task is reused when the user already has one for that
 *  key, so a repeated sync does not pile up copies of the same issue. */
export function planWorklogImport(worklogs: JiraWorklogEntry[], ctx: ImportContext): ImportPlan {
  const mappingByKey = new Map(ctx.mappings.map((m) => [m.jira_project_key, m]));
  const clientById = new Map(ctx.clients.map((c) => [c.id, c]));
  const projectById = new Map(ctx.projects.map((p) => [p.id, p]));
  const seen = new Set(ctx.existingWorklogIds);

  const inserts: Omit<SessionInsert, "user_id">[] = [];
  const taskInserts: JiraTaskPlan[] = [];
  const taskPlanByKey = new Map<string, JiraTaskPlan>();
  let skippedUnmapped = 0;
  let skippedDuplicate = 0;

  for (const worklog of worklogs) {
    const mapping = mappingByKey.get(worklog.projectKey);
    if (!mapping || (!mapping.client_id && !mapping.project_id)) {
      skippedUnmapped++;
      continue;
    }
    if (seen.has(worklog.worklogId)) {
      skippedDuplicate++;
      continue;
    }
    seen.add(worklog.worklogId);

    const project = mapping.project_id ? projectById.get(mapping.project_id) : undefined;
    const clientId = mapping.client_id ?? project?.client_id ?? null;
    const client = clientId ? clientById.get(clientId) : undefined;
    const summary = worklog.issueSummary.trim();
    const name = summary ? `${worklog.issueKey} ${summary}` : worklog.issueKey;
    const projectId = project?.id ?? null;

    // ── The task of this issue ──
    const issueKey = worklog.issueKey.trim();
    let taskId: string | null = null;
    if (issueKey !== "") {
      const existing = findTaskByIssueKey(ctx.tasks, projectId, issueKey);
      if (existing) {
        taskId = existing.id;
      } else {
        const key = taskLookupKey(projectId, issueKey);
        let plan = taskPlanByKey.get(key);
        if (!plan) {
          plan = { issueKey, task: jiraTask(name, projectId), sessionIndexes: [] };
          taskPlanByKey.set(key, plan);
          taskInserts.push(plan);
        }
        plan.sessionIndexes.push(inserts.length);
      }
    }

    inserts.push({
      client_id: clientId,
      project_id: projectId,
      task_id: taskId,
      name,
      notes: null,
      tags: [],
      started_at: worklog.startedAt,
      duration_seconds: worklog.durationSeconds,
      rate: resolveSessionRate(client, project, ctx.settings),
      billing_type: project?.billing_type ?? "hourly",
      payment_status: "unpaid",
      jira_worklog_id: worklog.worklogId,
    });
  }

  return { inserts, skippedUnmapped, skippedDuplicate, taskInserts };
}

/**
 * The task a Jira issue belongs to: the task of that project whose title
 * starts with the issue key.
 *
 * The key is the stable part of a Jira issue — the summary changes in Jira,
 * the key does not — so the task is found by its key and not by its whole
 * title. `ENG-7` matches "ENG-7 Fix the importer" but not "ENG-70 …".
 */
export function findTaskByIssueKey(
  tasks: Task[],
  projectId: string | null,
  issueKey: string,
): Task | undefined {
  const key = issueKey.trim().toLocaleLowerCase();
  if (key === "") return undefined;
  return tasks.find((task) => {
    if (task.project_id !== projectId) return false;
    const name = task.name.trim().toLocaleLowerCase();
    return name === key || name.startsWith(`${key} `);
  });
}

/** The key a task of an issue is looked up by: its project and the issue. */
function taskLookupKey(projectId: string | null, issueKey: string): string {
  return `${projectId ?? ""}\u0000${issueKey.trim().toLocaleLowerCase()}`;
}

/**
 * The task a Jira issue gets: named after the issue and sitting in the same
 * project as the worklog, so it shows up in that project's column on the
 * board. It waits in "To do" — a worklog says that work happened, not that
 * the issue is finished.
 */
export function jiraTask(name: string, projectId: string | null): Omit<TaskInsert, "user_id"> {
  return {
    project_id: projectId,
    name,
    description: null,
    status: "todo",
    priority: null,
    estimate_minutes: null,
    due_date: null,
    position: null,
  };
}
