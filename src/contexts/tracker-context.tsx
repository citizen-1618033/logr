"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useToast } from "@/components/ui/toast";
import { useAppData } from "@/contexts/data-context";
import { resolveSessionRate } from "@/domain/employer";
import { buildSession } from "@/domain/tracking";
import { useT } from "@/i18n";
import { fmtClock } from "@/lib/format";
import type { Project } from "@/types/database";

/**
 * The live timer and what it tracks against, shared by the title bar, the
 * projects panel, the calendar and the board. The clock itself lives in the
 * data layer (persisted across reloads); this adds the selection, the ticking
 * and the save-on-stop.
 *
 * The ticking seconds live in their own context: everything else here changes
 * only when the user does something, so a consumer that only needs the
 * selection (the board) does not re-render on the tick.
 */
function useTrackerState() {
  const {
    sessions, settings, getProjectById, getClientById, getTaskById, addSession,
    timerRunning, setTimerRunning,
    timerSeconds, setTimerSeconds,
    timerStartedAt, setTimerStartedAt,
    timerDescription, setTimerDescription,
    timerTaskId, setTimerTaskId,
  } = useAppData();
  const { toast } = useToast();
  const t = useT();

  // Until the user picks one, track against the project of the latest session.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const task = getTaskById(timerTaskId);
  // The task's project wins: a task belongs to a project, so the session it
  // is tracked against is filed under that project (and its client). Until a
  // project is picked explicitly, the task decides; otherwise the latest
  // session's project does.
  const projectId = picked !== undefined
    ? picked
    : task
      ? (task.project_id ?? null)
      : (sessions[0]?.project_id ?? null);
  const project = getProjectById(projectId);

  const rateFor = useCallback(
    (p: Project | undefined) => resolveSessionRate(getClientById(p?.client_id ?? null), p, settings),
    [getClientById, settings],
  );
  const rate = rateFor(project);

  // Tick from the wall clock so it stays accurate across tab throttling.
  useEffect(() => {
    if (!timerRunning || timerStartedAt == null) return;
    const id = setInterval(() => setTimerSeconds(Math.floor((Date.now() - timerStartedAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, [timerRunning, timerStartedAt, setTimerSeconds]);

  const start = useCallback(() => {
    setTimerStartedAt(Date.now());
    setTimerSeconds(0);
    setTimerRunning(true);
  }, [setTimerRunning, setTimerSeconds, setTimerStartedAt]);

  /** Stop and save. If the save fails the timer is put back exactly as it
   *  was — still running from the same start — so no tracked time is lost. */
  const stop = useCallback(async () => {
    const now = Date.now();
    const startedAt = timerStartedAt ?? now;
    const duration = Math.floor((now - startedAt) / 1000);
    setTimerRunning(false);
    setTimerStartedAt(null);
    setTimerSeconds(0);
    setTimerDescription("");
    if (duration < 1) return;
    try {
      await addSession(buildSession(project, task ?? undefined, timerDescription, startedAt, duration, rate));
      toast(`${t("track.saved")} ${fmtClock(duration)} ${t("track.savedTo")} ${project?.name ?? t("track.noProject")}`, "success");
    } catch {
      setTimerStartedAt(startedAt);
      setTimerSeconds(duration);
      setTimerDescription(timerDescription);
      setTimerRunning(true);
      toast(t("track.saveFailed"), "error");
    }
  }, [
    addSession, project, rate, t, toast, task, timerDescription, timerStartedAt,
    setTimerDescription, setTimerRunning, setTimerSeconds, setTimerStartedAt,
  ]);

  const toggle = useCallback(() => (timerRunning ? stop() : start()), [timerRunning, start, stop]);

  /** Point the timer at another project. Mid-run, the stretch so far is saved
   *  to the project it was tracked against, at that project's rate, and the
   *  clock carries on for the new one — switching never rebills past work.
   *  If that save fails, the switch is undone so no time is lost. The task
   *  stays on both halves: it is what the work was, whichever project paid. */
  const selectProject = useCallback(
    async (id: string | null) => {
      if (id === projectId) return;
      setPicked(id);
      if (!timerRunning || timerStartedAt == null) return;
      const now = Date.now();
      const duration = Math.floor((now - timerStartedAt) / 1000);
      if (duration < 1) return;
      const previous = { id: projectId, startedAt: timerStartedAt, seconds: Math.floor((now - timerStartedAt) / 1000) };
      setTimerStartedAt(now);
      setTimerSeconds(0);
      try {
        await addSession(buildSession(project, task ?? undefined, timerDescription, timerStartedAt, duration, rate));
        toast(`${t("track.saved")} ${fmtClock(duration)} ${t("track.savedTo")} ${project?.name ?? t("track.noProject")}`, "success");
      } catch {
        setPicked(previous.id);
        setTimerStartedAt(previous.startedAt);
        setTimerSeconds(previous.seconds);
        toast(t("track.saveFailed"), "error");
      }
    },
    [
      addSession, project, projectId, rate, t, toast, task, timerDescription, timerRunning, timerStartedAt,
      setTimerSeconds, setTimerStartedAt,
    ],
  );

  /** Point the timer at another task. Mid-run the stretch so far is saved
   *  against the task it was tracked against and the clock carries on for the
   *  new one — the same split as a project change. The new task's project
   *  wins for the rest of the run (D8). */
  const selectTask = useCallback(
    async (id: string | null) => {
      if (id === timerTaskId) return;
      const next = getTaskById(id);
      setTimerTaskId(id);
      // The task's project wins: the session follows the task, not the other
      // way round.
      if (next) setPicked(next.project_id ?? null);
      if (!timerRunning || timerStartedAt == null) return;
      const now = Date.now();
      const duration = Math.floor((now - timerStartedAt) / 1000);
      if (duration < 1) return;
      const previous = { id: timerTaskId, projectId };
      setTimerStartedAt(now);
      setTimerSeconds(0);
      try {
        await addSession(buildSession(project, task ?? undefined, timerDescription, timerStartedAt, duration, rate));
        toast(`${t("track.saved")} ${fmtClock(duration)} ${t("track.savedTo")} ${project?.name ?? t("track.noProject")}`, "success");
      } catch {
        setTimerTaskId(previous.id);
        setPicked(previous.projectId);
        setTimerStartedAt(timerStartedAt);
        setTimerSeconds(duration);
        toast(t("track.saveFailed"), "error");
      }
    },
    [
      addSession, getTaskById, project, projectId, rate, t, toast, task,
      timerDescription, timerRunning, timerStartedAt, timerTaskId,
      setTimerSeconds, setTimerStartedAt, setTimerTaskId,
    ],
  );

  /** Log a finished stretch of work against a project, at that project's rate. */
  const logSession = useCallback(
    async (pid: string | null, name: string, startedAt: Date, seconds: number, taskId?: string | null) => {
      const logged = taskId ? getTaskById(taskId) : undefined;
      // The task's project wins over the one passed in.
      const p = getProjectById(logged?.project_id ?? pid);
      try {
        const created = await addSession(buildSession(p, logged ?? undefined, name, startedAt.getTime(), seconds, rateFor(p)));
        toast(`${t("track.logged")} ${fmtClock(seconds)}`, "success");
        return created;
      } catch {
        toast(t("track.logFailed"), "error");
        return null;
      }
    },
    [addSession, getProjectById, getTaskById, rateFor, t, toast],
  );

  // Memoised so consumers re-render when tracker state changes, not on every
  // render of the provider. The ticking seconds are not part of this value —
  // they live in their own context — so the selection stays stable while the
  // clock runs.
  const tracker = useMemo(
    () => ({
      projectId, project, setProjectId: selectProject,
      taskId: timerTaskId, task, setTaskId: selectTask,
      rate, rateFor,
      running: timerRunning, startedAt: timerStartedAt,
      description: timerDescription, setDescription: setTimerDescription,
      start, stop, toggle, logSession,
    }),
    [
      projectId, project, selectProject,
      timerTaskId, task, selectTask,
      rate, rateFor, timerRunning, timerStartedAt,
      timerDescription, setTimerDescription,
      start, stop, toggle, logSession,
    ],
  );

  return { tracker, seconds: timerSeconds };
}

type Tracker = ReturnType<typeof useTrackerState>["tracker"];

const TrackerContext = createContext<Tracker | null>(null);
const TrackerClockContext = createContext<{ seconds: number }>({ seconds: 0 });

export function TrackerProvider({ children }: { children: ReactNode }) {
  const { tracker, seconds } = useTrackerState();
  const clock = useMemo(() => ({ seconds }), [seconds]);
  return (
    <TrackerContext.Provider value={tracker}>
      <TrackerClockContext.Provider value={clock}>{children}</TrackerClockContext.Provider>
    </TrackerContext.Provider>
  );
}

/** The tracker: what the timer points at and how to move it. Stable while
 *  the clock ticks — use `useTrackerClock` for the seconds. */
export function useTracker() {
  const ctx = useContext(TrackerContext);
  if (!ctx) throw new Error("useTracker must be inside TrackerProvider");
  return ctx;
}

/** The ticking clock. Separate from `useTracker` so a consumer that only
 *  needs the selection does not re-render once a second. */
export function useTrackerClock() {
  return useContext(TrackerClockContext);
}
