// The data transfer format: what an export file holds, how a file is
// recognised, and how an imported record is matched against the data already
// in the account.
//
// Everything here is pure — no I/O, no React — so the rules that decide what
// an import creates, keeps or skips can be tested without a browser or a
// database. The PocketBase side lives in src/lib/data-transfer-server.ts.

import { z } from "zod";
import { taskLookupKey } from "@/domain/task-import";

/** Marks the file as a Logr export. */
export const EXPORT_FORMAT = "logr-export";

/** The shape of the export file. Bumped only when the payload changes in a
 *  way older files cannot satisfy; the import refuses versions it cannot read. */
export const EXPORT_VERSION = 1;

/** How an import treats the data already in the account. */
export type ImportMode = "merge" | "replace";

export const IMPORT_MODES: ImportMode[] = ["merge", "replace"];

// ── Schemas ──────────────────────────────────────────────────────────────────
// Every field the app reads back is optional except the ones an import cannot
// do without (ids and relations). A file written by an older version stays
// readable: fields that did not exist then simply come back undefined.

const optionalText = z.string().nullable().optional();
const optionalNumber = z.number().nullable().optional();

export const ExportSettingsSchema = z.object({
  full_name: optionalText,
  company: optionalText,
  email: optionalText,
  phone: optionalText,
  address: optionalText,
  default_currency: z.string().optional(),
  default_rate: optionalNumber,
  logo_url: optionalText,
  weekly_goal_hours: optionalNumber,
});

export const ExportClientSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: optionalText,
  phone: optionalText,
  company: optionalText,
  address: optionalText,
  country: optionalText,
  website: optionalText,
  tags: z.array(z.string()).optional(),
  notes: optionalText,
  client_type: z.enum(["client", "employer"]).optional(),
  salary_amount: optionalNumber,
  salary_period: z.enum(["hourly", "monthly", "annual"]).nullable().optional(),
  created_at: z.string().optional(),
});

export const ExportProjectSchema = z.object({
  id: z.string().min(1),
  client_id: z.string().min(1),
  name: z.string().min(1),
  billing_type: z.enum(["hourly", "fixed"]),
  rate: optionalNumber,
  fixed_budget: optionalNumber,
  status: z.enum(["active", "paused", "completed", "cancelled"]),
  jira_avatar_url: optionalText,
  created_at: z.string().optional(),
});

export const ExportTaskSchema = z.object({
  id: z.string().min(1),
  project_id: z.string().nullable().optional(),
  name: z.string().min(1),
  description: optionalText,
  status: z.enum(["backlog", "todo", "in_progress", "review", "done"]),
  priority: z.enum(["low", "normal", "high", "urgent"]).nullable().optional(),
  estimate_minutes: optionalNumber,
  due_date: optionalText,
  position: optionalNumber,
  created_at: z.string().optional(),
});

export const ExportSessionSchema = z.object({
  id: z.string().min(1),
  client_id: z.string().nullable().optional(),
  project_id: z.string().nullable().optional(),
  task_id: z.string().nullable().optional(),
  name: z.string(),
  notes: optionalText,
  tags: z.array(z.string()).optional(),
  started_at: z.string().min(1),
  duration_seconds: z.number(),
  rate: z.number(),
  billing_type: z.enum(["hourly", "fixed"]),
  payment_status: z.enum(["unpaid", "paid"]),
  jira_worklog_id: optionalText,
  created_at: z.string().optional(),
});

export const ExportInvoiceSchema = z.object({
  id: z.string().min(1),
  client_id: z.string().min(1),
  invoice_number: z.string().min(1),
  subtotal: z.number(),
  tax_rate: z.number(),
  tax_amount: z.number(),
  total: z.number(),
  currency: z.string().min(1),
  status: z.enum(["draft", "sent", "paid", "overdue"]),
  due_date: optionalText,
  sent_at: optionalText,
  paid_at: optionalText,
  notes: optionalText,
  created_at: z.string().optional(),
});

export const ExportInvoiceItemSchema = z.object({
  id: z.string().min(1),
  invoice_id: z.string().min(1),
  session_id: z.string().nullable().optional(),
  description: z.string(),
  quantity: z.number(),
  rate: z.number(),
  amount: z.number(),
});

export const ExportActivitySchema = z.object({
  id: z.string().min(1),
  client_id: z.string().nullable().optional(),
  type: z.enum(["call", "email", "meeting", "note", "payment"]),
  description: z.string(),
  created_at: z.string().min(1),
});

export const ExportDocumentSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.number().int(),
  exported_at: z.string().optional(),
  settings: ExportSettingsSchema.nullable().optional(),
  clients: z.array(ExportClientSchema).default([]),
  projects: z.array(ExportProjectSchema).default([]),
  tasks: z.array(ExportTaskSchema).default([]),
  sessions: z.array(ExportSessionSchema).default([]),
  invoices: z.array(ExportInvoiceSchema).default([]),
  invoice_items: z.array(ExportInvoiceItemSchema).default([]),
  activities: z.array(ExportActivitySchema).default([]),
});

export const ImportRequestSchema = z.object({
  mode: z.enum(["merge", "replace"]),
  document: ExportDocumentSchema,
});

export type ExportSettings = z.infer<typeof ExportSettingsSchema>;
export type ExportClient = z.infer<typeof ExportClientSchema>;
export type ExportProject = z.infer<typeof ExportProjectSchema>;
export type ExportTask = z.infer<typeof ExportTaskSchema>;
export type ExportSession = z.infer<typeof ExportSessionSchema>;
export type ExportInvoice = z.infer<typeof ExportInvoiceSchema>;
export type ExportInvoiceItem = z.infer<typeof ExportInvoiceItemSchema>;
export type ExportActivity = z.infer<typeof ExportActivitySchema>;
export type ExportDocument = z.infer<typeof ExportDocumentSchema>;

// ── Match keys ───────────────────────────────────────────────────────────────
// A merge has to decide "is this record already here?". The key is the record's
// own identity, not its id: ids change when a file travels between accounts,
// but a client's name and a session's start and length stay the same.

/** A client is the same client when it carries the same name. */
export function clientKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/** A project is the same project when it belongs to the same client and
 *  carries the same name. */
export function projectKey(clientId: string, name: string): string {
  return `${clientId}\u0000${name.trim().toLocaleLowerCase()}`;
}

/** A task is the same task when it sits in the same project and carries the
 *  same title — the same rule the CSV import uses. */
export { taskLookupKey as taskKey };

/** A session is the same session when it starts at the same moment, lasts the
 *  same number of seconds and carries the same label. */
export function sessionKey(startedAt: string, durationSeconds: number, name: string): string {
  return `${startedAt}\u0000${durationSeconds}\u0000${name.trim()}`;
}

/** An invoice is the same invoice when it carries the same number. */
export function invoiceKey(invoiceNumber: string): string {
  return invoiceNumber.trim().toLocaleLowerCase();
}

/** A line item is the same line item when its invoice, its session and its
 *  description agree. */
export function invoiceItemKey(
  invoiceId: string,
  sessionId: string | null,
  description: string,
): string {
  return `${invoiceId}\u0000${sessionId ?? ""}\u0000${description.trim().toLocaleLowerCase()}`;
}

/** An activity is the same activity when it belongs to the same client, has
 *  the same type and the same text. */
export function activityKey(
  clientId: string | null,
  type: string,
  description: string,
  createdAt: string,
): string {
  return `${clientId ?? ""}\u0000${type}\u0000${description.trim().toLocaleLowerCase()}\u0000${createdAt}`;
}

// ── What an import did ───────────────────────────────────────────────────────

/** The outcome of one import — what was written, what was left alone. */
export interface ImportOutcome {
  mode: ImportMode;
  created: {
    clients: number;
    projects: number;
    tasks: number;
    sessions: number;
    invoices: number;
    invoiceItems: number;
    activities: number;
  };
  /** Records the file held that were not written — either an equivalent record
   *  was already there, or a relation the file pointed at was missing. */
  skipped: number;
  /** Records deleted before the import (replace mode only). */
  removed: number;
}

/** Everything an import wrote, counted together. */
export function totalCreated(outcome: ImportOutcome): number {
  const c = outcome.created;
  return (
    c.clients +
    c.projects +
    c.tasks +
    c.sessions +
    c.invoices +
    c.invoiceItems +
    c.activities
  );
}

// ── Reading a file ───────────────────────────────────────────────────────────

/** Why a file was not accepted. The UI turns these into its own words. */
export type ParseFailure = "not_json" | "not_logr_export" | "unsupported_version" | "invalid";

export type ParseResult =
  | { ok: true; document: ExportDocument }
  | { ok: false; reason: ParseFailure };

/** Reads an uploaded file. The file is only accepted when it is JSON, carries
 *  the Logr marker and a version this build understands. */
export function parseExportDocument(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not_json" };
  }
  if (typeof raw !== "object" || raw === null) return { ok: false, reason: "not_logr_export" };

  const marker = raw as { format?: unknown; version?: unknown };
  if (marker.format !== EXPORT_FORMAT) return { ok: false, reason: "not_logr_export" };
  if (typeof marker.version !== "number") return { ok: false, reason: "unsupported_version" };
  if (marker.version > EXPORT_VERSION) return { ok: false, reason: "unsupported_version" };

  const parsed = ExportDocumentSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  return { ok: true, document: parsed.data };
}

// ── Summary ──────────────────────────────────────────────────────────────────

export interface ExportSummary {
  clients: number;
  projects: number;
  tasks: number;
  sessions: number;
  invoices: number;
  invoiceItems: number;
  activities: number;
  /** Everything the file holds, counted together. */
  total: number;
  /** When the file was written, if it says. */
  exportedAt: string | null;
}

/** What a file holds — shown before the import runs, so nobody imports a file
 *  they meant to keep to themselves without seeing what is in it. */
export function summarizeDocument(document: ExportDocument): ExportSummary {
  const clients = document.clients.length;
  const projects = document.projects.length;
  const tasks = document.tasks.length;
  const sessions = document.sessions.length;
  const invoices = document.invoices.length;
  const invoiceItems = document.invoice_items.length;
  const activities = document.activities.length;
  return {
    clients,
    projects,
    tasks,
    sessions,
    invoices,
    invoiceItems,
    activities,
    total: clients + projects + tasks + sessions + invoices + invoiceItems + activities,
    exportedAt: document.exported_at ?? null,
  };
}
