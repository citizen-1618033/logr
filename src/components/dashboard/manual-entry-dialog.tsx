import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ProjectPicker } from "@/components/shared/project-picker";
import { TaskPicker } from "@/components/shared/task-picker";
import { useAppData } from "@/contexts/data-context";
import { useT } from "@/i18n";
import { localDateStr, nowTimeStr, timeStr } from "@/lib/date";
import { nextPosition } from "@/domain/task-board";
import type { Project } from "@/types/database";

/** Manual time-entry dialog — log a past session without the live timer.
 *  `defaultStart` / `defaultSeconds` prefill it (a range dragged on the
 *  calendar); state is read once, so callers key the dialog to reset it. */
export function ManualDialog({
  open, onClose, projects, defaultProjectId, defaultStart, defaultSeconds, onSave,
}: {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  defaultProjectId: string | null;
  defaultStart?: Date;
  defaultSeconds?: number;
  onSave: (
    projectId: string | null,
    name: string,
    dateISO: string,
    seconds: number,
    taskId: string | null,
  ) => void;
}) {
  const { tasks, addTask } = useAppData();
  const t = useT();
  const [projectId, setProjectId] = useState<string | null>(defaultProjectId);
  const [name, setName] = useState("");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [date, setDate] = useState(() => localDateStr(defaultStart ?? new Date()));
  const [startTime, setStartTime] = useState(() => (defaultStart ? timeStr(defaultStart) : nowTimeStr()));
  const [hours, setHours] = useState(() => (defaultSeconds ? String(Math.floor(defaultSeconds / 3600)) : ""));
  const [minutes, setMinutes] = useState(() => (defaultSeconds ? String(Math.floor((defaultSeconds % 3600) / 60)) : ""));

  const projectName = projects.find((p) => p.id === projectId)?.name ?? t("track.noProject");
  const task = taskId ? tasks.find((item) => item.id === taskId) : undefined;
  const seconds = (Number(hours) || 0) * 3600 + (Number(minutes) || 0) * 60;
  // A cleared date or time input would build an Invalid Date that only fails
  // after the dialog has closed, so the form refuses it up front.
  const valid = seconds > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(startTime);
  // A session has a task XOR free text (D7): with a task attached the entry
  // is named after it (D16).
  const entryName = task ? task.name : name.trim() || "Untitled";

  /**
   * A task created here is a plain one — it waits in "To do". Only the title
   * bar's picker starts the clock on a new task (D10).
   */
  const createTask = async (taskName: string) => {
    const created = await addTask({
      name: taskName,
      description: null,
      project_id: projectId,
      status: "todo",
      priority: "normal",
      estimate_minutes: null,
      due_date: null,
      position: nextPosition(tasks, "todo"),
    });
    setTaskId(created.id);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onSave(projectId, entryName, `${date}T${startTime}:00`, seconds, task?.id ?? null);
    setName(""); setTaskId(null); setHours(""); setMinutes(""); setStartTime(nowTimeStr());
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("manual.title")}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <FormField label={t("manual.project")}>
          <ProjectPicker
            onChange={setProjectId}
            projects={projects}
            trigger={
              <Button type="button" variant="outline" size="default" className="w-full justify-between">
                <span className="line-clamp-1 min-w-0">{projectName}</span>
                <span aria-hidden="true" className="shrink-0 text-muted-foreground">▾</span>
              </Button>
            }
          />
        </FormField>

        <FormField label={t("manual.task")}>
          <TaskPicker
            value={taskId}
            onChange={(id) => setTaskId(id)}
            onCreate={createTask}
            allowCreate
            projectId={projectId}
            text={name}
            onTextChange={(text) => {
              if (!taskId) setName(text);
            }}
            placeholder={t("manual.taskPlaceholder")}
          />
        </FormField>

        <div className="flex gap-3">
          <FormField label={t("manual.date")} className="flex-1">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>
          <FormField label={t("manual.startTime")} className="w-28">
            <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </FormField>
        </div>
        <div className="flex gap-3">
          <FormField label={t("manual.hours")} className="w-20">
            <Input type="number" min="0" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="0" />
          </FormField>
          <FormField label={t("manual.min")} className="w-20">
            <Input type="number" min="0" max="59" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="0" />
          </FormField>
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t("manual.cancel")}</Button>
          <Button type="submit" disabled={!valid}>{t("manual.save")}</Button>
        </div>
      </form>
    </Dialog>
  );
}
