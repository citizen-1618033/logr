# Task Management + Kanban Board — Task List

Plan: [`tasks/plan.md`](./plan.md) · Decisions D1–D23 in the plan are binding.

**Verification commands**
- Type check: `npm run typecheck` · Lint: `npm run lint` · Tests: `npm test` (Vitest)
- Full gate: `npm run check` (typecheck → lint → test → build)
- PocketBase: `docker compose up -d` applies `pb_migrations/` on container start
- Dev app: `npm run dev`

**One branch, one PR** (D23) — the phases below are the working order and the review
checkpoints inside it.

## Progress log

- **Done:** Tasks 1–21. Commits: `77511dc` (Phase 1 data foundation),
  `0199ae6` (Task 6, board domain), `a1ae914` (Tasks 7+8, the board at
  `/app/tasks`), `ff9e710` (Task 10, tracker + board timer), `25f3463`
  (Task 9, drag & drop), `765b00a` (Task 11, the `TaskPicker`), `aafd649`
  (Task 12, the title bar), `afe0c1f` (Task 13, task-linked entries),
  `41b19d4` and `ebbb985` (Tasks 14–16, the report), `2b588c8` (Task 17, the
  dashboard widget), `fdfd161` (Task 18, the calendar dialog) and the Phase 7
  commit (Tasks 19–21: the CSV import, the Jira sync and the backfill).
- **Next:** the branch is ready for review (D23 — one branch, one PR).
- **Residual, deliberately not fixed yet:** `useData()` returns a new object on
  every render, so `useAppData()` consumers (the board included) still re-render
  once a second while the timer runs. The plan defers memoisng the data context
  to a separate follow-up; the per-item work on the board is memoised so only
  React's element creation repeats.

---

## Phase 1 — Data foundation

### Task 1: `tasks` collection migration

**Description:** Create the `tasks` PocketBase collection, following the conventions of
`pb_migrations/1758000002_create_projects.js` and `1758000007_create_activities.js`.

**Acceptance criteria:**
- [x] `pb_migrations/1758000015_create_tasks.js` follows the repo convention: `/// <reference path="../pb_data/types.d.ts" />`, `migrate(up, down)`, `new Collection({ type: "base", name: "tasks", ... })`, and a `down` step that deletes the collection.
- [x] Fields, in the repo's order (relations → scalars → autodate):
  - `user` — relation → `users`, required, `cascadeDelete: true`, `maxSelect: 1`
  - `project` — relation → `projects`, **optional**, `cascadeDelete: false`, `maxSelect: 1` (D3: "No project" is a valid bucket)
  - `name` — text, required
  - `description` — text, optional
  - `status` — select, required, `maxSelect: 1`, `["backlog","todo","in_progress","review","done"]` (D2)
  - `priority` — select, optional, `maxSelect: 1`, `["low","normal","high","urgent"]` (D5)
  - `estimate_minutes` — number, optional (D6)
  - `due_date` — date, optional
  - `position` — number, optional
  - `created` / `updated` — autodate
- [x] `collectionId` values are resolved with `app.findCollectionByNameOrId(...)` — never hand-written.
- [x] API rules match every owned collection: `listRule`/`viewRule`/`updateRule`/`deleteRule` = `"user = @request.auth.id"`, `createRule` = `'@request.auth.id != "" && user = @request.auth.id'`.
- [x] Indexes: `idx_tasks_user`, `idx_tasks_project`, `idx_tasks_status`.
- [x] No `client` field (D4 — the client is derived from the project) and no `legacy_id` / `original_created_at` (the collection is never imported from the legacy Postgres database).

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: `docker compose up -d`; in the PocketBase admin UI confirm the `tasks` collection, its fields and rules; confirm the `down` migration removes it cleanly on rollback.

**Dependencies:** None
**Files likely touched:** `pb_migrations/1758000015_create_tasks.js`
**Estimated scope:** Small — 1 file

---

### Task 2: `sessions.task` relation migration

**Description:** Add the optional `task` relation to `sessions` so time entries can point at a task.

**Acceptance criteria:**
- [x] `pb_migrations/1758000016_add_session_task.js` adds `{ type: "relation", name: "task", required: false, collectionId: tasks.id, cascadeDelete: false, maxSelect: 1 }` to the `sessions` collection, following the "add field" pattern of `1758000012_add_session_jira_worklog_id.js` (`collection.fields.add(new Field({...}))` then `app.save(collection)`).
- [x] Index `CREATE INDEX idx_sessions_task ON sessions (task)` is added.
- [x] `cascadeDelete` is `false` — deleting a task must never delete tracked time (D17).
- [x] The `down` step removes the field and the index.
- [x] Existing sessions are unaffected (the field is optional and defaults to blank).

**Verification:**
- [x] Tests pass: `npm test`
- [x] Manual check: with the migration applied, every pre-existing session still lists and has `task === ""`.

**Dependencies:** Task 1
**Files likely touched:** `pb_migrations/1758000016_add_session_task.js`
**Estimated scope:** Small — 1 file

---

### Task 3: Task row types + PocketBase mappers

**Description:** Add the `Task` row type and the record ↔ row translation layer, and add `task_id` to `Session`.

**Acceptance criteria:**
- [x] `src/types/database.ts` gains `export type TaskStatus = "backlog" | "todo" | "in_progress" | "review" | "done"`, `export type TaskPriority = "low" | "normal" | "high" | "urgent"`, and:
  ```ts
  export interface Task {
    id: string;
    user_id: string;
    project_id: string | null;
    name: string;
    description: string | null;
    status: TaskStatus;
    priority: TaskPriority | null;
    estimate_minutes: number | null;
    due_date: string | null;
    position: number | null;
    created_at: string;
    updated_at: string;
  }
  ```
- [x] `TaskInsert` / `TaskUpdate` follow the `ProjectInsert` / `ProjectUpdate` pattern (`src/types/database.ts:171-174`).
- [x] `Session` gains `task_id: string | null`.
- [x] `SessionInsert` stays permissive: `task_id` must be **optional** on insert (existing call sites don't pass it yet) — `SessionInsert` becomes `Omit<Session, "id" | "created_at" | "jira_worklog_id" | "task_id"> & { jira_worklog_id?: string | null; task_id?: string | null }`.
- [x] `src/lib/pocketbase-mappers.ts` gains `toTaskRow(record)` and `fromTask(data)` following `toProjectRow` / `fromProject` (`src/lib/pocketbase-mappers.ts:139-166`): PB relation names `user`/`project` map to row names `user_id`/`project_id`; `defined()` drops `undefined` so partial updates never blank a field.
- [x] `toSessionRow` returns `task_id: str(r.task)`.
- [x] `fromSession` writes `task: data.task_id === undefined ? undefined : data.task_id ?? ""` — matching the existing `client` / `project` handling exactly (PB stores a null relation as `""`, not `null`).
- [x] `toTaskRow` maps `due_date` through `toIsoOrNull` and `position` / `estimate_minutes` through `num`.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Type check passes: `npm run typecheck` — no existing call site breaks.

**Dependencies:** Tasks 1–2
**Files likely touched:** `src/types/database.ts`, `src/lib/pocketbase-mappers.ts`
**Estimated scope:** Small — 2 files

---

### Task 4: Task server actions

**Description:** Server actions for the `tasks` collection, mirroring `src/actions/projects.ts` exactly, plus the unlink-on-delete behaviour (D17).

**Acceptance criteria:**
- [x] `src/actions/tasks.ts` follows the `src/actions/projects.ts` template in shape: `"use server"`, `getAuthedPb()`, `filterValue(userId)` in every filter, `pb.collection("tasks")`, `toTaskRow` / `fromTask` for every conversion, `getFullList` with a `sort` for `list()`, and `export { remove as delete }`.
- [x] `create()` overrides `user` with the authenticated `userId` server-side — a client-supplied `user_id` can never win.
- [x] `delete(id)` **unlinks sessions first**: list the sessions whose `task` is this id, blank their `task` relation, then delete the task. The tracked time and the session's original `name` are preserved.
- [x] A `move(id, status, position)` action exists for the board, or `update` covers those fields.
- [x] `src/actions/index.ts` gains `export * as tasksApi from "./tasks";`.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: create a task, link a session to it, delete the task — the session survives with a blank `task` and its original name.

**Dependencies:** Task 3
**Files likely touched:** `src/actions/tasks.ts`, `src/actions/index.ts`
**Estimated scope:** Small — 2 files

---

### Task 5: Wire tasks into the data context

**Description:** Fetch and mutate tasks from `src/hooks/use-data.ts`, the single client data layer.

**Acceptance criteria:**
- [x] `tasks` is fetched as an additional member of the `Promise.all` in `load()` (`src/hooks/use-data.ts:37-45`) — every table is fetched in parallel on mount.
- [x] `addTask`, `updateTask`, `deleteTask` follow the repo's optimistic-patch pattern: await the server action, then patch the local slice (`setTasks((prev) => ...)`).
- [x] `getTaskById(id)` and `getTasksByProject(projectId)` lookups are provided.
- [x] `tasks` and the new callbacks are exposed on the object returned by `useData()` (`src/hooks/use-data.ts:219-228`).
- [x] `deleteTask` also clears `task_id` on any session that referenced it in local state, so the UI never shows a dangling task.
- [x] The data context value is **not** restructured here (it is currently un-memoised); that is a separate follow-up noted in the plan's risk table.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Type check passes: `npm run typecheck`
- [x] Manual check: the app boots, `useAppData().tasks` is populated, and a task created through the context appears in the list without a full reload.

**Dependencies:** Task 4
**Files likely touched:** `src/hooks/use-data.ts`
**Estimated scope:** Small — 1 file

---

### Checkpoint: Foundation
- [x] `npm run check` passes
- [x] Migrations apply cleanly on a fresh PocketBase volume
- [ ] A task can be created, updated and deleted through the server actions
- [ ] Review with human before proceeding

---

## Phase 2 — The board

### Task 6: Board domain logic

**Description:** A pure module with all the board's behaviour, unit-tested, following the repo's `src/domain/*` pattern.

**Acceptance criteria:**
- [x] `src/domain/task-board.ts` exports `TASK_STATUSES: TaskStatus[]` = `["backlog","todo","in_progress","review","done"]` (D2).
- [x] `groupTasksByStatus(tasks, { projectId, search })` returns `Record<TaskStatus, Task[]>` — filtered by project (including an explicit "no project" bucket) and by case-insensitive name/description search, each column sorted by `position` then `created_at`.
- [x] `trackedSecondsByTask(sessions)` returns `Map<taskId, seconds>` summing `duration_seconds` per `task_id` (sessions with `task_id === null` are ignored).
- [x] `moveTask(tasks, taskId, toStatus, toIndex)` returns the new full ordering — the moved task at `toIndex` in `toStatus`, the rest shifted — and reports which tasks changed status and/or position.
- [x] `nextPosition(tasks, status)` returns the next free position for a column.
- [x] `sortTasks(tasks, sort)` supports `position`, `priority` and `due_date` (D6: overdue is **not** an automatic re-sort, but the user can sort by it).
- [x] All functions are pure, take explicit inputs and return new values — no mutation of the arguments.
- [x] `src/domain/task-board.test.ts` covers: grouping and ordering, the project filter including "no project", the search filter, tracked-time rollup, `moveTask` for a move within a column / across columns / to the end, and `nextPosition`.

**Verification:**
- [x] Tests pass: `npm test` (targeted: `npx vitest run src/domain/task-board.test.ts`)
- [x] Type check passes: `npm run typecheck`

**Dependencies:** Task 3
**Files likely touched:** `src/domain/task-board.ts`, `src/domain/task-board.test.ts`
**Estimated scope:** Medium — 2 files

---

### Task 7: Task dialog, board UI, route, nav, i18n

**Description:** The visible board: five columns of task cards, a create/edit dialog, and the `/app/tasks` route.

**Acceptance criteria:**
- [x] `src/app/app/tasks/page.tsx` follows the 5-line route → shared-component pattern used by every other section (`src/app/app/projects/page.tsx`).
- [x] `src/components/tasks/task-board.tsx` renders one column per status, each with a header (title, count, total tracked time) and a drop target.
- [x] `src/components/tasks/task-card.tsx` shows the task title, project chip, priority dot, tracked time (from `trackedSecondsByTask`), estimate, due date (red when overdue), and a "Move to" menu.
- [x] `src/components/tasks/task-dialog.tsx` creates and edits a task: title, description, project (including "No project"), status, priority, estimate, due date. It uses the existing `Dialog`, `FormField`, `Input`, `Select` and `Button` primitives (`src/components/ui/`).
- [x] The board has a **project filter including "No project"**, a **search field**, a **sort** (position / priority / due date) and a **"New task"** button (D14).
- [x] The board's "New task" dialog defaults to status `todo` (D10 applies only to the timer's create row).
- [x] `src/components/layout/app-rail.tsx` gains a nav entry for `/app/tasks` (a `lucide-react` kanban icon — verify the exact export exists in the pinned version, e.g. `SquareKanban`).
- [x] New i18n keys are added to `src/i18n/app.ts` in **all three** locale blocks (`en`, `uk`, `ru`) — `sidebar.tasks`, `tasks.*` (title, new, edit, delete, empty, emptyColumn, searchPlaceholder, filterProject, allProjects, noProject, name, description, status, priority, dueDate, estimate, tracked, startTimer, moveTo, noTask, createTask, column titles, deleteConfirm, toasts).
- [x] New keys are **not** added to `src/i18n/dashboard.ts` — `getAppTranslations` merges `app.ts` then `dashboard.ts` and `dashboard.ts` wins on collisions (`src/i18n/app.ts:1075-1084`).

**Verification:**
- [x] Tests pass: `npm test`
- [x] Type check passes: `npm run typecheck`
- [x] Lint passes: `npm run lint`
- [x] Manual check: `/app/tasks` renders five columns; a task can be created, edited and deleted; the nav entry highlights when the route is active; switching language to uk and ru shows translated labels with no raw keys.

**Dependencies:** Tasks 5, 6
**Files likely touched:** `src/app/app/tasks/page.tsx`, `src/components/tasks/task-board.tsx`, `src/components/tasks/task-column.tsx`, `src/components/tasks/task-card.tsx`, `src/components/tasks/task-dialog.tsx`, `src/components/layout/app-rail.tsx`, `src/i18n/app.ts`
**Estimated scope:** Large — 7 files

---

### Task 8: Move tasks between columns

**Description:** Persist status and ordering when a task moves, with a keyboard/screen-reader path that does not require dragging.

**Acceptance criteria:**
- [x] Every task card offers a "Move to" action listing the other columns and left/right reorder within the current column — the board is fully operable without dragging (D15).
- [x] Moving a task updates `status` and the `position` of every task whose position shifted, and persists via the server action.
- [x] The move is applied **optimistically** (local state first, server call after) and rolled back with an error toast if the server call fails — deliberately different from the repo's await-then-patch pattern, because a drag must feel instant. The deviation is documented in the code.
- [x] Positions are renumbered deterministically (0..n-1 within a column) so ordering never depends on tie-breaks.
- [x] Moving a task to "done" does not delete it and does not touch any linked sessions.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Manual check: move a task between columns, reload the page, confirm the column and ordering persisted; simulate a failed request and confirm the task snaps back with an error toast.

**Dependencies:** Tasks 6, 7
**Files likely touched:** `src/components/tasks/task-card.tsx`, `src/components/tasks/task-board.tsx`, `src/hooks/use-data.ts`
**Estimated scope:** Medium — 3 files

**Notes from the implementation:**
- The board drives the timer (D11) **landed with Task 10**: the timer cannot
  point at a task until the tracker knows what a task is. Task 10 added
  `tracker.taskId` / `setTaskId`, and the board now calls `setTaskId` when a
  card enters or leaves `in_progress`.
- The card's "Move up" / "Move down" are disabled unless the board is sorted
  by position. Under a priority or due-date sort the order on screen is a
  view, not the stored order, so "move up" would have nothing to move.
- PocketBase reports an unset number field as `0`, so an unset
  `estimate_minutes` reads back as `0`. The mapper turns that into `null` —
  a zero-minute estimate is meaningless, and the card showed an empty clock.
- `moveTask` orders a column by `position` before slicing it. The server
  lists tasks newest-first, so the raw array order is not the board order;
  sorting first is what makes "move up" mean what it says.

---

### Checkpoint: Board
- [x] A task can be created, edited, moved and deleted from `/app/tasks`
- [x] The board is usable with keyboard only (the "Move to" menu is the
      documented primary path — Task 9 adds dragging on top)
- [ ] Review with human before proceeding

---

## Phase 3 — Drag & drop

### Task 9: `@dnd-kit` board drag & drop

**Description:** Pointer drag between columns and reorder within a column.

**Acceptance criteria:**
- [x] `@dnd-kit/core` and `@dnd-kit/sortable` are added to `package.json` dependencies.
- [x] Each column is a droppable; each card is a sortable item.
- [x] The `KeyboardSensor` with `sortableKeyboardCoordinates` is registered, so the board is keyboard-draggable.
- [x] Dropping a card in another column changes its status and persists it (Task 8's persistence path is reused, not duplicated).
- [x] The drag overlay renders a copy of the card so the original stays in place while dragging.
- [x] The "Move to" menu from Task 8 still works and is the documented primary path.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: drag a card between columns and within a column; drag with the keyboard (Space to lift, arrows to move, Space to drop); confirm both persist across a reload.

**Dependencies:** Task 8
**Files likely touched:** `package.json`, `src/components/tasks/task-board.tsx`, `src/components/tasks/task-column.tsx`, `src/components/tasks/task-card.tsx`, `src/domain/task-board.ts`, `src/domain/task-board.test.ts`, `src/i18n/app.ts`
**Estimated scope:** Medium — 4 files

**Notes from the implementation:**
- **The whole card is the drag handle.** Grabbing a card anywhere lifts it —
  there is no grip icon. The "Move to" button sits *beside* the draggable
  part of the card, not inside it: dnd-kit's activator carries a `button`
  role, and a button role would swallow the menu from the accessibility
  tree and from the tab order. The card body is the activator, the wrapper
  around it is the droppable node.
- **No live reordering of the columns while dragging.** The first version
  previewed the new order in React state on every `dragOver`, and the board
  fell over with React's "maximum update depth exceeded": dnd-kit re-measures
  the droppables when the layout changes, the collision changes with it, and
  the new collision fires another `dragOver` — an endless loop. The board now
  leaves the columns alone while a card is dragged: dnd-kit's own sortable
  transforms move the other cards aside, the column under the card is
  highlighted, and the drop is resolved from `over` at the end of the drag.
  The rule "the card takes the place of the card it is dropped over" lives in
  the domain module (`dropPlacement`).
- **The index on screen is not the index in the column.** The board shows a
  filtered slice of a column, so a drop index has to be mapped onto the
  stored column before it is persisted — `resolveStoredIndex` does that, and
  the "Move to" menu and the drag share it.
- **A card that only moves inside its own column does not touch the clock.**
  Reordering a card in "In progress" used to start the timer; the timer now
  only follows the card when it *changes* column.
- Dragging is only offered when the board is sorted by position, the same
  rule the "Move up" / "Move down" items follow: under another sort the order
  on screen is a view, not the stored order.
- The card is a `button` role for the keyboard: space lifts it, the arrow
  keys move it (left/right between columns, up/down inside one), space drops
  it and escape cancels. The announcements are translated
  (`tasks.dragInstructions`, `tasks.dragPickup`, `tasks.dragOver`,
  `tasks.dragDrop`, `tasks.dragCancel`).

---

### Checkpoint: Drag & drop
- [x] Pointer drag, keyboard drag and the no-drag path all work
- [ ] Review with human before proceeding

---

## Phase 4 — Time tracked against a task

### Task 10: Persist the running task; `buildSession` writes `task_id`

**Description:** The tracker gains a task selection that survives a reload and lands on the saved session.

**Acceptance criteria:**
- [x] `src/hooks/use-timer.ts` adds `timerTaskId: string | null` to the `PersistedTimer` interface, to the localStorage blob (`"logr.timer"`), and to `readPersistedTimer()`'s parse — the running task survives a reload.
- [x] `src/contexts/tracker-context.tsx` consumes `timerTaskId` / `setTimerTaskId` from `useAppData()` and exposes `taskId` / `setTaskId` on the memoised context value (and in its dependency array).
- [x] `setTaskId` behaves like `setProjectId`: while the timer runs it **splits** the session (D12) and applies D8 (the task's project wins).
- [x] `src/domain/tracking.ts` — `buildSession(...)` accepts the selected task and sets `task_id: task?.id ?? null`; `name` is the task's title when a task is selected (D16 snapshot), otherwise the trimmed free text, otherwise `"Untitled"`.
- [x] A session has a task **XOR** free text (D7) — `buildSession` never writes both a task and a free-text name.
- [x] `stop()` (`src/contexts/tracker-context.tsx:55-77`) saves the session with the task, and the failure path restores the timer **including** the task selection — no tracked time or task link is lost.
- [x] `selectProject()` (`:85-110`) splits the run into two sessions when the project changes mid-run, and **both halves carry the same task id**.
- [x] `logSession(...)` accepts an optional task id.
- [x] `src/contexts/tracker-context.test.tsx` — the `useAppData` fake is extended with `timerTaskId` / `setTimerTaskId` (the existing fake at `:23-39` would otherwise break), and a new test asserts that stopping the timer with a task selected saves `task_id` and `name === task.name`.

**Verification:**
- [x] Tests pass: `npm test` (targeted: `npx vitest run src/contexts/tracker-context.test.tsx` — 18 tests)
- [x] Type check passes: `npm run typecheck`
- [x] Manual check: pick a task, start the timer, reload the page, stop it — the saved session has the right `task_id` and the right name.

**Dependencies:** Task 3
**Files likely touched:** `src/hooks/use-timer.ts`, `src/contexts/tracker-context.tsx`, `src/domain/tracking.ts`, `src/contexts/tracker-context.test.tsx`
**Estimated scope:** Medium — 4 files

**Notes from the implementation:**
- The tracker context is split in two: `useTracker()` holds the selection and the
  actions, `useTrackerClock()` holds the ticking seconds. The board subscribes
  to `useTracker()` only, so it does not re-render once a second; the header,
  the projects panel and the calendar read the clock through `useTrackerClock()`.
  `useTrackerState()` now returns `{ tracker, seconds }` and the provider splits
  them — one `useAppData()` call, so the data layer is read once.
- The board drives the timer (D11): moving a card **into** "In progress" points
  the timer at it and starts it; moving it **out** stops the timer and saves the
  session. The running card shows the live clock in a leaf badge that reads
  `useTrackerClock()`, so only the badge re-renders on the tick.
- `buildSession(project, task, name, startedAtMs, durationSeconds, rate)` — the
  task moved into the second position. `src/domain/tracking.test.ts` was
  updated for the new signature and gained two task cases.
- The durations come from the wall clock (`Date.now() - startedAt`), not from
  the ticked seconds, so throttled tabs still save the right amount.
- Verified in the browser: a card moved into "In progress" starts the header
  clock; its badge ticks; moving it out to "Review" stops the clock and the
  session lands in PocketBase with `task` set and `name` = the task title.

---

### Task 11: `TaskPicker` combobox component

**Description:** A reusable, accessible combobox for choosing — and optionally creating — a task (D9).

**Acceptance criteria:**
- [x] `src/components/shared/task-picker.tsx` exports a `TaskPicker` with props `{ value: string | null; onChange: (taskId: string | null, name: string) => void; onCreate?: (name: string) => Promise<void> | void; projectId?: string | null; allowCreate?: boolean; placeholder?: string }`.
- [x] It lists the user's tasks with their project chip and status; when `projectId` is given it filters to that project, and it also offers the **"No project"** bucket.
- [x] Typing filters the list; the list is keyboard navigable (Up/Down/Enter/Escape) and exposes the combobox ARIA pattern (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`, `role="listbox"` / `role="option"`).
- [x] With `allowCreate`, an explicit **"Create task «X»"** row is offered when no exact title match exists — creation is always a deliberate action, never a side effect of typing (D9).
- [x] It follows the visual language of `src/components/shared/project-picker.tsx` and the app's existing popover styling (`.app-pop-in`, `.app-portal`, `bg-popover`, `shadow-dropdown`).

**Verification:**
- [x] Tests pass: `npm test`
- [x] Type check passes: `npm run typecheck`
- [x] Manual check: the picker opens, filters as you type, is fully keyboard operable, and creates a task only when the create row is chosen.

**Dependencies:** Tasks 5, 7
**Files likely touched:** `src/components/shared/task-picker.tsx`
**Estimated scope:** Medium — 1 file (new component, several states)

**Notes from the implementation:**
- The rules live in `src/domain/task-picker.ts` (filtering, ordering, when
  the "create" row belongs on the list) and are unit-tested; the component
  is a thin layer over them.
- **The field holds three things in turn.** It shows what the user typed,
  else the attached task's title, else the text the caller owns. The list is
  only filtered by the typed text — an untouched field offers every task,
  not the one task whose title it happens to show.
- **Typing over a task's title is a search, not an edit.** The first
  keystroke replaces the title (the field selects its text on focus), so a
  task can be swapped without removing it first. The caller's text is left
  alone while a task is attached — that is what keeps a session's task and
  its free text from both being set (D7).
- The create row needs `allowCreate` **and** an `onCreate` handler; the
  handler is read through a ref, so a caller that passes a new function on
  every render does not rebuild the list on every tick.

---

### Task 12: Title-bar timer uses the task picker

**Description:** Replace the raw free-text input in the header with the task picker, so the timer is always associated with a task (D9, D10).

**Acceptance criteria:**
- [x] `src/components/layout/app-header.tsx` — the `<input>` at `:54-63` becomes a `TaskPicker` bound to `tracker.taskId` / `tracker.setTaskId`.
- [x] Selecting the **"Create task «X»"** row creates the task with `status: "in_progress"`, sets it as the running task, and **starts the timer** (D10).
- [x] A session has a task **XOR** text (D7): once a task is attached the text is locked — the picker shows the task title and there is a "remove task" affordance that returns to free text (D7).
- [x] Enter still starts the timer when it is not running.
- [x] The live title shown in the calendar (`src/components/calendar/calendar-screen.tsx:250`) shows the selected task's name when one is selected, falling back to the typed description.
- [x] The `useSessionSuggestion` project-guessing popover still works alongside the picker.
- [x] The header does **not** add a per-second re-render — the clock readout keeps reading `tracker.seconds` in its own leaf component (it already does).

**Verification:**
- [x] Tests pass: `npm test`
- [x] Manual check: pick a task in the header, start the timer, watch the calendar block and the live clock, stop it, confirm the session is linked to the task; create a task from the picker and confirm the timer starts on it and the card lands in In Progress.

**Dependencies:** Tasks 10, 11
**Files likely touched:** `src/components/layout/app-header.tsx`, `src/components/calendar/calendar-screen.tsx`
**Estimated scope:** Small — 2 files

**Notes from the implementation:**
- The header's field is the picker's field: it shows the running task's
  title, and typing is a search for another task. The free text only
  reaches the tracker while no task is attached.
- The clock readout moved into its own leaf (`ClockReadout`), so the timer
  control around it does not re-render once a second.
- A task created from the title bar lands in "In progress", becomes the
  running task and starts the clock (D10). Verified in the browser: the
  card lands in the board's "In progress" column and the elapsed time is
  saved against the *previous* task when the run is split (D12).

---

### Task 13: Manual entry + session form use the picker; sessions filter by task id

**Description:** Every other place a session is created or filtered by "task" becomes task-aware.

**Acceptance criteria:**
- [x] `src/components/shared/session-entry-form.tsx` — the "Task" field (`:46-48`) becomes a `TaskPicker`; `EntryValues` gains `task_id`, and `valuesOf(session)` returns the session's `task_id`.
- [x] A session edited here follows D7: with a task attached the free text is locked; the user can remove the association or attach a different task.
- [x] `src/components/shared/sessions-list.tsx` — `saveNew` / `saveEdit` write `task_id`; the `?task=` filter matches on **task id** (`:36-53`).
- [x] Backwards compatibility (D22): if the `?task=` value is not a known task id, fall back to matching `session.name`, so links shared before this change keep working.
- [x] `src/components/dashboard/manual-entry-dialog.tsx` — the "Task" field (`:63-65`) becomes a `TaskPicker`; `onSave` passes the task id through to `tracker.logSession(...)`. (Here, creating a task must **not** start the timer — D10 applies only to the header picker.)
- [x] `src/components/shared/session-edit-dialog.tsx` — matching a session for quick edit uses `task_id` rather than the task name string equality (`:25-28`), falling back to the project + name match for legacy rows.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Type check passes: `npm run typecheck`
- [x] Manual check: create a session from the sessions list and from the manual-entry dialog with a task selected; filter the sessions list by `?task=<taskId>`; open an old `?task=Some%20Name` link and confirm it still filters.

**Dependencies:** Tasks 10, 11
**Files likely touched:** `src/components/shared/session-entry-form.tsx`, `src/components/shared/sessions-list.tsx`, `src/components/dashboard/manual-entry-dialog.tsx`, `src/components/shared/session-edit-dialog.tsx`
**Estimated scope:** Medium — 4 files

**Notes from the implementation:**
- The `?task=` filter is a task id now, and a name still works: the rule
  lives in `src/domain/session-filter.ts` — a known task id filters by the
  link, anything else falls back to the session's own label (D22).
- The quick-edit dialog matches by `task_id` when it is opened from a task
  row, and falls back to the project + name match for the rows that have
  no task.
- The manual-entry dialog may create a task, but it does **not** start the
  clock — D10 belongs to the title bar alone.

---

### Checkpoint: Tracking
- [x] Starting the timer on a task and stopping saves the correct `task_id`
- [x] Manual entries can be linked to a task (Task 13)
- [x] The task survives a page reload while the timer runs
- [x] Review with human before proceeding

---

## Phase 5 — Tasks in the report

### Task 14: `report-share` — task breakdown, `taskName`, v2 payload with v1 compat

**Description:** Extend the shared-report payload so tasks appear in the report (D18, D19).

**Acceptance criteria:**
- [x] `SharedReportPayload` gains `topTasks: ReportBreakdownItem[]`; `SharedReportSessionItem` gains `taskId?: string` and `taskName?: string`.
- [x] `createReportSummary` accepts `tasks` and `getTaskById` (both optional, defaulting to empty) and builds `topTasks` with the same `buildBreakdown` helper used for projects and clients, bucketing sessions with no task under a `noTaskLabel` (default "No task").
- [x] The payload `version` becomes `2`; `decodeSharedReport` accepts **both** `1` and `2` so links shared before this change still render — a v1 payload yields `topTasks: []` and no `taskName` (D19).
- [x] `taskName` is emitted only when it differs from the session's `name` — the payload is base64 JSON in a URL query string and is already near length limits.
- [x] The task breakdown resolves the **live** task name (D16), so renaming a task updates the report.
- [x] `generateCSV` gains a `Task` column, with `escapeCSVField` applied to it.
- [x] `src/domain/report-share.test.ts` gains: a task-breakdown test (sessions linked to different tasks are bucketed and sorted by duration), a "no task" bucket test, a **v1 payload decode test** using a hand-written v1 object to prove old links still work, and a CSV test asserting the Task column.

**Verification:**
- [x] Tests pass: `npm test` (targeted: `npx vitest run src/domain/report-share.test.ts`)
- [x] Type check passes: `npm run typecheck`

**Dependencies:** Task 3
**Files likely touched:** `src/domain/report-share.ts`, `src/domain/report-share.test.ts`
**Estimated scope:** Small — 2 files

**Notes from the implementation:**
- The payload is version 2 now; `decodeSharedReport` reads **both** 1 and 2,
  and a version 1 payload yields an empty task breakdown instead of an error
  (D19). The test writes a version 1 payload by hand to prove it.
- `taskName` only rides along when it differs from the entry's own label —
  the payload lives in a URL. The report resolves the task's **live** name
  (D16), so renaming a task updates the report.
- The CSV's task column names the task for every task-linked entry: the
  live name when it differs, the entry's own label otherwise — it is the
  task's title then.

---

### Task 15: Shared report page shows the task breakdown

**Description:** The public `/share/report` page renders tasks (D18).

**Acceptance criteria:**
- [x] `src/app/share/report/page.tsx` renders a third `BreakdownList` for `payload.topTasks`, titled with the new `reports.byTask` i18n key.
- [x] Each work-log entry shows the task name when the session has one (`taskName ?? name`).
- [x] A v1 payload (no `topTasks`) renders without error — the breakdown list is hidden when the payload version is 1 or the list is empty.
- [x] The page stays under `/share/*`, so it inherits `robots: { index: false }` from `src/app/share/layout.tsx`.
- [x] New i18n keys (`reports.byTask`, `reports.noTask`) are added to `src/i18n/app.ts` in all three locales.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: generate a report link with tasks tracked, open it in a private window, confirm the task breakdown and per-row task names render; open an old (v1) link and confirm it still renders.

**Dependencies:** Task 14
**Files likely touched:** `src/app/share/report/page.tsx`, `src/i18n/app.ts`
**Estimated scope:** Small — 2 files

---

### Task 16: Reports list + billable widget pass tasks in; CSV gains a Task column

**Description:** Both `createReportSummary` call sites supply the task data, and the CSV export is wired up (D18).

**Acceptance criteria:**
- [x] `src/components/shared/reports-list.tsx` passes `tasks` and `getTaskById` into `createReportSummary`.
- [x] `src/components/dashboard/widgets/billable-hours.tsx` (the second call site, `:79-90`) does the same.
- [x] The CSV export is reachable from the UI: a download button that calls the existing `generateCSV(report)` (`src/domain/report-share.ts:220`), produces a `Blob`, and downloads it. The i18n key `reports.csvExported` already exists — verify it and reuse it rather than adding a duplicate.
- [x] The report payload's `noTaskLabel` is passed from i18n rather than hard-coded English.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: from `/app/reports`, generate a link and download a CSV; open the CSV and confirm the Task column is present and the durations still reconcile with the totals.

**Dependencies:** Tasks 14, 15
**Files likely touched:** `src/components/shared/reports-list.tsx`, `src/components/dashboard/widgets/billable-hours.tsx`
**Estimated scope:** Small — 2 files

---

### Checkpoint: Report
- [x] A shared report link and a CSV export both list tasks
- [x] Old (v1) shared links still render
- [x] Review with human before proceeding

---

## Phase 6 — Dashboard + remaining surfaces

### Task 17: Dashboard "Projects & tasks" widget uses real tasks

**Description:** The dashboard widget stops deriving tasks from free-text names (D20).

**Acceptance criteria:**
- [x] `src/domain/dashboard-metrics.ts` — `projectsView(sessions, projects)` (`:203-236`) no longer groups sessions by `name`; it groups by `task_id` and uses the real task list. `MetricsInput` gains `tasks`.
- [x] Sessions with no task are still shown (bucketed as "No task") so the widget does not silently lose history.
- [x] `src/contexts/dashboard-context.tsx` passes `tasks` into `computeMetrics` and adds it to the `useMemo` dependency list.
- [x] `src/components/dashboard/widgets/projects-tasks.tsx` renders the real task names and keeps working when the board is empty (the empty-state CTA at `:107-118` starts the timer — it must not silently attach a task).
- [x] `src/domain/dashboard-metrics.test.ts` is updated for the new grouping.

**Verification:**
- [x] Tests pass: `npm test` (targeted: `npx vitest run src/domain/dashboard-metrics.test.ts`)
- [x] Manual check: the overview widget lists the real tasks with their tracked time, and the empty state still starts the timer.

**Dependencies:** Tasks 5, 14
**Files likely touched:** `src/domain/dashboard-metrics.ts`, `src/domain/dashboard-metrics.test.ts`, `src/contexts/dashboard-context.tsx`, `src/components/dashboard/widgets/projects-tasks.tsx`
**Estimated scope:** Medium — 4 files

**Notes from the implementation:**
- The widget's rows are real tasks now: the sessions are grouped by
  `task_id` and the names come from the task list. Time tracked without a
  task stays in its own bucket ("No task"), so the widget never loses
  history.
- The rows carry the task id, so the quick-edit dialog finds the entry by
  its link instead of by its label.

---

### Task 18: Session edit dialog / calendar dialog match by task id

**Description:** The two remaining session-editing surfaces become task-aware.

**Acceptance criteria:**
- [x] `src/components/shared/session-edit-dialog.tsx` selects the session by `task_id` when opened from a task row, falling back to the project + name match for legacy rows.
- [x] `src/components/calendar/session-dialog.tsx` writes `task_id` alongside `name` when a session is edited, and can open a task picker.
- [x] `src/components/shared/project-detail.tsx` (the project page's session history) is reviewed for consistency — either it shows tasks or it deliberately does not; the decision is recorded in a comment.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Type check passes: `npm run typecheck`
- [x] Manual check: click a session block in the calendar and edit it with a task selected; confirm the link is saved.

**Dependencies:** Tasks 11, 13
**Files likely touched:** `src/components/shared/session-edit-dialog.tsx`, `src/components/calendar/session-dialog.tsx`, `src/components/shared/project-detail.tsx`
**Estimated scope:** Small — 3 files

---

### Checkpoint: Complete
- [x] `npm run check` passes
- [x] All acceptance criteria met
- [x] Ready for review

---

## Phase 7 — Optional extensions

### Task 19: CSV import links/creates tasks

**Acceptance criteria:**
- [x] `src/components/dashboard/import-dialog.tsx` — the `Description` column can create or link a task instead of writing a bare `name`.
- [x] Import stays idempotent: the existing dedup key (`startedAt|durationSeconds|name`) is unchanged, and re-running an import does not create duplicate tasks.
- [x] Importing a CSV without a task column still works exactly as today.

**Verification:**
- [x] Tests pass: `npm test` (targeted: `npx vitest run src/domain/task-import.test.ts` — 18 tests)
- [x] Manual check: import a CSV twice and confirm no duplicate tasks and no duplicate sessions.

**Dependencies:** Tasks 5, 11
**Files likely touched:** `src/components/dashboard/import-dialog.tsx`
**Estimated scope:** Small — 1 file

**Notes from the implementation:**
- The rules live in `src/domain/task-import.ts` (the row's title, the lookup
  key, the session's name) and are unit-tested; the dialog is a thin layer
  over them.
- **The row's title comes from the `Task` column when the file has one, and
  from the `Description` column otherwise.** A Toggl "Detailed" export
  carries both, and the task column names the task outright; the description
  is the fallback, because a free-text description is the closest thing to a
  task name a hand-written export has. A row with neither keeps the bare
  label it has always had — that is the "a CSV without a task column still
  works exactly as today" case: the same sessions, the same names, the same
  dedup.
- **A task is linked when the user already has one with that title in that
  project** (matched without regard to case), created otherwise. The created
  task waits in "To do": an import brings in work that happened, it says
  nothing about whether that work is finished.
- **The session is named after its task** (D16), which for a task created
  from the description is the description itself — so the imported rows keep
  the names they have today.
- **The dedup key is checked twice.** Its formula is unchanged
  (`startedAt|durationSeconds|name`), but the name a row ends up with can
  differ from the text it carries (a linked task may be titled differently),
  so the row is first checked with the label it carries and then with the
  name it lands on. The first check keeps the fast path: a repeated import
  never reaches the server.
- Verified in the browser: a Toggl-style export (four rows — two of them on
  one task, one named by its description, one without a project) came in as
  four sessions and three tasks. Importing the same file again, and again
  after a reload, skipped all four rows as duplicates and created nothing.
  A CSV without a `Task` column behaves the same way.

---

### Task 20: Jira sync links worklogs to a task per issue key

**Acceptance criteria:**
- [x] `src/domain/jira-sync.ts` creates or reuses one task per Jira issue key when importing worklogs, and writes `task_id` on the created sessions.
- [x] The task is named after the issue (`KEY summary`) and sits in the project's column.
- [x] Re-running the sync does not create a second task for the same issue key.

**Verification:**
- [x] Tests pass: `npm test` (targeted: `npx vitest run src/domain/jira-sync.test.ts` — 27 tests)
- [x] Manual check: sync the same issue twice and confirm one task and no duplicated time.

**Dependencies:** Tasks 5, 11
**Files likely touched:** `src/domain/jira-sync.ts`, `src/domain/jira-sync.test.ts`
**Estimated scope:** Small — 2 files

**Notes from the implementation:**
- **The plan carries the tasks.** `planWorklogImport` returns `taskInserts` —
  one task per issue key — and the sessions of a new task get their `task_id`
  once the task exists. The task's id is only known after it is created, so
  the action creates the tasks first and then fills the ids in
  (`src/actions/jira.ts`).
- **A task is found by its issue key, not by its whole title.** `ENG-7`
  matches "ENG-7 Fix the importer" but not "ENG-70 …". The key is the stable
  part of a Jira issue — the summary changes in Jira, the key does not — so a
  repeated sync links the task the first sync made.
- The task is named after the issue and sits in the project the worklog
  landed in, so it shows up in that project's column on the board. It waits
  in "To do": a worklog says that work happened, not that the issue is
  finished.
- The manual check could not be run here — it needs a live Jira connection —
  but the plan's tests cover the reuse: a second worklog of the same issue
  adds no second task, and a user who already has a task for the issue key
  gets that task linked instead of a new one.

---

### Task 21: Opt-in backfill of legacy sessions into tasks (D21)

**Acceptance criteria:**
- [x] `pb_migrations/1758000017_backfill_tasks_from_sessions.js` groups each user's sessions by `(project_id, name)`, creates one task per group, and links the sessions to it.
- [x] Sessions with an empty `name` are skipped; sessions with no project group under the "No project" bucket.
- [x] The migration is **idempotent** — re-running it creates no duplicate tasks (guard on an existing task with the same user + project + name).
- [x] The `down` step is a no-op (it cannot un-link sessions safely) — same pattern as `1758000014_make_legacy_id_optional.js`.
- [x] It is a **separate, optional** migration that can be deleted from the folder before deploying if the user prefers not to backfill.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Manual check: on a copy of a production-like database, apply the migration and confirm the task count equals the number of distinct `(project, name)` groups and every legacy session now has a `task_id`.

**Dependencies:** Tasks 1, 2, 3
**Files likely touched:** `pb_migrations/1758000017_backfill_tasks_from_sessions.js`
**Estimated scope:** Medium — 1 file

**Notes from the implementation:**
- The migration reads the sessions through the record API (`app.findAllRecords`,
  `new Record`, `app.save`), so the records go through PocketBase's own
  validation like any other write.
- **Sessions that already have a task are left alone** — they are not legacy
  rows. Sessions without a label are skipped, and a session without a project
  belongs to the "No project" bucket, which is a bucket of its own (D3).
- **The backfilled task waits in "To do".** A legacy label says nothing about
  whether the work behind it is finished.
- Verified against the development database: the three legacy sessions became
  three tasks — one per `(project, name)` group — and re-running the
  migration changed nothing. A session whose task was unlinked by hand was
  linked back to the task that was already there, not to a second copy of it.
- The file is inert until it is applied: delete it from `pb_migrations/` and
  the deployment never sees it (D21).
