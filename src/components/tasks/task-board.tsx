"use client";

import { useCallback, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { TaskColumn } from "@/components/tasks/task-column";
import { TaskDialog } from "@/components/tasks/task-dialog";
import { useAppData } from "@/contexts/data-context";
import { useTracker } from "@/contexts/tracker-context";
import {
  TASK_STATUSES,
  groupTasksByStatus,
  trackedSecondsByTask,
  type ProjectFilter,
  type TaskSort,
} from "@/domain/task-board";
import { useT } from "@/i18n";
import { KanbanSquare } from "lucide-react";
import type { Task, TaskStatus } from "@/types/database";

const FILTER_ALL = "all";
const FILTER_NONE = "none";

/**
 * The board: five columns of tasks, a project filter, a search and a sort.
 * The filtering, ordering and tracked-time rollup all live in the domain
 * module — this only wires them to the UI.
 */
export function TaskBoard() {
  const { tasks, sessions, projects, loading, moveTasks, deleteTask } = useAppData();
  const tracker = useTracker();
  const { confirm } = useConfirm();
  const { toast } = useToast();
  const t = useT();

  const [filterValue, setFilterValue] = useState(FILTER_ALL);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<TaskSort>("position");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);

  // Board-wide lookups are built once per board render, never per card.
  const trackedByTask = useMemo(() => trackedSecondsByTask(sessions), [sessions]);
  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  const projectFilter = useMemo<ProjectFilter>(() => {
    if (filterValue === FILTER_ALL) return { kind: "all" };
    if (filterValue === FILTER_NONE) return { kind: "no_project" };
    return { kind: "project", projectId: filterValue };
  }, [filterValue]);

  const columns = useMemo(
    () => groupTasksByStatus(tasks, { project: projectFilter, search, sort }),
    [tasks, projectFilter, search, sort],
  );

  const handleMove = useCallback(
    async (task: Task, toStatus: TaskStatus, toIndex: number) => {
      try {
        await moveTasks(task.id, toStatus, toIndex);
      } catch {
        toast(t("tasks.moveFailed"), "error");
        return;
      }
      // The board drives the timer: a card in "In progress" is what the clock
      // runs on, and leaving the column stops and saves the session. When the
      // clock is already running, changing the task splits the run — the time
      // so far stays with the old task and the clock carries on.
      if (toStatus === "in_progress") {
        await tracker.setTaskId(task.id);
        if (!tracker.running) tracker.start();
      } else if (tracker.taskId === task.id && tracker.running) {
        await tracker.stop();
      }
    },
    [moveTasks, t, toast, tracker],
  );

  const handleDelete = useCallback(
    async (task: Task) => {
      const ok = await confirm({
        title: t("tasks.deleteTitle"),
        message: t("tasks.deleteMessage"),
        confirmLabel: t("common.delete"),
        destructive: true,
      });
      if (!ok) return;
      try {
        await deleteTask(task.id);
        toast(t("tasks.deleted"), "success");
      } catch {
        toast(t("tasks.deleteFailed"), "error");
      }
    },
    [confirm, deleteTask, t, toast],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-page">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-card px-6 py-3">
        <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-heading">{t("tasks.title")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("tasks.search")}
              aria-label={t("tasks.search")}
              className="w-[200px] pl-7"
            />
          </div>

          <Select value={filterValue} onValueChange={setFilterValue}>
            <SelectTrigger className="w-[180px]" aria-label={t("tasks.filterProject")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FILTER_ALL}>{t("tasks.allProjects")}</SelectItem>
              <SelectItem value={FILTER_NONE}>{t("tasks.noProject")}</SelectItem>
              {sortedProjects.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sort} onValueChange={(v) => setSort(v as TaskSort)}>
            <SelectTrigger className="w-[150px]" aria-label={t("tasks.sort")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="position">{t("tasks.sortPosition")}</SelectItem>
              <SelectItem value="priority">{t("tasks.sortPriority")}</SelectItem>
              <SelectItem value="due_date">{t("tasks.sortDueDate")}</SelectItem>
            </SelectContent>
          </Select>

          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {t("tasks.new")}
          </Button>
        </div>
      </div>

      {loading && tasks.length === 0 ? (
        <p className="px-6 py-8 text-center text-md text-muted-foreground">{t("common.loading")}</p>
      ) : tasks.length === 0 ? (
        <div className="px-6 py-8">
          <EmptyState
            icon={KanbanSquare}
            headline={t("tasks.empty")}
            action={<Button onClick={() => setCreating(true)}>{t("tasks.new")}</Button>}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-6 py-4">
          {TASK_STATUSES.map((status) => (
            <TaskColumn
              key={status}
              status={status}
              tasks={columns[status]}
              trackedByTask={trackedByTask}
              projectNames={projectNames}
              canReorder={sort === "position"}
              runningTaskId={tracker.taskId}
              onMove={handleMove}
              onEdit={setEditing}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      <TaskDialog open={creating} onClose={() => setCreating(false)} />
      <TaskDialog
        key={editing?.id ?? "edit"}
        open={editing !== null}
        onClose={() => setEditing(null)}
        task={editing ?? undefined}
      />
    </div>
  );
}
