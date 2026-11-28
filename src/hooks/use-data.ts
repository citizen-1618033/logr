import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/contexts/auth-context";
import { useTimer } from "@/hooks/use-timer";
import {
  settingsApi, clientsApi, projectsApi, sessionsApi,
  invoicesApi, invoiceItemsApi, activitiesApi, tasksApi,
} from "@/actions";
import { moveTask, type TaskMoveResult } from "@/domain/task-board";
import type {
  UserSettings, Client, Project, Session, Invoice, InvoiceItem,
  Activity, Task,
  ClientInsert, ClientUpdate, ProjectInsert, ProjectUpdate,
  SessionInsert, SessionUpdate, InvoiceInsert, InvoiceUpdate,
  InvoiceItemInsert, ActivityInsert, UserSettingsUpdate,
  TaskInsert, TaskUpdate, TaskStatus,
} from "@/types/database";

export function useData() {
  const { user } = useAuth();
  const userId = user?.id || "";

  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoiceItems, setInvoiceItems] = useState<Map<string, InvoiceItem[]>>(new Map());
  const [billedSessionIds, setBilledSessionIds] = useState<Set<string>>(new Set());
  const [activities, setActivities] = useState<Activity[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // ── Load all data ──
  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [s, cl, pr, se, inv, billed, act, tk] = await Promise.all([
        settingsApi.get(),
        clientsApi.list(),
        projectsApi.list(),
        sessionsApi.list(),
        invoicesApi.list(),
        invoiceItemsApi.listBilledSessionIds(),
        activitiesApi.list(),
        tasksApi.list(),
      ]);
      setSettings(s);
      setClients(cl);
      setProjects(pr);
      setSessions(se);
      setInvoices(inv);
      setBilledSessionIds(new Set(billed));
      setActivities(act);
      setTasks(tk);
    } catch (err) {
      console.error("Failed to load data:", err);
      setLoadError(err instanceof Error ? err.message : "An unexpected error occurred.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    // Fetch-on-mount and on user change. `load` syncs loading/error state —
    // a legitimate external-data sync, not a render-driven cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const reload = useCallback(() => { void load(); }, [load]);

  // ── Settings ──
  const updateSettings = useCallback(async (data: UserSettingsUpdate) => {
    const updated = await settingsApi.upsert(userId, data);
    setSettings(updated);
    return updated;
  }, [userId]);

  // ── Clients ──
  const addClient = useCallback(async (data: Omit<ClientInsert, "user_id">) => {
    const created = await clientsApi.create({ ...data, user_id: userId });
    setClients((prev) => [created, ...prev]);
    return created;
  }, [userId]);

  const updateClient = useCallback(async (id: string, data: ClientUpdate) => {
    const updated = await clientsApi.update(id, data);
    setClients((prev) => prev.map((c) => (c.id === id ? updated : c)));
    return updated;
  }, []);

  const deleteClient = useCallback(async (id: string) => {
    await clientsApi.delete(id);
    setClients((prev) => prev.filter((c) => c.id !== id));
  }, []);

  // ── Projects ──
  const addProject = useCallback(async (data: Omit<ProjectInsert, "user_id">) => {
    const created = await projectsApi.create({ ...data, user_id: userId });
    setProjects((prev) => [created, ...prev]);
    return created;
  }, [userId]);

  const updateProject = useCallback(async (id: string, data: ProjectUpdate) => {
    const updated = await projectsApi.update(id, data);
    setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
    return updated;
  }, []);

  const deleteProject = useCallback(async (id: string) => {
    await projectsApi.delete(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
  }, []);

  // ── Sessions (time entries) ──
  const addSession = useCallback(async (data: Omit<SessionInsert, "user_id">) => {
    const created = await sessionsApi.create({ ...data, user_id: userId });
    setSessions((prev) => [created, ...prev]);
    return created;
  }, [userId]);

  const addSessionsBulk = useCallback(async (rows: Omit<SessionInsert, "user_id">[]) => {
    const withUser = rows.map((r) => ({ ...r, user_id: userId }));
    const created = await sessionsApi.createMany(withUser);
    // Prepend the created rows to local state so widgets update immediately
    // without requiring a full reload (which would re-fetch all tables).
    setSessions((prev) => [...created, ...prev]);
    return created;
  }, [userId]);

  const updateSession = useCallback(async (id: string, data: SessionUpdate) => {
    const updated = await sessionsApi.update(id, data);
    setSessions((prev) => prev.map((s) => (s.id === id ? updated : s)));
    return updated;
  }, []);

  const deleteSession = useCallback(async (id: string) => {
    await sessionsApi.delete(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  }, []);

  // ── Invoices ──
  const addInvoice = useCallback(async (data: Omit<InvoiceInsert, "user_id">, items: Omit<InvoiceItemInsert, "invoice_id">[]) => {
    const created = await invoicesApi.create({ ...data, user_id: userId });
    if (items.length > 0) {
      const createdItems = await invoiceItemsApi.createMany(
        items.map((i) => ({ ...i, invoice_id: created.id }))
      );
      setInvoiceItems((prev) => new Map(prev).set(created.id, createdItems));
      // Mark the just-billed sessions so they drop out of "unbilled" lists.
      setBilledSessionIds((prev) => {
        const next = new Set(prev);
        for (const i of createdItems) if (i.session_id) next.add(i.session_id);
        return next;
      });
    }
    setInvoices((prev) => [created, ...prev]);
    return created;
  }, [userId]);

  const updateInvoice = useCallback(async (id: string, data: InvoiceUpdate) => {
    const updated = await invoicesApi.update(id, data);
    setInvoices((prev) => prev.map((i) => (i.id === id ? updated : i)));
    return updated;
  }, []);

  const updateInvoiceWithItems = useCallback(async (id: string, data: InvoiceUpdate, items: Omit<InvoiceItemInsert, "invoice_id">[]) => {
    const updated = await invoicesApi.update(id, data);
    await invoiceItemsApi.deleteByInvoice(id);
    const createdItems = items.length > 0
      ? await invoiceItemsApi.createMany(items.map((i) => ({ ...i, invoice_id: id })))
      : [];
    setInvoices((prev) => prev.map((i) => (i.id === id ? updated : i)));
    setInvoiceItems((prev) => new Map(prev).set(id, createdItems));
    return updated;
  }, []);

  const deleteInvoice = useCallback(async (id: string) => {
    const items = invoiceItems.get(id);
    await invoicesApi.delete(id);
    setInvoices((prev) => prev.filter((i) => i.id !== id));
    setInvoiceItems((prev) => { const m = new Map(prev); m.delete(id); return m; });
    // Release the invoice's sessions back into "unbilled" (when we have the items cached).
    if (items?.length) {
      setBilledSessionIds((prev) => {
        const next = new Set(prev);
        for (const i of items) if (i.session_id) next.delete(i.session_id);
        return next;
      });
    }
  }, [invoiceItems]);

  const getInvoiceItems = useCallback(async (invoiceId: string) => {
    const cached = invoiceItems.get(invoiceId);
    if (cached) return cached;
    const items = await invoiceItemsApi.listByInvoice(invoiceId);
    setInvoiceItems((prev) => new Map(prev).set(invoiceId, items));
    return items;
  }, [invoiceItems]);

  // ── Activities ──
  const addActivity = useCallback(async (data: Omit<ActivityInsert, "user_id">) => {
    const created = await activitiesApi.create({ ...data, user_id: userId });
    setActivities((prev) => [created, ...prev]);
    return created;
  }, [userId]);

  const deleteActivity = useCallback(async (id: string) => {
    await activitiesApi.delete(id);
    setActivities((prev) => prev.filter((a) => a.id !== id));
  }, []);
  // ── Tasks ──
  const addTask = useCallback(async (data: Omit<TaskInsert, "user_id">) => {
    const created = await tasksApi.create({ ...data, user_id: userId });
    setTasks((prev) => [created, ...prev]);
    return created;
  }, [userId]);

  const updateTask = useCallback(async (id: string, data: TaskUpdate) => {
    const updated = await tasksApi.update(id, data);
    setTasks((prev) => prev.map((t) => (t.id === id ? updated : t)));
    return updated;
  }, []);

  const deleteTask = useCallback(async (id: string) => {
    await tasksApi.delete(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    // The action unlinks the sessions server-side; drop the link here too so
    // the UI never shows a task that no longer exists.
    setSessions((prev) =>
      prev.map((s) => (s.task_id === id ? { ...s, task_id: null } : s)),
    );
  }, []);

  /** Apply a board move: the task lands in another column or at another
   *  position, the tasks around it shift, and every change is persisted.
   *  The local list is patched first so the board responds instantly; a
   *  failed save puts the list back. Deliberately different from the
   *  await-then-patch pattern the rest of the app uses — a move that waits
   *  for the round trip visibly lags behind the pointer. */
  const moveTasks = useCallback(
    async (taskId: string, toStatus: TaskStatus, toIndex: number): Promise<TaskMoveResult> => {
      const previous = tasks;
      const { tasks: next, updates } = moveTask(previous, taskId, toStatus, toIndex);
      setTasks(next);
      try {
        for (const update of updates) {
          await tasksApi.update(update.id, { status: update.status, position: update.position });
        }
      } catch (err) {
        setTasks(previous);
        throw err;
      }
      return { tasks: next, updates };
    },
    [tasks],
  );

  // ── Lookups ──

  const getProjectById = useCallback((id: string | null) => projects.find((p) => p.id === id), [projects]);
  const getClientById = useCallback((id: string | null) => clients.find((c) => c.id === id), [clients]);
  const getActivitiesByClient = useCallback((id: string | null) => activities.filter((a) => a.client_id === id), [activities]);
  const getTaskById = useCallback((id: string | null) => tasks.find((t) => t.id === id), [tasks]);
  const getTasksByProject = useCallback(
    (id: string | null) => tasks.filter((t) => (t.project_id ?? null) === id),
    [tasks],
  );

  // ── Timer (persisted to localStorage so it survives reloads) ──
  const timer = useTimer();

  return {
    loading, loadError, reload, userId,
    settings, updateSettings,
    clients, addClient, updateClient, deleteClient, getClientById,
    projects, addProject, updateProject, deleteProject, getProjectById,
    sessions, addSession, addSessionsBulk, updateSession, deleteSession,
    invoices, addInvoice, updateInvoice, updateInvoiceWithItems, deleteInvoice, getInvoiceItems, billedSessionIds,
    activities, addActivity, deleteActivity, getActivitiesByClient,
    tasks, addTask, updateTask, deleteTask, moveTasks, getTaskById, getTasksByProject,
    ...timer,
  };
}
