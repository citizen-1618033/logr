"use client";

import { useId, useState } from "react";
import { Markdown } from "@/components/shared/markdown";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { segmentedList, segmentedTab } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { useAppData } from "@/contexts/data-context";
import { useTracker } from "@/contexts/tracker-context";
import { TASK_STATUSES, nextPosition } from "@/domain/task-board";
import { useT } from "@/i18n";
import type { Task, TaskPriority, TaskStatus } from "@/types/database";

/** Radix rejects an empty string as an item value, so "no project" gets a
 *  sentinel of its own. */
const NO_PROJECT = "__none__";

const PRIORITIES: TaskPriority[] = ["low", "normal", "high", "urgent"];

const PRIORITY_LABEL_KEY: Record<TaskPriority, string> = {
  low: "tasks.priorityLow",
  normal: "tasks.priorityNormal",
  high: "tasks.priorityHigh",
  urgent: "tasks.priorityUrgent",
};

/** A task's project is optional, so the form offers "No project" as a real
 *  choice rather than leaving the field empty. */
function TaskForm({ task, onClose }: { task?: Task; onClose: () => void }) {
  const { tasks, projects, addTask, updateTask } = useAppData();
  const tracker = useTracker();
  const { toast } = useToast();
  const t = useT();
  const descriptionId = useId();
  const descriptionLabelId = `${descriptionId}-label`;
  const [name, setName] = useState(task?.name ?? "");
  const [description, setDescription] = useState(task?.description ?? "");
  const [descriptionMode, setDescriptionMode] = useState<"write" | "preview">("write");
  // A new task starts in the project the timer points at — the one the user
  // is working on right now. An edited task keeps the project it has.
  const [projectId, setProjectId] = useState<string | null>(
    task ? task.project_id : tracker.projectId,
  );
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? "todo");
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? "normal");
  const [estimate, setEstimate] = useState(task?.estimate_minutes === null || task?.estimate_minutes === undefined ? "" : String(task.estimate_minutes));
  const [dueDate, setDueDate] = useState(task?.due_date ? task.due_date.slice(0, 10) : "");
  const [saving, setSaving] = useState(false);

  const valid = name.trim() !== "" && !saving;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    const minutes = estimate.trim() === "" ? null : Number(estimate);
    const due = dueDate.trim() === "" ? null : new Date(`${dueDate}T00:00:00Z`).toISOString();
    const values = {
      name: name.trim(),
      description: description.trim() === "" ? null : description.trim(),
      project_id: projectId,
      status,
      priority,
      estimate_minutes: minutes === null || Number.isNaN(minutes) ? null : minutes,
      due_date: due,
    };
    try {
      if (task) {
        await updateTask(task.id, values);
      } else {
        await addTask({ ...values, position: nextPosition(tasks, status) });
      }
      toast(`${task ? t("tasks.edit") : t("tasks.new")} “${values.name}” ${t("tasks.created")}`, "success");
      onClose();
    } catch {
      toast(task ? t("tasks.saveFailed") : t("tasks.createFailed"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <FormField label={t("tasks.name")} required>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </FormField>

      {/* The description is markdown: written in a textarea, checked in a
          preview. */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label id={descriptionLabelId} htmlFor={descriptionId} className="text-md-minus text-muted-foreground">
            {t("tasks.description")}
          </Label>
          <div className={segmentedList} role="radiogroup" aria-label={t("tasks.descriptionMode")}>
            {(["write", "preview"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={descriptionMode === mode}
                className={segmentedTab}
                data-state={descriptionMode === mode ? "active" : "inactive"}
                onClick={() => setDescriptionMode(mode)}
              >
                {t(mode === "write" ? "tasks.descriptionWrite" : "tasks.descriptionPreview")}
              </button>
            ))}
          </div>
        </div>

        {descriptionMode === "write" ? (
          <Textarea
            id={descriptionId}
            aria-labelledby={descriptionLabelId}
            rows={5}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        ) : (
          <div
            role="group"
            aria-labelledby={descriptionLabelId}
            className="min-h-[120px] overflow-auto border border-line bg-card px-2.5 py-2 text-[13px] text-ink"
          >
            {description.trim() === "" ? (
              <p className="text-muted-foreground">{t("tasks.descriptionEmpty")}</p>
            ) : (
              <Markdown>{description}</Markdown>
            )}
          </div>
        )}

        <p className="text-[12px] text-tertiary">{t("tasks.markdownHint")}</p>
      </div>

      <div className="flex gap-3">
        <FormField label={t("tasks.project")} className="flex-1">
          <Select value={projectId ?? NO_PROJECT} onValueChange={(v) => setProjectId(v === NO_PROJECT ? null : v)}>
            <SelectTrigger className="w-full" aria-label={t("tasks.project")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PROJECT}>{t("tasks.noProject")}</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label={t("tasks.status")} className="w-[150px] shrink-0">
          <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
            <SelectTrigger className="w-full" aria-label={t("tasks.status")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TASK_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>{t(`tasks.${s}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </div>

      <div className="flex gap-3">
        <FormField label={t("tasks.priority")} className="w-[150px] shrink-0">
          <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
            <SelectTrigger className="w-full" aria-label={t("tasks.priority")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRIORITIES.map((p) => (
                <SelectItem key={p} value={p}>{t(PRIORITY_LABEL_KEY[p])}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField label={t("tasks.estimate")} className="w-[130px] shrink-0">
          <Input type="number" min="0" value={estimate} onChange={(e) => setEstimate(e.target.value)} placeholder="0" />
        </FormField>

        <FormField label={t("tasks.dueDate")} className="flex-1">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
      </div>

      <div className="flex justify-end gap-2.5 pt-2">
        <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" disabled={!valid}>{task ? t("common.save") : t("common.create")}</Button>
      </div>
    </form>
  );
}

/** Create or edit a task. Mounted fresh per open so the edit case pre-fills
 *  without a reset effect. */
export function TaskDialog({
  open,
  onClose,
  task,
}: {
  open: boolean;
  onClose: () => void;
  /** The task being edited; omit to create a new one. */
  task?: Task;
}) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} title={task ? t("tasks.edit") : t("tasks.new")}>
      <TaskForm key={task?.id ?? "new"} task={task} onClose={onClose} />
    </Dialog>
  );
}
