"use client";

import { useMemo } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { TaskCard } from "@/components/tasks/task-card";
import { columnDroppableId } from "@/domain/task-board";
import { useT } from "@/i18n";
import { fmtDurationCompact } from "@/lib/format";
import type { Task, TaskStatus } from "@/types/database";

/**
 * One column of the board. The header carries the column's name, how many
 * tasks it holds and the time tracked against them.
 *
 * The column is a drop target in its own right, so a card can be dropped
 * into an empty column; the cards inside it are the sortable items.
 */
export function TaskColumn({
  status,
  tasks,
  trackedByTask,
  projectNames,
  canReorder,
  isDropTarget,
  runningTaskId,
  onMove,
  onEdit,
  onDelete,
}: {
  status: TaskStatus;
  tasks: Task[];
  trackedByTask: Map<string, number>;
  projectNames: Map<string, string>;
  /** False when the board is sorted by something other than position. */
  canReorder: boolean;
  /** True while a card is dragged over this column. */
  isDropTarget: boolean;
  /** The task the timer runs against, if any. */
  runningTaskId: string | null;
  onMove: (task: Task, toStatus: TaskStatus, toIndex: number) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
}) {
  const t = useT();
  const { setNodeRef } = useDroppable({ id: columnDroppableId(status) });

  // Once per render, not once per card: the column total is a single pass
  // over the column rather than a running sum inside the card loop.
  const totalSeconds = useMemo(
    () => tasks.reduce((sum, task) => sum + (trackedByTask.get(task.id) ?? 0), 0),
    [tasks, trackedByTask],
  );

  const itemIds = useMemo(() => tasks.map((task) => task.id), [tasks]);

  return (
    <section
      ref={setNodeRef}
      aria-label={t(`tasks.${status}`)}
      className={`flex w-[280px] shrink-0 flex-col rounded-lg bg-wash/60 ${isDropTarget ? "ring-1 ring-(--cal-accent)/50" : ""}`}
    >
      <header className="flex items-center justify-between gap-2 px-3 py-2.5">
        <h2 className="truncate text-[13px] font-semibold text-heading">{t(`tasks.${status}`)}</h2>
        <div className="flex shrink-0 items-center gap-2 text-sm text-tertiary tnum">
          {totalSeconds > 0 && <span>{fmtDurationCompact(totalSeconds)}</span>}
          <span className="rounded-[5px] bg-card px-1.5 py-px text-[11.5px] font-semibold text-ink">
            {tasks.length}
          </span>
        </div>
      </header>

      <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
        <div className="flex flex-1 flex-col gap-2 px-2 pb-2">
          {tasks.length === 0 ? (
            <p className="rounded-md border border-dashed border-line px-3 py-6 text-center text-sm text-muted-foreground">
              {t("tasks.emptyColumn")}
            </p>
          ) : (
            tasks.map((task, index) => (
              <TaskCard
                key={task.id}
                task={task}
                projectName={task.project_id ? (projectNames.get(task.project_id) ?? null) : null}
                trackedSeconds={trackedByTask.get(task.id) ?? 0}
                index={index}
                columnCount={tasks.length}
                canReorder={canReorder}
                running={runningTaskId === task.id}
                onMove={(toStatus, toIndex) => onMove(task, toStatus, toIndex)}
                onEdit={() => onEdit(task)}
                onDelete={() => onDelete(task)}
              />
            ))
          )}
        </div>
      </SortableContext>
    </section>
  );
}
