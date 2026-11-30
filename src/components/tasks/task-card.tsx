"use client";

import { useSortable } from "@dnd-kit/sortable";
import { Clock, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Markdown } from "@/components/shared/markdown";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTrackerClock } from "@/contexts/tracker-context";
import { TASK_STATUSES, estimateSeconds, isOverdue } from "@/domain/task-board";
import { useLang, useT } from "@/i18n";
import { fmtClock, fmtDurationCompact } from "@/lib/format";
import type { Task, TaskPriority, TaskStatus } from "@/types/database";

/** Priority reads as a coloured dot. The hues are the project's own palette
 *  so a dot sits next to the project chips without clashing. */
const PRIORITY_COLOR: Record<TaskPriority, string> = {
  urgent: "#e8604c",
  high: "#d98b1a",
  normal: "#8a8a8e",
  low: "#d4d4d8",
};

const PRIORITY_LABEL_KEY: Record<TaskPriority, string> = {
  urgent: "tasks.priorityUrgent",
  high: "tasks.priorityHigh",
  normal: "tasks.priorityNormal",
  low: "tasks.priorityLow",
};

/** The clock on the running card. A leaf on purpose: it reads the ticking
 *  seconds from their own context, so only this badge re-renders once a
 *  second — not the card, and not the board around it. */
function LiveTimerBadge() {
  const { seconds } = useTrackerClock();
  return (
    <span className="rounded-[5px] bg-[color-mix(in_srgb,var(--cal-accent)_12%,transparent)] px-1.5 py-px text-[11.5px] font-semibold text-(--cal-accent-strong) tnum">
      {fmtClock(seconds)}
    </span>
  );
}

export interface TaskCardVisualProps {
  task: Task;
  projectName: string | null;
  trackedSeconds: number;
  /** True when the timer runs against this task. */
  running: boolean;
}

/**
 * A task card without any drag wiring. The board renders it a second time
 * in the drag overlay, and a copy that carried its own sortable hook would
 * register a second draggable under the same id.
 */
export function TaskCardContent({ task, projectName, trackedSeconds, running }: TaskCardVisualProps) {
  const t = useT();
  const { lang } = useLang();
  const priority = task.priority ?? "normal";
  const estimate = estimateSeconds(task);
  const overdue = isOverdue(task);
  const due = task.due_date ? new Date(task.due_date) : null;

  return (
    <article className="rounded-lg border border-line bg-card p-3">
      <div className="flex items-start gap-2">
        <span className="mt-[7px] flex size-2 shrink-0 items-center">
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: PRIORITY_COLOR[priority] }} />
          {priority !== "normal" && <span className="sr-only">{t(PRIORITY_LABEL_KEY[priority])}</span>}
        </span>
        <h3 className="min-w-0 flex-1 text-md font-medium leading-snug text-heading">{task.name}</h3>
      </div>

      {task.description && (
        <div className="mt-1 line-clamp-2 text-sm text-muted-foreground">
          <Markdown compact>{task.description}</Markdown>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-tertiary">
        {running && <LiveTimerBadge />}
        <span className="max-w-[140px] truncate">{projectName ?? t("tasks.noProject")}</span>
        {trackedSeconds > 0 && (
          <span className="tnum">
            {fmtDurationCompact(trackedSeconds)} {t("tasks.tracked")}
          </span>
        )}
        {estimate !== null && (
          <span className="inline-flex items-center gap-1 tnum">
            <Clock aria-hidden="true" className="size-3" />
            <span className="sr-only">{t("tasks.estimate")}: </span>
            {fmtDurationCompact(estimate)}
          </span>
        )}
        {due && (
          <span className={overdue ? "font-medium text-red-600" : ""}>
            {due.toLocaleDateString(lang, { month: "short", day: "numeric" })}
            {overdue && <span className="sr-only"> · {t("tasks.overdue")}</span>}
          </span>
        )}
      </div>
    </article>
  );
}

/**
 * The "Move to" menu of a card. It sits beside the draggable part of the
 * card, not inside it: a drag handle that covers the whole card is a
 * button, and a button role would swallow the menu from the accessibility
 * tree.
 */
function TaskCardMenu({
  task,
  index,
  columnCount,
  canReorder,
  onMove,
  onEdit,
  onDelete,
}: {
  task: Task;
  index: number;
  columnCount: number;
  canReorder: boolean;
  onMove: (toStatus: TaskStatus, toIndex: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("tasks.moveTo")}
          className="-mr-1 -mt-1 shrink-0 text-tertiary"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("tasks.moveTo")}</DropdownMenuLabel>
        {TASK_STATUSES.filter((s) => s !== task.status).map((s) => (
          <DropdownMenuItem key={s} onSelect={() => onMove(s, Number.MAX_SAFE_INTEGER)}>
            {t("tasks.moveTo")} {t(`tasks.${s}`)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!canReorder || index <= 0}
          onSelect={() => onMove(task.status, index - 1)}
        >
          {t("tasks.moveUp")}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canReorder || index >= columnCount - 1}
          onSelect={() => onMove(task.status, index + 1)}
        >
          {t("tasks.moveDown")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil aria-hidden="true" />
          {t("common.edit")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 aria-hidden="true" />
          {t("common.delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One task on the board.
 *
 * The whole card is the drag handle: grabbing it anywhere lifts the card,
 * for the pointer and for the keyboard. The "Move to" menu sits next to
 * the draggable part of the card, so it keeps its own place in the tab
 * order and in the accessibility tree.
 *
 * The "Move to" menu is the primary way to change a task's column: it lists
 * the other columns and reorders inside the current one, so the board never
 * depends on dragging.
 */
export function TaskCard({
  task,
  projectName,
  trackedSeconds,
  index,
  columnCount,
  canReorder,
  running,
  onMove,
  onEdit,
  onDelete,
}: TaskCardVisualProps & {
  /** Position of the card inside its column. */
  index: number;
  /** Number of cards in the card's column. */
  columnCount: number;
  /** False when the column is sorted by something other than position — then
   *  the order on screen is a view, and "move up" would have nothing to move. */
  canReorder: boolean;
  onMove: (toStatus: TaskStatus, toIndex: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: !canReorder });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      className="relative"
    >
      <div
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        className={`rounded-lg ${canReorder ? "cursor-grab active:cursor-grabbing" : ""} ${isDragging ? "opacity-40" : ""}`}
      >
        <TaskCardContent task={task} projectName={projectName} trackedSeconds={trackedSeconds} running={running} />
      </div>
      <div className="absolute right-3 top-3">
        <TaskCardMenu
          task={task}
          index={index}
          columnCount={columnCount}
          canReorder={canReorder}
          onMove={onMove}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </div>
    </div>
  );
}
