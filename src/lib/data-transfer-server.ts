// The PocketBase side of the data transfer: reading a user's data into an
// export file, and writing an export file back into an account.
//
// Imports never reuse the ids a file carries — a file travels between
// accounts, and an id belongs to exactly one record in one collection. Every
// record is created fresh and the relations are rewritten to point at the new
// records, so the same file can be imported twice, into two accounts, without
// either import touching the other.

import type PocketBase from "pocketbase";
import type { RecordModel } from "pocketbase";
import { getAuthedPb } from "@/lib/pocketbase-server";
import { filterValue } from "@/lib/pocketbase";
import {
  toActivityRow,
  toClientRow,
  toInvoiceItemRow,
  toInvoiceRow,
  toProjectRow,
  toSessionRow,
  toTaskRow,
  toUserSettingsRow,
} from "@/lib/pocketbase-mappers";
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  activityKey,
  clientKey,
  invoiceItemKey,
  invoiceKey,
  projectKey,
  sessionKey,
  taskKey,
  type ExportActivity,
  type ExportClient,
  type ExportDocument,
  type ExportInvoice,
  type ExportInvoiceItem,
  type ExportProject,
  type ExportSession,
  type ExportSettings,
  type ExportTask,
  type ImportMode,
  type ImportOutcome,
} from "@/domain/data-transfer";

/** Bulk creates go out in chunks so one import never becomes a single huge burst. */
const BULK_CHUNK = 100;

export type { ImportOutcome };

// ── Export ───────────────────────────────────────────────────────────────────

/** Everything the signed-in user owns, as a portable document. */
export async function buildExportDocument(): Promise<ExportDocument> {
  const { pb, userId } = await getAuthedPb();
  const owned = `user = "${filterValue(userId)}"`;

  const [clients, projects, tasks, sessions, invoices, items, activities, settings] =
    await Promise.all([
      pb.collection("clients").getFullList({ filter: owned }),
      pb.collection("projects").getFullList({ filter: owned }),
      pb.collection("tasks").getFullList({ filter: owned }),
      pb.collection("sessions").getFullList({ filter: owned }),
      pb.collection("invoices").getFullList({ filter: owned }),
      pb.collection("invoice_items").getFullList({ filter: `invoice.user = "${filterValue(userId)}"` }),
      pb.collection("activities").getFullList({ filter: owned }),
      pb.collection("user_settings").getFullList({ filter: owned }),
    ]);

  const settingsRow = settings[0];
  const settingsOut = settingsRow ? toUserSettingsRow(settingsRow) : null;

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: new Date().toISOString(),
    settings: settingsOut
      ? {
          full_name: settingsOut.full_name,
          company: settingsOut.company,
          email: settingsOut.email,
          phone: settingsOut.phone,
          address: settingsOut.address,
          default_currency: settingsOut.default_currency,
          default_rate: settingsOut.default_rate,
          logo_url: settingsOut.logo_url,
          weekly_goal_hours: settingsOut.weekly_goal_hours,
        }
      : null,
    clients: clients.map((r) => {
      const c = toClientRow(r);
      return {
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        company: c.company,
        address: c.address,
        country: c.country,
        website: c.website,
        tags: c.tags,
        notes: c.notes,
        client_type: c.client_type,
        salary_amount: c.salary_amount,
        salary_period: c.salary_period,
        created_at: c.created_at,
      };
    }),
    projects: projects.map((r) => {
      const p = toProjectRow(r);
      return {
        id: p.id,
        client_id: p.client_id,
        name: p.name,
        billing_type: p.billing_type,
        rate: p.rate,
        fixed_budget: p.fixed_budget,
        status: p.status,
        jira_avatar_url: p.jira_avatar_url,
        created_at: p.created_at,
      };
    }),
    tasks: tasks.map((r) => {
      const t = toTaskRow(r);
      return {
        id: t.id,
        project_id: t.project_id,
        name: t.name,
        description: t.description,
        status: t.status,
        priority: t.priority,
        estimate_minutes: t.estimate_minutes,
        due_date: t.due_date,
        position: t.position,
        created_at: t.created_at,
      };
    }),
    sessions: sessions.map((r) => {
      const s = toSessionRow(r);
      return {
        id: s.id,
        client_id: s.client_id,
        project_id: s.project_id,
        task_id: s.task_id,
        name: s.name,
        notes: s.notes,
        tags: s.tags,
        started_at: s.started_at,
        duration_seconds: s.duration_seconds,
        rate: s.rate,
        billing_type: s.billing_type,
        payment_status: s.payment_status,
        jira_worklog_id: s.jira_worklog_id,
        created_at: s.created_at,
      };
    }),
    invoices: invoices.map((r) => {
      const i = toInvoiceRow(r);
      return {
        id: i.id,
        client_id: i.client_id,
        invoice_number: i.invoice_number,
        subtotal: i.subtotal,
        tax_rate: i.tax_rate,
        tax_amount: i.tax_amount,
        total: i.total,
        currency: i.currency,
        status: i.status,
        due_date: i.due_date,
        sent_at: i.sent_at,
        paid_at: i.paid_at,
        notes: i.notes,
        created_at: i.created_at,
      };
    }),
    invoice_items: items.map((r) => {
      const it = toInvoiceItemRow(r);
      return {
        id: it.id,
        invoice_id: it.invoice_id,
        session_id: it.session_id,
        description: it.description,
        quantity: it.quantity,
        rate: it.rate,
        amount: it.amount,
      };
    }),
    activities: activities.map((r) => {
      const a = toActivityRow(r);
      return {
        id: a.id,
        client_id: a.client_id,
        type: a.type,
        description: a.description,
        created_at: a.created_at,
      };
    }),
  };
}

// ── Import ───────────────────────────────────────────────────────────────────

/** A record waiting to be written, with the key it is matched by. */
interface Pending {
  sourceId: string;
  key: string;
  payload: Record<string, unknown>;
}

/**
 * Writes the pending records and returns where each source id ended up.
 *
 * A record whose key is already taken is not written: the file's record joins
 * the one that is already there, and the map points at it. That is what makes
 * a second import of the same file a no-op instead of a duplicate.
 */
async function resolveEntities(
  pb: PocketBase,
  collection: string,
  pending: Pending[],
  byKey: Map<string, string>,
): Promise<{ ids: Map<string, string>; created: number; matched: number }> {
  const ids = new Map<string, string>();
  const toCreate: Pending[] = [];
  let matched = 0;

  for (const item of pending) {
    const hit = byKey.get(item.key);
    if (hit) {
      ids.set(item.sourceId, hit);
      matched++;
      continue;
    }
    toCreate.push(item);
  }

  const created = await createMany(pb, collection, toCreate.map((item) => item.payload));
  toCreate.forEach((item, index) => {
    const id = created[index].id;
    ids.set(item.sourceId, id);
    byKey.set(item.key, id);
  });
  return { ids, created: toCreate.length, matched };
}

async function createMany(
  pb: PocketBase,
  collection: string,
  payloads: Record<string, unknown>[],
): Promise<RecordModel[]> {
  const created: RecordModel[] = [];
  for (let i = 0; i < payloads.length; i += BULK_CHUNK) {
    const chunk = payloads.slice(i, i + BULK_CHUNK);
    const records = await Promise.all(
      chunk.map((payload) => pb.collection(collection).create(payload)),
    );
    created.push(...records);
  }
  return created;
}

/** Drops the user's own records. Children go first — a client takes its
 *  activities with it, and an invoice takes its line items. */
async function wipeUserData(pb: PocketBase, userId: string): Promise<number> {
  const owned = `user = "${filterValue(userId)}"`;
  const [items, sessions, invoices, tasks, activities, projects, clients] = await Promise.all([
    pb.collection("invoice_items").getFullList({ filter: `invoice.user = "${filterValue(userId)}"`, fields: "id" }),
    pb.collection("sessions").getFullList({ filter: owned, fields: "id" }),
    pb.collection("invoices").getFullList({ filter: owned, fields: "id" }),
    pb.collection("tasks").getFullList({ filter: owned, fields: "id" }),
    pb.collection("activities").getFullList({ filter: owned, fields: "id" }),
    pb.collection("projects").getFullList({ filter: owned, fields: "id" }),
    pb.collection("clients").getFullList({ filter: owned, fields: "id" }),
  ]);

  let removed = 0;
  const kill = async (collection: string, ids: string[]) => {
    for (const id of ids) {
      try {
        await pb.collection(collection).delete(id);
        removed++;
      } catch {
        // Already gone — a cascade removed it before we got there.
      }
    }
  };

  await kill("invoice_items", items.map((r) => r.id));
  await kill("sessions", sessions.map((r) => r.id));
  await kill("invoices", invoices.map((r) => r.id));
  await kill("tasks", tasks.map((r) => r.id));
  await kill("activities", activities.map((r) => r.id));
  await kill("projects", projects.map((r) => r.id));
  await kill("clients", clients.map((r) => r.id));

  return removed;
}

/** Reads the account's current records so a merge can recognise them. */
async function loadExisting(pb: PocketBase, userId: string) {
  const owned = `user = "${filterValue(userId)}"`;
  const [clients, projects, tasks, sessions, invoices, items, activities] = await Promise.all([
    pb.collection("clients").getFullList({ filter: owned }),
    pb.collection("projects").getFullList({ filter: owned }),
    pb.collection("tasks").getFullList({ filter: owned }),
    pb.collection("sessions").getFullList({ filter: owned }),
    pb.collection("invoices").getFullList({ filter: owned }),
    pb.collection("invoice_items").getFullList({ filter: `invoice.user = "${filterValue(userId)}"` }),
    pb.collection("activities").getFullList({ filter: owned }),
  ]);
  return {
    clients: clients.map(toClientRow),
    projects: projects.map(toProjectRow),
    tasks: tasks.map(toTaskRow),
    sessions: sessions.map(toSessionRow),
    invoices: invoices.map(toInvoiceRow),
    items: items.map(toInvoiceItemRow),
    activities: activities.map(toActivityRow),
  };
}

// ── Payloads ─────────────────────────────────────────────────────────────────
// A payload never carries a null: PocketBase reads an absent optional field as
// empty, which is exactly what a null means here.

function withoutNulls(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== null && value !== undefined),
  );
}

function clientPayload(userId: string, c: ExportClient): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    name: c.name,
    email: c.email,
    phone: c.phone,
    company: c.company,
    address: c.address,
    country: c.country,
    website: c.website,
    tags: c.tags ?? [],
    notes: c.notes,
    client_type: c.client_type ?? "client",
    salary_amount: c.salary_amount,
    salary_period: c.salary_period,
    original_created_at: c.created_at,
  });
}

function projectPayload(
  userId: string,
  p: ExportProject,
  clientId: string,
): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    client: clientId,
    name: p.name,
    billing_type: p.billing_type,
    rate: p.rate,
    fixed_budget: p.fixed_budget,
    status: p.status,
    jira_avatar_url: p.jira_avatar_url,
    original_created_at: p.created_at,
  });
}

function taskPayload(userId: string, t: ExportTask, projectId: string | null): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    project: projectId ?? "",
    name: t.name,
    description: t.description,
    status: t.status,
    priority: t.priority,
    estimate_minutes: t.estimate_minutes,
    due_date: t.due_date,
    position: t.position,
  });
}

function sessionPayload(
  userId: string,
  s: ExportSession,
  clientId: string | null,
  projectId: string | null,
  taskId: string | null,
): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    client: clientId ?? "",
    project: projectId ?? "",
    task: taskId ?? "",
    name: s.name,
    notes: s.notes,
    tags: s.tags ?? [],
    started_at: s.started_at,
    duration_seconds: s.duration_seconds,
    rate: s.rate,
    billing_type: s.billing_type,
    payment_status: s.payment_status,
    jira_worklog_id: s.jira_worklog_id,
    original_created_at: s.created_at,
  });
}

function invoicePayload(userId: string, i: ExportInvoice, clientId: string): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    client: clientId,
    invoice_number: i.invoice_number,
    subtotal: i.subtotal,
    tax_rate: i.tax_rate,
    tax_amount: i.tax_amount,
    total: i.total,
    currency: i.currency,
    status: i.status,
    due_date: i.due_date,
    sent_at: i.sent_at,
    paid_at: i.paid_at,
    notes: i.notes,
    original_created_at: i.created_at,
  });
}

function invoiceItemPayload(
  item: ExportInvoiceItem,
  invoiceId: string,
  sessionId: string | null,
): Record<string, unknown> {
  return withoutNulls({
    invoice: invoiceId,
    session: sessionId ?? "",
    description: item.description,
    quantity: item.quantity,
    rate: item.rate,
    amount: item.amount,
  });
}

function activityPayload(
  userId: string,
  a: ExportActivity,
  clientId: string | null,
): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    client: clientId ?? "",
    type: a.type,
    description: a.description,
    original_created_at: a.created_at,
  });
}

function settingsPayload(userId: string, s: ExportSettings): Record<string, unknown> {
  return withoutNulls({
    user: userId,
    full_name: s.full_name,
    company: s.company,
    email: s.email,
    phone: s.phone,
    address: s.address,
    default_currency: s.default_currency,
    default_rate: s.default_rate,
    logo_url: s.logo_url,
    weekly_goal_hours: s.weekly_goal_hours,
  });
}

/**
 * Writes the file's profile settings.
 *
 * A replace restores the account as the file describes it, settings included.
 * A merge leaves the account's own settings alone — the person signing in has
 * a name and a rate of their own — but fills them in when the account has
 * none yet, which is the case for a fresh account taking over a file.
 */
async function applySettings(
  pb: PocketBase,
  userId: string,
  settings: ExportSettings | null | undefined,
  mode: ImportMode,
): Promise<void> {
  if (!settings) return;

  const current = await pb
    .collection("user_settings")
    .getFullList({ filter: `user = "${filterValue(userId)}"`, fields: "id" });

  const payload = settingsPayload(userId, settings);
  if (current[0]) {
    // The account has settings of its own — only a replace may overwrite them.
    if (mode === "replace") await pb.collection("user_settings").update(current[0].id, payload);
    return;
  }
  await pb.collection("user_settings").create(payload);
}

/** Writes a document into the signed-in user's account. */
export async function applyImportDocument(
  document: ExportDocument,
  mode: ImportMode,
): Promise<ImportOutcome> {
  const { pb, userId } = await getAuthedPb();

  const removed = mode === "replace" ? await wipeUserData(pb, userId) : 0;
  const existing = await loadExisting(pb, userId);
  await applySettings(pb, userId, document.settings, mode);

  // The keys of everything the account holds. Records the import writes join
  // these maps, so a second run of the same file recognises its own output.
  const clientKeys = new Map(existing.clients.map((c) => [clientKey(c.name), c.id]));
  const projectKeys = new Map(
    existing.projects.map((p) => [projectKey(p.client_id, p.name), p.id]),
  );
  const taskKeys = new Map(existing.tasks.map((t) => [taskKey(t.project_id, t.name), t.id]));
  const sessionKeys = new Map(
    existing.sessions.map((s) => [sessionKey(s.started_at, s.duration_seconds, s.name), s.id]),
  );
  const invoiceKeys = new Map(existing.invoices.map((i) => [invoiceKey(i.invoice_number), i.id]));
  const itemKeys = new Map(
    existing.items.map((it) => [invoiceItemKey(it.invoice_id, it.session_id, it.description), it.id]),
  );
  const activityKeys = new Map(
    existing.activities.map((a) => [
      activityKey(a.client_id, a.type, a.description, a.created_at),
      a.id,
    ]),
  );

  let skipped = 0;

  // ── Clients ──
  const clients = await resolveEntities(
    pb,
    "clients",
    document.clients.map((c) => ({
      sourceId: c.id,
      key: clientKey(c.name),
      payload: clientPayload(userId, c),
    })),
    clientKeys,
  );
  const clientIds = clients.ids;

  // ── Projects ──
  const projectPending: Pending[] = [];
  for (const p of document.projects) {
    const clientId = clientIds.get(p.client_id);
    if (!clientId) {
      // The file's client is not here — the project has nowhere to live.
      skipped++;
      continue;
    }
    projectPending.push({
      sourceId: p.id,
      key: projectKey(clientId, p.name),
      payload: projectPayload(userId, p, clientId),
    });
  }
  const projects = await resolveEntities(pb, "projects", projectPending, projectKeys);
  const projectIds = projects.ids;

  // ── Tasks ──
  const taskPending: Pending[] = [];
  for (const t of document.tasks) {
    const projectId = t.project_id ? projectIds.get(t.project_id) ?? null : null;
    if (t.project_id && !projectIds.has(t.project_id)) skipped++;
    taskPending.push({
      sourceId: t.id,
      key: taskKey(projectId, t.name),
      payload: taskPayload(userId, t, projectId),
    });
  }
  const tasks = await resolveEntities(pb, "tasks", taskPending, taskKeys);
  const taskIds = tasks.ids;

  // ── Sessions ──
  const sessionPending: Pending[] = [];
  for (const s of document.sessions) {
    const clientId = s.client_id ? clientIds.get(s.client_id) ?? null : null;
    const projectId = s.project_id ? projectIds.get(s.project_id) ?? null : null;
    const taskId = s.task_id ? taskIds.get(s.task_id) ?? null : null;
    sessionPending.push({
      sourceId: s.id,
      key: sessionKey(s.started_at, s.duration_seconds, s.name),
      payload: sessionPayload(userId, s, clientId, projectId, taskId),
    });
  }
  const sessions = await resolveEntities(pb, "sessions", sessionPending, sessionKeys);
  const sessionIds = sessions.ids;

  // ── Invoices ──
  const invoicePending: Pending[] = [];
  for (const i of document.invoices) {
    const clientId = clientIds.get(i.client_id);
    if (!clientId) {
      skipped++;
      continue;
    }
    invoicePending.push({
      sourceId: i.id,
      key: invoiceKey(i.invoice_number),
      payload: invoicePayload(userId, i, clientId),
    });
  }
  const invoices = await resolveEntities(pb, "invoices", invoicePending, invoiceKeys);
  const invoiceIds = invoices.ids;

  // ── Invoice items ──
  const itemPending: Pending[] = [];
  for (const it of document.invoice_items) {
    const invoiceId = invoiceIds.get(it.invoice_id);
    if (!invoiceId) {
      skipped++;
      continue;
    }
    const sessionId = it.session_id ? sessionIds.get(it.session_id) ?? null : null;
    itemPending.push({
      sourceId: it.id,
      key: invoiceItemKey(invoiceId, sessionId, it.description),
      payload: invoiceItemPayload(it, invoiceId, sessionId),
    });
  }
  const items = await resolveEntities(pb, "invoice_items", itemPending, itemKeys);

  // ── Activities ──
  const activityPending: Pending[] = [];
  for (const a of document.activities) {
    const clientId = a.client_id ? clientIds.get(a.client_id) ?? null : null;
    activityPending.push({
      sourceId: a.id,
      key: activityKey(clientId, a.type, a.description, a.created_at),
      payload: activityPayload(userId, a, clientId),
    });
  }
  const activities = await resolveEntities(pb, "activities", activityPending, activityKeys);

  return {
    mode,
    created: {
      clients: clients.created,
      projects: projects.created,
      tasks: tasks.created,
      sessions: sessions.created,
      invoices: invoices.created,
      invoiceItems: items.created,
      activities: activities.created,
    },
    skipped:
      skipped +
      clients.matched +
      projects.matched +
      tasks.matched +
      sessions.matched +
      invoices.matched +
      items.matched +
      activities.matched,
    removed,
  };
}
