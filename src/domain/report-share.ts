import type { Client, Session, Task } from "@/types/database";
import { startOfWeek, startOfMonth } from "@/lib/date";
import { encodeShareData, decodeShareData } from "@/lib/base64";

export type ReportsRange = "week" | "month" | "all";

/** The version the app writes. Links shared before tasks existed carry
 *  version 1 — they are still read (D19). */
export const SHARED_REPORT_VERSION = 2;

export interface ReportBreakdownItem {
  name: string;
  durationSeconds: number;
}

export interface SharedReportSessionItem {
  id: string;
  name: string;
  projectName: string;
  startedAt: string;
  durationSeconds: number;
  rate: number;
  amount: number;
  paymentStatus: "paid" | "unpaid";
  billingType: "hourly" | "fixed";
  /** The task the time was tracked against, when there was one. */
  taskId?: string;
  /** The task's live name — only when it differs from the entry's own
   *  label, so the payload stays small (D16). */
  taskName?: string;
}

export interface SharedReportPayload {
  version: 1 | 2;
  range: ReportsRange;
  currency: string;
  clientId?: string;
  clientName?: string;
  totalSeconds: number;
  billableSeconds: number;
  billableAmount: number;
  paidAmount: number;
  generatedAt: string;
  sessions: SharedReportSessionItem[];
  topProjects: ReportBreakdownItem[];
  topClients: ReportBreakdownItem[];
  /** Time per task. A version 1 payload has none. */
  topTasks: ReportBreakdownItem[];
}

interface CreateReportSummaryInput {
  sessions: Session[];
  clients: Client[];
  range: ReportsRange;
  defaultCurrency?: string | null;
  defaultRate?: number | null;
  clientId?: string | null;
  clientName?: string | null;
  getProjectById: (id: string | null) => {
    id: string;
    name: string;
    rate: number | null;
    client_id?: string | null;
    billing_type?: string;
    fixed_budget?: number | null;
  } | undefined;
  /** The user's tasks — used when no lookup is given. */
  tasks?: Task[];
  getTaskById?: (id: string | null) => Task | undefined;
  noProjectLabel?: string;
  noClientLabel?: string;
  noTaskLabel?: string;
}

export function getRangeStart(range: ReportsRange, now = new Date()): Date | null {
  if (range === "all") return null;
  if (range === "month") return startOfMonth(now);
  return startOfWeek(now);
}

export function createReportSummary({
  sessions,
  clients,
  range,
  defaultCurrency,
  defaultRate,
  clientId,
  clientName,
  getProjectById,
  tasks = [],
  getTaskById,
  noProjectLabel = "No project",
  noClientLabel = "No client",
  noTaskLabel = "No task",
}: CreateReportSummaryInput): SharedReportPayload {
  const startDate = getRangeStart(range);
  const startStr = startDate?.toISOString() || "";
  // The tasks the report knows about: the caller's lookup, or a map built
  // from the list it handed over.
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const findTask = getTaskById ?? ((id: string | null) => (id ? taskMap.get(id) : undefined));
  const filteredByClient = clientId
    ? sessions.filter((session) => {
        if (session.client_id === clientId) return true;
        if (!session.project_id) return false;
        const project = getProjectById(session.project_id);
        return project?.client_id === clientId;
      })
    : sessions;
  const filtered = startStr ? filteredByClient.filter((session) => session.started_at >= startStr) : filteredByClient;

  const getRate = (session: Session) => {
    const sessionRate = Number(session.rate);
    if (sessionRate > 0) return sessionRate;

    if (session.project_id) {
      const project = getProjectById(session.project_id);
      if (project?.rate && project.rate > 0) return project.rate;
    }

    return Number(defaultRate) || 0;
  };

  const totalSeconds = filtered.reduce((sum, session) => sum + session.duration_seconds, 0);
  const billableSeconds = filtered
    .filter((session) => session.billing_type === "hourly")
    .reduce((sum, session) => sum + session.duration_seconds, 0);

  const hourlyEarnings = (onlyPaid: boolean) =>
    filtered.reduce((sum, session) => {
      if (session.billing_type !== "hourly") return sum;
      if (onlyPaid && session.payment_status !== "paid") return sum;

      const rate = getRate(session);
      if (rate <= 0) return sum;

      return sum + (session.duration_seconds / 3600) * rate;
    }, 0);

  const fixedProjectIds = new Set(
    filtered
      .filter((session) => session.project_id)
      .map((session) => session.project_id as string)
      .filter((projectId) => getProjectById(projectId)?.billing_type === "fixed")
  );

  const fixedEarnings = (onlyPaid: boolean) =>
    Array.from(fixedProjectIds).reduce((sum, projectId) => {
      const project = getProjectById(projectId);
      if (!project?.fixed_budget || project.fixed_budget <= 0) return sum;

      const projectSessions = filtered.filter((session) => session.project_id === projectId);
      if (projectSessions.length === 0) return sum;
      if (onlyPaid && !projectSessions.some((session) => session.payment_status === "paid")) return sum;

      return sum + project.fixed_budget;
    }, 0);

  const buildBreakdown = (
    getKey: (session: Session) => string,
    getName: (key: string) => string,
  ) => {
    const durationMap = new Map<string, number>();

    filtered.forEach((session) => {
      const key = getKey(session);
      durationMap.set(key, (durationMap.get(key) || 0) + session.duration_seconds);
    });

    return Array.from(durationMap.entries())
      .map(([key, durationSeconds]) => ({
        name: getName(key),
        durationSeconds,
      }))
      .sort((a, b) => b.durationSeconds - a.durationSeconds);
  };

  return {
    version: SHARED_REPORT_VERSION,
    range,
    currency: defaultCurrency || "USD",
    clientId: clientId || undefined,
    clientName: clientName || undefined,
    totalSeconds,
    billableSeconds,
    billableAmount: hourlyEarnings(false) + fixedEarnings(false),
    paidAmount: hourlyEarnings(true) + fixedEarnings(true),
    generatedAt: new Date().toISOString(),
    sessions: [...filtered]
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .map((session) => {
        const rate = getRate(session);
        const project = session.project_id ? getProjectById(session.project_id) : undefined;
        const siblingSessions = session.project_id ? filtered.filter((item) => item.project_id === session.project_id) : [];
        const fixedAmountPerSession = session.billing_type === "fixed" && project?.fixed_budget
          ? project.fixed_budget / Math.max(siblingSessions.length, 1)
          : 0;
        const amount = session.billing_type === "hourly" && rate > 0
          ? (session.duration_seconds / 3600) * rate
          : fixedAmountPerSession;

        const name = session.name || "Untitled session";
        const item: SharedReportSessionItem = {
          id: session.id,
          name,
          projectName: session.project_id ? getProjectById(session.project_id)?.name || noProjectLabel : noProjectLabel,
          startedAt: session.started_at,
          durationSeconds: session.duration_seconds,
          rate,
          amount,
          paymentStatus: session.payment_status,
          billingType: session.billing_type,
        };
        if (session.task_id) {
          item.taskId = session.task_id;
          // The task's live name, so renaming a task updates the report
          // (D16). It is only carried when it differs from the entry's own
          // label — the payload lives in a URL.
          const taskName = findTask(session.task_id)?.name;
          if (taskName && taskName !== name) item.taskName = taskName;
        }
        return item;
      }),
    topProjects: buildBreakdown(
      (session) => session.project_id || "__none__",
      (key) => (key === "__none__" ? noProjectLabel : getProjectById(key)?.name || noProjectLabel),
    ),
    topClients: buildBreakdown(
      (session) => session.client_id || "__none__",
      (key) => (key === "__none__" ? noClientLabel : clients.find((client) => client.id === key)?.name || noClientLabel),
    ),
    topTasks: buildBreakdown(
      (session) => session.task_id || "__none__",
      (key) => (key === "__none__" ? noTaskLabel : findTask(key)?.name || noTaskLabel),
    ),
  };
}

export function encodeSharedReport(payload: SharedReportPayload): string {
  return encodeShareData(payload);
}

export function decodeSharedReport(value: string): SharedReportPayload | null {
  const parsed = decodeShareData<SharedReportPayload>(value);
  // Links shared before tasks existed carry version 1 — they still render
  // (D19), they just have no task breakdown.
  if (!parsed || (parsed.version !== 1 && parsed.version !== 2)) return null;
  return { ...parsed, topTasks: parsed.topTasks ?? [] };
}

function escapeCSVField(value: string): string {
  // Guard against CSV/formula injection: prefix a leading apostrophe when the
  // value starts with a character that spreadsheet apps (Excel/Sheets) may
  // interpret as a formula or command.
  const sanitized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${sanitized.replace(/"/g, '""')}"`;
}

export function generateCSV(report: SharedReportPayload): string {
  const headers = ["Date", "Description", "Task", "Project", "Duration (sec)", "Duration (h)", "Rate", "Amount", "Status"];
  const rows = report.sessions.map((s) => [
    s.startedAt.slice(0, 10),
    escapeCSVField(s.name),
    // The task's name — the live one when it differs from the entry's own
    // label, the entry's label otherwise (it is the task's title then).
    escapeCSVField(s.taskId ? (s.taskName ?? s.name) : ""),
    escapeCSVField(s.projectName),
    s.durationSeconds,
    (s.durationSeconds / 3600).toFixed(2),
    s.rate,
    s.amount.toFixed(2),
    s.paymentStatus,
  ]);

  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}
