"use client";

import { Clock, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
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

/**
 * One task on the board. The "Move to" menu is the primary way to change a
 * task's column — it lists the other columns and reorders inside the current
 * one, so the board never depends on dragging.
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
}: {
  task: Task;
  projectName: string | null;
  trackedSeconds: number;
  /** Position of the card inside its column. */
  index: number;
  /** Number of cards in the card's column. */
  columnCount: number;
  /** False when the column is sorted by something other than position — then
   *  the order on screen is a view, and "move up" would have nothing to move. */
  canReorder: boolean;
  /** True when the timer runs against this task. */
  running: boolean;
  onMove: (toStatus: TaskStatus, toIndex: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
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
      </div>

      {task.description && (
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{task.description}</p>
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
