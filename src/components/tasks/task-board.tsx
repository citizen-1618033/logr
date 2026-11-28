"use client";

import { useCallback, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { KanbanSquare, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { TaskColumn } from "@/components/tasks/task-column";
import { TaskCardContent } from "@/components/tasks/task-card";
import { TaskDialog } from "@/components/tasks/task-dialog";
import { useAppData } from "@/contexts/data-context";
import { useTracker } from "@/contexts/tracker-context";
import {
  TASK_STATUSES,
  dropPlacement,
  groupTasksByStatus,
  isColumnDroppableId,
  resolveStoredIndex,
  statusOfDroppableId,
  trackedSecondsByTask,
  type ProjectFilter,
  type TaskSort,
} from "@/domain/task-board";
import { useT } from "@/i18n";
import type { Task, TaskStatus } from "@/types/database";

const FILTER_ALL = "all";
const FILTER_NONE = "none";

/**
 * The board: five columns of tasks, a project filter, a search and a sort.
 * The filtering, ordering and tracked-time rollup all live in the domain
 * module — this only wires them to the UI.
 *
 * Cards are dragged with `@dnd-kit`: the card is lifted by its grip, the
 * copy under the pointer is the overlay and the card itself stays in its
 * column until it is dropped. The "Move to" menu on every card is the
 * documented primary path and stays in place (D15).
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

  // The card being dragged and the column it is over. Both change rarely —
  // the board must not re-render while a card is dragged around.
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<TaskStatus | null>(null);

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
    async (task: Task, toStatus: TaskStatus, visibleIndex: number) => {
      // The board shows a filtered slice of a column, so the index on screen
      // is not the index in the stored column — the domain module maps one
      // onto the other.
      const storedIndex = resolveStoredIndex(
        tasks, task.id, toStatus, visibleIndex, projectFilter, search,
      );
      try {
        await moveTasks(task.id, toStatus, storedIndex);
      } catch {
        toast(t("tasks.moveFailed"), "error");
        return;
      }
      // The board drives the timer: a card in "In progress" is what the clock
      // runs on, and leaving the column stops and saves the session. When the
      // clock is already running, changing the task splits the run — the time
      // so far stays with the old task and the clock carries on. A card that
      // only moved inside its own column changes nothing about the clock.
      if (task.status === toStatus) return;
      if (toStatus === "in_progress") {
        await tracker.setTaskId(task.id);
        if (!tracker.running) tracker.start();
      } else if (tracker.taskId === task.id && tracker.running) {
        await tracker.stop();
      }
    },
    [tasks, projectFilter, search, moveTasks, t, toast, tracker],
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

  // ── Drag & drop ──

  const sensors = useSensors(
    // A short distance, so a click on the grip is still a click.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const collisionDetection = useCallback<CollisionDetection>((args) => {
    // A keyboard drag has no pointer, so the closest droppable wins.
    if (!args.pointerCoordinates) return closestCenter(args);
    const hits = pointerWithin(args).filter((hit) => hit.id !== args.active.id);
    // A card under the pointer wins over the column the card sits in.
    const cards = hits.filter((hit) => !isColumnDroppableId(String(hit.id)));
    return cards.length > 0 ? cards : hits;
  }, []);

  /** The column a droppable id belongs to. */
  const columnOf = useCallback(
    (id: string): TaskStatus | null => {
      const status = statusOfDroppableId(id);
      if (status) return status;
      return TASK_STATUSES.find((s) => columns[s].some((task) => task.id === id)) ?? null;
    },
    [columns],
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveTaskId(String(event.active.id));
  }, []);

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      setOverStatus(event.over ? columnOf(String(event.over.id)) : null);
    },
    [columnOf],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveTaskId(null);
      setOverStatus(null);
      if (!event.over) return;
      const id = String(event.active.id);
      const task = tasks.find((t) => t.id === id);
      if (!task) return;
      const placement = dropPlacement(columns, id, String(event.over.id));
      if (!placement) return;
      void handleMove(task, placement.status, placement.visibleIndex);
    },
    [columns, tasks, handleMove],
  );

  const handleDragCancel = useCallback(() => {
    setActiveTaskId(null);
    setOverStatus(null);
  }, []);

  /** The name of whatever a card is dragged over — a column or a card. */
  const targetName = useCallback(
    (id: string) => {
      const status = statusOfDroppableId(id);
      if (status) return t(`tasks.${status}`);
      return tasks.find((task) => task.id === id)?.name ?? "";
    },
    [t, tasks],
  );

  const announcements = useMemo<Announcements>(
    () => ({
      onDragStart: ({ active }) =>
        t("tasks.dragPickup").replace("{name}", tasks.find((task) => task.id === String(active.id))?.name ?? ""),
      onDragOver: ({ active, over }) =>
        over
          ? t("tasks.dragOver")
              .replace("{name}", tasks.find((task) => task.id === String(active.id))?.name ?? "")
              .replace("{target}", targetName(String(over.id)))
          : undefined,
      onDragEnd: ({ active, over }) =>
        over
          ? t("tasks.dragDrop")
              .replace("{name}", tasks.find((task) => task.id === String(active.id))?.name ?? "")
              .replace("{target}", targetName(String(over.id)))
          : undefined,
      onDragCancel: ({ active }) =>
        t("tasks.dragCancel").replace("{name}", tasks.find((task) => task.id === String(active.id))?.name ?? ""),
    }),
    [t, tasks, targetName],
  );

  const activeTask = activeTaskId ? tasks.find((task) => task.id === activeTaskId) ?? null : null;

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
        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetection}
          accessibility={{
            announcements,
            screenReaderInstructions: { draggable: t("tasks.dragInstructions") },
          }}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-6 py-4">
            {TASK_STATUSES.map((status) => (
              <TaskColumn
                key={status}
                status={status}
                tasks={columns[status]}
                trackedByTask={trackedByTask}
                projectNames={projectNames}
                canReorder={sort === "position"}
                isDropTarget={overStatus === status}
                runningTaskId={tracker.taskId}
                onMove={handleMove}
                onEdit={setEditing}
                onDelete={handleDelete}
              />
            ))}
          </div>

          {/* The copy that follows the pointer. The card itself stays in its
              column until the drop, so the column keeps its shape. */}
          <DragOverlay>
            {activeTask ? (
              <TaskCardContent
                task={activeTask}
                projectName={activeTask.project_id ? (projectNames.get(activeTask.project_id) ?? null) : null}
                trackedSeconds={trackedByTask.get(activeTask.id) ?? 0}
                running={false}
              />
            ) : null}
          </DragOverlay>
        </DndContext>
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
