# Implementation Plan: Task Management + Kanban Board

## Overview

Today a time entry carries a free-text `sessions.name` — a one-line "what did you work
on" typed into a small input in the title bar. There is no task entity: the dashboard
widget "Projects & tasks" *derives* tasks by grouping sessions by that free-text name
(`src/domain/dashboard-metrics.ts:216-221`), and the sessions list deep-links to them
by name (`?task=<name>`).

This plan introduces a real **`tasks` entity** with a **kanban board** at `/app/tasks`,
lets the running timer be **associated with a task**, and makes **tasks appear in the
report** (the shared report page and the CSV export).

> All design decisions below were settled in a design interview. The **Decisions**
> section is the source of truth; where this plan and an earlier draft disagree, the
> Decisions section wins.

> **Follow-up:** [`tasks/workflow-plan.md`](./workflow-plan.md) — task keys
> (`mxs-00001`), a configurable workflow, mentions, and the board's timer
> decoupling. It builds on the `tasks` entity this plan introduces and amends
> **D2** (the five columns become the default rather than the rule), **D4** (a
> task gains a `key`) and **D11** (a task in "In progress" no longer starts the
> timer). The decisions in *this* plan stay binding until that one says
> otherwise.

---

## Decisions

| # | Decision |
|---|---|
| D1 | A task is a **first-class entity** in a new `tasks` collection. Sessions point at it via an optional `sessions.task` relation. |
| D2 | The board has **five columns**: `backlog` / `todo` / `in_progress` / `review` / `done`. |
| D3 | A task's **project is optional**. "No project" is itself a first-class bucket in the board filter and in reports. |
| D4 | A task carries **title, description, project (optional), status, priority, estimate (minutes), due date, position, created/updated**. No `client` column — the client is derived from the project. |
| D5 | Priority is **`low` / `normal` / `high` / `urgent`**, default `normal`. Rendered as a coloured dot; sortable. |
| D6 | Estimate is stored in **minutes** (`estimate_minutes`) and converted to seconds when compared against tracked time. Due date is optional; overdue tasks get a red chip and are **not** auto-re-sorted. |
| D7 | A session has **a task XOR free text**, never both. With a task attached the text is locked — you remove the association or attach a different task. `sessions.notes` stays unused. |
| D8 | The **task's project wins**: attaching a task sets the session's project (and client) to the task's. |
| D9 | The title-bar input is a **task picker**. Typing shows existing tasks plus an explicit **"Create task «X»"** row; picking that row creates a task whose title is the typed text. |
| D10 | A task created from the picker's create row is created as **`in_progress` and starts the timer immediately**. (The board's own "New task" dialog defaults to `todo`.) |
| D11 | **Dropping a card into `in_progress` starts the live timer** on that task. **Moving it out of `in_progress` stops and saves** that session. **Amended by [`tasks/workflow-plan.md`](./workflow-plan.md) T1–T2:** the board no longer starts *or* stops the clock. A task in "In progress" does not start the timer; moving a card does not stop it. Starting the clock is always explicit. |
| D12 | If the timer is already running when the task changes, the run is **split** — elapsed time is saved against the old target and the clock carries on for the new one. Same rule as the existing `selectProject`. |
| D13 | Tracking time **without** a task remains possible (`task_id` is nullable). |
| D14 | The board lives at **`/app/tasks`**, with a project filter (including "No project"), a search field, and a sort (position / priority / due date). Default filter: all projects. Built as a reusable component so the project page can host it later. |
| D15 | Drag & drop uses **`@dnd-kit/core` + `@dnd-kit/sortable`**, with a **first-class "Move to" menu** on every card as the primary, no-drag path. |
| D16 | A session's `name` is a **snapshot** of the task title at save time. The report resolves the **live** task name, so renaming a task updates the report but not the history line. |
| D17 | Deleting a task **unlinks its sessions** and keeps the tracked time and the session's original text label. |
| D18 | Tasks appear in the **shared `/share/report` page** (a "By task" breakdown plus the task name on each work-log row) and in the **CSV export** (a Task column). The in-app report screen is **not** rebuilt in this work. |
| D19 | The shared-report payload bumps to **version 2**, but the decoder accepts **version 1** as well, so links already shared with clients keep working. |
| D20 | The dashboard's **"Projects & tasks" widget switches to real tasks**. |
| D21 | Legacy free-text sessions are **left as they are** by default. An **opt-in, isolated** backfill migration groups them by `(project, name)` and links them; it can be deleted before deploying. |
| D22 | Old `?task=<name>` deep links keep working — the sessions list falls back to matching by name when the value is not a known task id. |
| D23 | Everything lands as **one branch, one PR** (internally phased, with checkpoints between phases). |

---

## Architecture

### The task entity

```
tasks
  id, user_id, project_id?, name, description?, status, priority?,
  estimate_minutes?, due_date?, position?, created_at, updated_at

sessions  ──task──▶  tasks      (optional, cascadeDelete: false)
           └──project──▶ projects (optional)
```

`sessions.name` **stays** as the denormalised label. It is read by ~8 unrelated code
paths (CSV import, Jira sync, calendar dialog, the MCP `log_time` tool, invoice line
items, the shared-report payload). Promoting `name` to a relation would break all of
them and invalidate every already-shared report link. Keeping `name` and *adding*
`task` is purely additive:

- A session with `task_id = null` behaves exactly as today.
- A session with a task stores `name = task.name` **as a snapshot** (D16).

### Where the board's rules live

All board behaviour — grouping, ordering, tracked-time rollup, filtering, position
renumbering — lives in a pure module `src/domain/task-board.ts` with colocated unit
tests, matching the repo's existing `src/domain/*` pattern (`tracking.ts`,
`dashboard-metrics.ts`, `report-share.ts` all have `.test.ts` siblings).

### The board drives the timer

This is the most unusual part of the design and the biggest behavioural commitment:

```
drop card → in_progress   ⇒ timer starts on that task
drop card → out of in_progress ⇒ timer stops, session saved
timer already running      ⇒ split: elapsed → old task, clock carries on
```

The timer itself is unchanged — the board reuses the existing
`TrackerProvider` start / stop / split paths rather than owning a second clock. The
existing "save failed → keep the timer running" safety net still applies.

### The timer ↔ task contract

`src/hooks/use-timer.ts` persists `timerTaskId` alongside `running` / `startedAt` /
`description` in the `"logr.timer"` localStorage blob, so the running task survives a
reload.

`src/contexts/tracker-context.tsx` exposes `taskId` / `setTaskId`. `setTaskId` behaves
like `setProjectId`: while the timer runs it **splits** the session (D12) and applies
D8 (the task's project wins).

### The board must not re-render every second

`TrackerProvider` bumps `seconds` once a second and every `useTracker()` consumer
re-renders on the tick (see `CLAUDE.md`). The board therefore reads **only**
`tracker.taskId` and `tracker.running`. The one place live elapsed time is shown — the
timer badge on the running task's card — is a small leaf component that is the only
thing depending on `tracker.seconds`.

Board-wide lookups (project → task map, task → tracked seconds) are computed once per
board render in `useMemo`, never per card.

### The optional extensions

Phase 7 never changes the model — it only fills the `sessions.task` relation from
outside the app:

- **The CSV import** (`src/domain/task-import.ts`) turns a row's text into a task:
  the `Task` column when the file has one, the `Description` column otherwise. A
  task the user already has (same project, same title) is linked; a new one is
  created in "To do". The imported session is named after its task (D16).
- **The Jira sync** (`src/domain/jira-sync.ts`) makes one task per Jira issue key.
  The task is found by its **key**, not by its whole title: `ENG-7` matches
  "ENG-7 Fix the importer" but not "ENG-70 …". The key is the stable part of a
  Jira issue — the summary changes in Jira, the key does not — so a repeated sync
  links the task the first sync made instead of piling up copies.
- **The backfill** (`pb_migrations/1758000017_backfill_tasks_from_sessions.js`) is a
  migration, and an optional one: delete the file before deploying and nothing
  happens (D21). It groups the sessions that have no task by their user, project
  and name, makes one task per group and links the sessions. It is idempotent and
  its `down` step does nothing — the sessions cannot be un-linked safely.

---

## Task List

Full detail, acceptance criteria and verification steps: [`tasks/todo.md`](./todo.md).

> **Next:** [`tasks/workflow-todo.md`](./workflow-todo.md) — the follow-up work
> (task keys, a configurable workflow, mentions, the board's timer decoupling,
> and the export/import defects found while reviewing this implementation).

### Phase 1 — Data foundation
- [x] Task 1: `tasks` collection migration
- [x] Task 2: `sessions.task` relation migration
- [x] Task 3: Task row types + PocketBase mappers
- [x] Task 4: Task server actions (including unlink-on-delete)
- [x] Task 5: Wire tasks into the data context

### Checkpoint: Foundation
### Phase 2 — The board
- [x] Task 6: Board domain logic (`src/domain/task-board.ts`) + tests
- [x] Task 7: Task dialog, board UI, route, nav entry, i18n
- [x] Task 8: Move tasks between columns (status + position persistence)

### Checkpoint: Board
### Phase 3 — Drag & drop
- [x] Task 9: `@dnd-kit` board drag & drop

### Checkpoint: Drag & drop
### Phase 4 — Time tracked against a task
- [x] Task 10: Persist the running task; `buildSession` writes `task_id`
- [x] Task 11: `TaskPicker` combobox component
- [x] Task 12: Title-bar timer uses the task picker
- [x] Task 13: Manual entry + session form use the picker; sessions filter by task id

### Checkpoint: Tracking
### Phase 5 — Tasks in the report
- [x] Task 14: `report-share` — task breakdown, `taskName`, v2 payload with v1 compat
- [x] Task 15: Shared report page shows the task breakdown
- [x] Task 16: Reports list + billable widget pass tasks in; CSV gains a Task column

### Checkpoint: Report
### Phase 6 — Dashboard + remaining surfaces
- [x] Task 17: Dashboard "Projects & tasks" widget uses real tasks
- [x] Task 18: Session edit dialog / calendar dialog match by task id

### Checkpoint: Complete
### Phase 7 — Optional extensions
- [x] Task 19: CSV import links/creates tasks
- [x] Task 20: Jira sync links worklogs to a task per issue key
- [x] Task 21: Opt-in backfill of legacy sessions into tasks

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **The board re-renders every second while the timer runs.** `TrackerProvider` bumps `seconds` once a second; `useTracker()` consumers re-render on the tick (`CLAUDE.md`). | Med | The board reads only `tracker.taskId` / `tracker.running`. Only the live timer badge depends on `tracker.seconds`. |
| **`DataProvider` does not memoise its value** (`src/contexts/data-context.tsx:9-10`), so every consumer re-renders on any provider re-render. | Med | Board-wide lookups are `useMemo`'d once per board render, never per card. Memoising the data context value is a separate follow-up. |
| **PB relations store `null` as `""`.** A wrong mapper writes `null` and PB rejects it, or a partial update blanks the field. | High | Follow the existing pattern exactly: `task: data.task_id === undefined ? undefined : data.task_id ?? ""` plus `defined()` to drop `undefined` (`src/lib/pocketbase-mappers.ts:189-205`). |
| **Shared report payload version gate.** `decodeSharedReport` rejects anything that is not `version === 1`. | High | Accept `version === 1 \|\| version === 2`; add a test with a hand-written v1 payload (D19). |
| **Report URL length.** The payload is base64 JSON in a query string and grows per session. | Med | Emit `taskName` only when it differs from `name`; never put the task description in the payload. |
| **Deleting a task orphans sessions.** `cascadeDelete: false` means the relation would dangle. | Med | `tasksApi.delete` unlinks sessions first (Task 4, D17). |
| **Drag & drop adds runtime dependencies.** | Low | Two small packages; the "Move to" menu is a first-class path, not a fallback (D15). |
| **Legacy sessions have no task.** | Low | Tolerated forever (D13); the report buckets them as "No task". Backfill is opt-in and isolated (D21). |
| **`getProjectById` / `getClientById` are O(n) linear scans** called inside loops in `createReportSummary`. | Low | The board and the new report breakdown build `Map`s once per render instead of scanning. |
| **Optimistic task moves deviate from the repo's "await, then patch" pattern.** A drag that waits for the server round-trip visibly lags. | Med | Move operations patch local state first and roll back with an error toast. Deliberate, documented deviation; other mutations keep the existing pattern. |
| **i18n key collisions.** `getAppTranslations` merges `app.ts` then `dashboard.ts`; **`dashboard.ts` wins**. | Low | New keys go in `src/i18n/app.ts` only, in all three locale blocks (`en` ~line 6, `uk` ~line 371, `ru` ~line 722). Never add the same key to both files. |
| **"No project" tasks interact with client-scoped reports.** A task with no project has no client, so it is invisible to a client-filtered report. | Low | The report's client filter runs on the *session*, not the task; a session with a client still counts even if its task has no project. |

---

## Open Questions

None. Every branch of the design tree was settled in the design interview; the
remaining decisions are recorded in the table above.
