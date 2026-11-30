# Task Keys, Mentions & a Configurable Workflow — Task List

Plan: [`tasks/workflow-plan.md`](./workflow-plan.md) · Decisions K1–K9, S1–S10, M1–M5, E1–E7, H1–H3 in the plan are binding.

Builds on [`tasks/plan.md`](./plan.md) (decisions D1–D23 there stay binding).

**Verification commands**
- Type check: `npm run typecheck` · Lint: `npm run lint` · Tests: `npm test` (Vitest)
- Full gate: `npm run check` (typecheck → lint → test → build)
- PocketBase: `docker compose up -d` applies `pb_migrations/` on container start
- Dev app: `npm run dev`

---

## Phase 1 — The fixes

Three defects found while reviewing the import/export implementation. Each one
corrupts data silently, and each one blocks a later phase. Shippable on its own.

### Task 1: The server enforces the export version ceiling

**Description:** `parseExportDocument` refuses a file whose `version` is newer
than the app understands (`src/domain/data-transfer.ts:277`), but the import
route validates the body with `ImportRequestSchema` alone — `version:
z.number().int()` (`src/app/api/data/import/route.ts:22`). A file written by a
newer Logr passes the server and is imported. The route's own comment says the
browser's copy "is never the gate".

**Acceptance criteria:**
- [ ] `src/domain/data-transfer.ts` exports a check the server can use: `isSupportedVersion(version: number): boolean`, true for `1 <= version <= EXPORT_VERSION`.
- [ ] `parseExportDocument` uses it (one source of truth for the ceiling).
- [ ] `src/app/api/data/import/route.ts` rejects a document whose `version` is outside the range with `400 { error: "bad_request" }` — the same answer as any other schema failure, so the route leaks nothing about the format.
- [ ] A version 0 file is refused too — it is not a version this app ever wrote.
- [ ] The refusal is logged server-side (the version that was asked for) so a user who hits it can be helped.

**Verification:**
- [ ] `npm test` — a test asserts a version 2 document is refused by the server's check when `EXPORT_VERSION` is 1.
- [ ] Manual check: `curl -X POST /api/data/import` with a hand-written `{"format":"logr-export","version":99,"clients":[]}` body → `400`.

**Dependencies:** none
**Files likely touched:** `src/domain/data-transfer.ts`, `src/app/api/data/import/route.ts`, `src/domain/data-transfer.test.ts`
**Estimated scope:** Small — 2 files

---

### Task 2: A task whose project is missing is skipped, not created in the wrong bucket

**Description:** In the import, a task pointing at a project the file does not
carry is counted as `skipped++` **and** created anyway with `project_id: null`
(`src/lib/data-transfer-server.ts:566-577`). It lands in the "no project"
bucket, where its match key is `taskKey(null, name)` — the same key a genuine
no-project task has. The import then *matches* it against a real task of that
title and folds two different tasks into one. The count also lies: the record
is reported as skipped and written.

**Acceptance criteria:**
- [ ] A task whose `project_id` is set but not resolvable is **skipped** — counted once, not written. The relation it pointed at is missing, exactly like a project whose client is missing (`src/lib/data-transfer-server.ts:551-556`).
- [ ] The reason is distinguishable: the outcome reports it separately from "an equivalent record was already there", because the two mean different things to the person importing.
- [ ] A task with `project_id: null` — a genuine "no project" task — is still created, and is still matched against an existing no-project task of the same title (that matching is correct and is what makes a repeated import a no-op).
- [ ] `skipped` in the `ImportOutcome` counts each skipped record **once**.
- [ ] A regression test covers the whole chain: a file with a project-less task and a same-titled task in the account produces two distinct tasks, not one.

**Verification:**
- [ ] `npm test` — the regression test above.
- [ ] Manual check: import a file whose task points at a project the file lacks; the count and the account both agree.

**Dependencies:** none
**Files likely touched:** `src/lib/data-transfer-server.ts`, `src/domain/data-transfer.ts` (the outcome shape)
**Estimated scope:** Small — 2 files

---

### Task 3: The export keeps what it drops today

**Description:** The export is lossy in three ways that matter to a
reconstruction: no `updated_at` on any record, no `jira_project_mappings`
(the mappings are configuration, not credentials — the credentials stay), and
no indication of which scope a project numbers its tasks in (that arrives in
phase 2).

**Acceptance criteria:**
- [ ] `updated_at` is carried for clients, projects, tasks, sessions, invoices and settings, and written back on import. It is optional in the schema, so a version 1 file still parses.
- [ ] `jira_project_mappings` are exported and imported. The `jira_connections` (which hold an access and a refresh token) are **not** — they stay in the account they were set up in.
- [ ] The import writes `original_created_at` / `original_updated_at` the way the other records already do, so the imported records keep their true timestamps instead of the import time.
- [ ] A test asserts the exported document holds no credential field — a guard against a future export leaking a token.

**Verification:**
- [ ] `npm test` — the export shape is asserted field by field.
- [ ] Manual check: export, wipe the account's settings, import; the timestamps are the original ones.

**Dependencies:** Task 2 (the outcome shape is shared)
**Files likely touched:** `src/lib/data-transfer-server.ts`, `src/domain/data-transfer.ts`, `src/lib/pocketbase-mappers.ts`
**Estimated scope:** Medium — 3 files

---

## Phase 2 — The board stops driving the clock

### Task 4: Moving a card does not start the timer

**Description:** Today, dropping a card into `in_progress` **starts the live
timer** on that task, and moving it out stops and saves the session
(`src/components/tasks/task-board.tsx:116-121`, decision D11 in
[`tasks/plan.md`](./plan.md)). That couples a *filing* action to a *clock*.

**A task in "In progress" does not start the timer.** The column says where the
work is; the clock says whether it is being timed. Starting the clock is an
explicit act — the Start button, the title bar's picker, the shortcut.

**Acceptance criteria:**
- [ ] Dropping a card into the `in_progress` column does **not** start the timer, and does not point the timer at the task.
- [ ] Moving a card **out of** `in_progress` no longer stops and saves the session either. The board does not touch the clock in either direction.
- [ ] A task can still be **pointed at** explicitly: picking it in the title bar's picker sets the clock's target and starts it (D10 stays). The title-bar path is unchanged.
- [ ] The **split** rule (D12) stays wherever the clock's target is changed by hand — picking a different task in the title bar while the clock runs still saves the elapsed time against the old task.
- [ ] The board keeps the one thing it still needs: the **running card's badge** (`tracker.taskId` and `tracker.running`), so the card the clock runs against is still marked. The board still reads only `tracker.taskId` / `tracker.running` and never `tracker.seconds` (`CLAUDE.md`).
- [ ] The task card's **"Move to" menu** offers a way to start the clock against a task, so the capability the board loses is one click away rather than gone. It is an explicit action, clearly labelled, and it does not move the card.
- [ ] The board's "Move to" menu does **not** grow a second, near-identical entry that differs only in whether the card moves — one is "move", the other is "start the clock".
- [ ] The task dialog gains no timer control — the clock lives in the title bar, and a second clock in a dialog is a second source of truth.

**Verification:**
- [ ] `npm test` passes; `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: drop a card into "In progress" — the clock does not start and the running badge does not appear. Drop it out — the clock keeps running against whatever task it was running against.
- [ ] Manual check: pick a task in the title bar and press Start — the clock runs against it, and the card shows the badge.
- [ ] Manual check: with the clock running against task A, pick task B in the title bar — the time so far is saved against A and the clock carries on for B (the split, D12).

**Dependencies:** none
**Files likely touched:** `src/components/tasks/task-board.tsx`, `src/components/tasks/task-card.tsx`
**Estimated scope:** Small — 2 files

**Notes:**
- This **amends D11** in [`tasks/plan.md`](./plan.md), which made the board
  drive the timer in both directions. D12 (the split) is untouched — it
  describes what happens when the clock's *target* changes, not the board.
- The reason the two are separated: with the board no longer starting the
  clock, the `active` role in the workflow (S4) stops meaning "the column that
  starts the timer". It becomes "the column a task sits in while it is being
  worked on" — a label, not a trigger. That is what makes the configurable
  workflow possible at all: a status is a place, and the timer is a separate
  decision.
- The timer already survives a reload (`src/hooks/use-timer.ts`), so a clock
  left running while the user rearranges the board keeps running and keeps its
  target. Nothing is lost by decoupling.

---

## Phase 3 — Task keys

### Task 5: The key column and the scopes

**Description:** A task carries a `key` — a stable, human-facing identifier
(`mxs-00001`) (K1). It is produced by a **scope**: a project, or the account's
"no project" bucket (K3). The prefix is configured per project (K4); a scope
with an empty prefix produces no keys, so opting in is explicit.

**Acceptance criteria:**
- [ ] `pb_migrations/<ts>_add_task_keys.js` adds `projects.task_key_prefix` (text) and `projects.task_key_next` (number), `user_settings.task_key_prefix` (text) and `user_settings.task_key_next` (number), and `tasks.key` (text).
- [ ] The migration sets `task_key_next` to 1 on every existing project and on the settings row — the counters start at 1, so the first key is `00001`.
- [ ] The migration is idempotent in the way the repo's migrations are: re-running it does not reset a counter that has moved.
- [ ] `tasks.key` gets a **unique index on `(user, key)`** (K2). PocketBase stores an unset text field as `""`, so the index must be a partial one: `CREATE UNIQUE INDEX idx_tasks_key ON tasks (user, key) WHERE key != ''`.
- [ ] `src/types/database.ts` gains `key: string | null` on `Task`, `task_key_prefix: string | null` and `task_key_next: number` on `Project` and `UserSettings`.
- [ ] `src/lib/pocketbase-mappers.ts` maps all four columns in both directions, following the `defined()` pattern so a partial update never blanks them.

**Verification:**
- [ ] `npm run typecheck` passes.
- [ ] `docker compose up -d` applies the migration; the indexes exist.

**Dependencies:** Phase 1
**Files likely touched:** `pb_migrations/<ts>_add_task_keys.js`, `src/types/database.ts`, `src/lib/pocketbase-mappers.ts`
**Estimated scope:** Medium — 3 files

---

### Task 6: `src/domain/task-keys.ts` — the pure rules

**Description:** The formatting and matching rules, pure and unit-tested, in the
shape of `src/domain/task-board.ts` (H1).

**Acceptance criteria:**
- [ ] `formatKey(prefix: string, number: number): string` — `("mxs", 1) === "mxs-00001"`, zero-padded to five digits. A number above 99999 grows rather than truncating.
- [ ] `parseKeyNumber(key: string): number | null` — the number out of a key, or null when the key does not carry one.
- [ ] `keyScopeFor(task, projects)` — the scope a task's key comes from: its project, or the "no project" bucket.
- [ ] `nextKey(scope)` — the key a scope hands out next, or null when the scope has no prefix (K3).
- [ ] `isKeyTaken(key, existingKeys)` — the uniqueness check the index also enforces.
- [ ] `keyMatchesIssueKey(taskKey, issueKey)` — the exact comparison the Jira sync needs (K8).
- [ ] Every function is pure: no I/O, no React.

**Verification:**
- [ ] `npm test` — `src/domain/task-keys.test.ts` covers the formatting, the padding, the empty-prefix case and the round trip.

**Dependencies:** Task 5
**Files likely touched:** `src/domain/task-keys.ts` (new), `src/domain/task-keys.test.ts` (new)
**Estimated scope:** Small — 2 files

---

### Task 7: Key allocation for every creation path

**Description:** The allocation happens in **one** place, so every path that
creates a task gets a key: the board dialog, the title-bar picker, the CSV
import, the Jira sync, the MCP `create_task` tool when it lands, and the
data-transfer import (K6).

**Acceptance criteria:**
- [ ] `src/lib/task-key-server.ts` exports the allocation: read the scope's prefix and counter, produce the key, write the task, and on a unique violation re-read the counter and try the next number (up to 5 attempts).
- [ ] The counter is bumped **after** the task is written. A create that fails costs a number, not a key (K6).
- [ ] A scope with an empty prefix produces a task with **no key** — no error, no empty string written (K3).
- [ ] An explicitly supplied key is used as given and is never overwritten (K7).
- [ ] `src/actions/tasks.ts`'s `create` runs the allocation. Every other creation path goes through it rather than writing a task directly.
- [ ] The data-transfer import writes tasks through the same allocation, so an imported task gets a key in the target account the same way a created one does — unless the file carries one, in which case the file's key is preserved (E6, K9).
- [ ] Two concurrent creates of the same project produce **two different keys** — the second one retries.

**Verification:**
- [ ] `npm test` — a test creates two tasks in the same scope and asserts two distinct keys.
- [ ] Manual check: create five tasks in one project; the keys are `mxs-00001` … `mxs-00005`.
- [ ] Manual check: delete `mxs-00003`, create another task; the new one is `mxs-00006`, never `mxs-00003` (K5).

**Dependencies:** Tasks 5, 6
**Files likely touched:** `src/lib/task-key-server.ts` (new), `src/actions/tasks.ts`, `src/lib/data-transfer-server.ts`
**Estimated scope:** Medium — 3 files

---

### Task 8: The key on the card, in the dialog and in the picker

**Description:** A key the user cannot see is a key the user cannot use — and
a key the user cannot type is a key the user cannot mention (phase 4).

**Acceptance criteria:**
- [ ] The task card shows the key next to the title, in a monospace face, in a muted colour.
- [ ] The task dialog shows the key as a **read-only** field. It is generated, not typed — except when the user wants a specific one, in which case an explicit key can be set (K7).
- [ ] The board's search matches the key as well as the title and the description.
- [ ] The task picker shows the key next to each option, and matches a typed key.
- [ ] The key never changes on its own: renaming a task leaves the key alone.
- [ ] The card's layout still holds at the narrowest column width — the key truncates, it does not push the title out.

**Verification:**
- [ ] `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: rename a task; the key is unchanged.

**Dependencies:** Task 7
**Files likely touched:** `src/components/tasks/task-card.tsx`, `src/components/tasks/task-dialog.tsx`, `src/components/shared/task-picker.tsx`, `src/domain/task-board.ts` (the search match)
**Estimated scope:** Medium — 4 files

---

### Task 9: The Jira sync matches on the key

**Description:** The sync currently guesses: it names a task `ENG-7 Fix the
importer` and finds it again by matching the **title prefix**
(`findTaskByIssueKey`, `src/domain/jira-sync.ts:176-188`) — which is why the
code has to explain why `ENG-7` matches that title but not `ENG-70 …`. With a
key column the match becomes exact (K8).

**Acceptance criteria:**
- [ ] The synced task carries `key = <issue key>` (`ENG-7`).
- [ ] The sync finds an existing task by **exact key match** first.
- [ ] It falls back to the title-prefix matcher for a task synced **before** this plan, which has no key — so the first sync after the upgrade links the old task instead of creating a second one.
- [ ] The key is not overwritten when the task already has one that differs (K7).
- [ ] A Jira project key can seed a project's `task_key_prefix`, so a project mapped to `ENG` produces `ENG-00001`, `ENG-00002` — the two id schemes agree.
- [ ] The existing `jira-sync.test.ts` cases still pass, plus new ones for the exact match and the fallback.

**Verification:**
- [ ] `npm test` — `src/domain/jira-sync.test.ts` covers both match paths.
- [ ] Manual check: sync the same issue twice; one task, no duplicate (needs a live Jira connection — the plan's tests cover the reuse).

**Dependencies:** Tasks 6, 7
**Files likely touched:** `src/domain/jira-sync.ts`, `src/domain/jira-sync.test.ts`, `src/actions/jira.ts`
**Estimated scope:** Medium — 3 files

---

### Task 10: A project settings form

**Description:** The prefix is configured per project (K4), and **there is no
project edit form anywhere in the app today** — `updateProject` has exactly one
call site (the rate dialog), `projects.edit` exists in the i18n and is unused,
and `project-detail.tsx` is read-only. The prefix needs somewhere to live.

**Acceptance criteria:**
- [ ] `src/components/shared/project-detail.tsx` gains an **Edit** button that opens a dialog.
- [ ] The dialog edits the project's name and its **key prefix** — the prefix field says what it does ("tasks in this project are numbered `mxs-00001`") and shows the next number that will be handed out.
- [ ] It edits the project's status too, while it is open: `status` is displayed on the detail page today and is editable nowhere (the `projects.edit` key exists for exactly this).
- [ ] The prefix can be cleared, which stops the project producing keys (K3). The dialog says what that means before it is saved.
- [ ] The no-project bucket's prefix is edited in **Settings**, next to the workflow (phase 3).
- [ ] The existing rate dialog keeps working — the new dialog does not replace it.

**Verification:**
- [ ] `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: set a project's prefix, create a task in it, see the key.

**Dependencies:** Tasks 5, 7
**Files likely touched:** `src/components/shared/project-detail.tsx`, `src/components/shared/project-settings-dialog.tsx` (new)
**Estimated scope:** Medium — 2 files

---

## Phase 4 — The configurable workflow

### Task 11: The workflow lives in the settings

**Description:** The status list becomes account-level data (S1), edited in
Settings. The default is today's five with the same slugs (S2), so every
existing task row stays valid and the existing translations keep working.

**Acceptance criteria:**
- [ ] `pb_migrations/<ts>_add_task_workflow.js` adds `user_settings.task_workflow` (json) and changes `tasks.status` from a `select` to a `text` field (S5).
- [ ] The migration **reads every task's status out, changes the field, and writes the values back** — PocketBase may drop the column on a type change, so the values are carried across explicitly. The migration asserts it read as many values as it wrote; a silent loss fails the deploy, not the user.
- [ ] The migration leaves the `status` index in place, recreated on the text column.
- [ ] `src/domain/task-workflow.ts` exports the `WorkflowStatus` and `TaskWorkflow` types, `DEFAULT_WORKFLOW` (the five, exactly as the board has them), and `parseWorkflow(raw): TaskWorkflow` — the one place an untrusted workflow is validated. A workflow that does not parse falls back to the default.
- [ ] `parseWorkflow` guarantees the invariants the rest of the code assumes: at least one status; **exactly one** `active` and exactly one `done`; every status has a non-empty id; the ids are unique; `defaultStatus` names a status that exists.
- [ ] `src/types/database.ts` — `TaskStatus` becomes `string` (a slug, not an enum). `Task.status` is a `string`.
- [ ] `user_settings.task_workflow` is optional, and absent means the default workflow — a user who never opens the settings sees exactly the board they have today.
- [ ] The workflow rides the existing settings context: `useAppData().settings` already carries the row, so no new fetch.

**Verification:**
- [ ] `npm test` — `src/domain/task-workflow.test.ts` covers the default, a valid custom workflow, a workflow with two `active` statuses (rejected), a workflow with an unknown `defaultStatus` (rejected) and a malformed one (falls back).
- [ ] `docker compose up -d` applies the migration; every existing task still has its status.

**Dependencies:** Phase 3
**Files likely touched:** `pb_migrations/<ts>_add_task_workflow.js`, `src/domain/task-workflow.ts` (new), `src/domain/task-workflow.test.ts` (new), `src/types/database.ts`
**Estimated scope:** Medium — 4 files

---

### Task 12: The board takes the status list as a parameter

**Description:** `TASK_STATUSES` is deleted (S8). Every domain function that
groups, moves or sorts by status takes the workflow's list instead. The board
keeps its shape — five columns is the default, not the rule (H2).

**Acceptance criteria:**
- [ ] `src/domain/task-board.ts` — `TASK_STATUSES` is gone. `groupTasksByStatus`, `moveTask`, `dropPlacement`, `resolveStoredIndex` and `statusOfDroppableId` take the list of status ids.
- [ ] `groupTasksByStatus` returns a column per status in the workflow's order.
- [ ] A task whose status is **not** in the workflow falls into `defaultStatus` rather than disappearing (S7) — the board must never hide a task.
- [ ] `src/domain/task-picker.ts` sorts by the workflow's column order rather than a constant.
- [ ] The board touches **no** timer behaviour. Phase 2 already removed the card-drop coupling (T1, T2), so there is no `tracker.start()` / `tracker.stop()` left in the move path to parameterise — the board only reads `tracker.taskId` / `tracker.running` to mark the running card.
- [ ] The `active` role is a **label**, not a trigger (T5): it marks the column the work sits in. No column starts the clock.
- [ ] The board renders the column's **label** — the user's own text when there is one, the built-in translation when there is not.
- [ ] A workflow with three columns renders three columns; one with six renders six. The board's horizontal scroll already handles it.
- [ ] `src/components/tasks/task-column.tsx` shows the WIP count `n / limit` when the status has a limit (S10).
- [ ] Moving a card into a column that is over its limit shows a warning and **does not block** the move (S10).
- [ ] The board keeps its per-tick discipline (`CLAUDE.md`): the workflow arrives through the data context, never through `useTracker()`, and the per-item work stays outside the per-column loop.

**Verification:**
- [ ] `npm test` — `src/domain/task-board.test.ts` is rewritten against the parameterised functions; a custom three-status workflow groups correctly; a task with an unknown status lands in `defaultStatus`.
- [ ] `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: edit the workflow in the settings, reload the board, the columns changed.

**Dependencies:** Task 11
**Files likely touched:** `src/domain/task-board.ts`, `src/domain/task-board.test.ts`, `src/domain/task-picker.ts`, `src/components/tasks/task-board.tsx`, `src/components/tasks/task-column.tsx`, `src/components/tasks/task-card.tsx`
**Estimated scope:** Large — 6 files

---

### Task 13: Every default status stops being a literal

**Description:** Four call sites hard-code a status: the board dialog
(`"todo"`, `src/components/tasks/task-dialog.tsx:50`), the title-bar picker
(`"in_progress"`, `src/components/layout/app-header.tsx:65`), the CSV import
(`"todo"`, `src/domain/task-import.ts:64`) and the Jira sync (`"todo"`,
`src/domain/jira-sync.ts:206`). With a configurable workflow, a hard-coded
literal is a task in a column the user may have deleted.

**Acceptance criteria:**
- [ ] The board's **New task** dialog uses the workflow's `defaultStatus` (S6).
- [ ] The title-bar picker creates in the `active` status (S6) — the picker's task starts the clock, so it belongs in the column that means "being worked on". The clock still starts there: that is an **explicit act** by the user (T3), not a consequence of the column.
- [ ] The CSV import and the Jira sync use `defaultStatus` too.
- [ ] A workflow with no `active` status is rejected by `parseWorkflow` (S4) — the title bar's create row needs the column to exist.
- [ ] The i18n keys `tasks.<status>` keep working for a status with no custom label, in all three locales.

**Verification:**
- [ ] `npm test` — the import and sync modules take the status as a parameter and are tested with a custom workflow's `defaultStatus`.
- [ ] Manual check: set `defaultStatus` to `review`; a new task from the board lands in Review.

**Dependencies:** Tasks 11, 12
**Files likely touched:** `src/components/tasks/task-dialog.tsx`, `src/components/layout/app-header.tsx`, `src/domain/task-import.ts`, `src/domain/jira-sync.ts`, `src/actions/jira.ts`
**Estimated scope:** Medium — 5 files

---

### Task 14: The settings editor for the workflow

**Description:** The status list is edited in **Settings** (S1) — the user said
so, and it is the right place: it is an account-level setting, and the settings
page already holds the account's other configuration.

**Acceptance criteria:**
- [ ] `src/components/shared/settings-form.tsx` gains a **Workflow** section: the status list, in order.
- [ ] Each status can be **renamed** (its label), **reordered**, and given a **WIP limit**.
- [ ] A status can be **added** and **removed**. Removing one moves its tasks to `defaultStatus` (S7) — the dialog says how many tasks that affects, before the removal is confirmed.
- [ ] The `active` and `done` roles are chosen from the list, one each. The UI makes it impossible to save a workflow with two `active` statuses (S4).
- [ ] The **no-project bucket's key prefix** is edited here too (K4), next to the workflow.
- [ ] A status that carries tasks cannot be given a role that would strand them; the removal path handles it (S7).
- [ ] The form writes through `updateSettings`, which the data context already applies — the board sees the new workflow on the next render.
- [ ] Every string is in `src/i18n/app.ts` in **all three** locales (`en` / `uk` / `ru`).
- [ ] A custom label is **user data, not an i18n key** — it is stored and rendered as written.

**Verification:**
- [ ] `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: rename a column, add a column, remove a column that holds tasks; the tasks are moved and the board shows the new list.
- [ ] Manual check: the i18n keys are present in `en`, `uk` and `ru`.

**Dependencies:** Tasks 11, 12
**Files likely touched:** `src/components/shared/settings-form.tsx`, `src/components/shared/workflow-editor.tsx` (new), `src/i18n/app.ts`
**Estimated scope:** Large — 3 files

---

## Phase 5 — Mentions and relations

### Task 15: `@key` mentions in a description

**Description:** A task mentions another by writing its key in the
description: `@mxs-00001` (M1). It renders as a chip that links to the task
(M2). A prose mention stores nothing extra — it is resolved by key at render
time against the loaded task list.

**Acceptance criteria:**
- [ ] `src/lib/remark-task-mentions.ts` — a remark plugin that visits the text nodes and turns `@<key>` into a link to `/app/tasks?task=<id>`, using a key → task map closed over from the loaded list.
- [ ] An **unknown key stays plain text** — a mention never breaks the page, and never renders as a link to nothing (M2).
- [ ] A mention inside a code block or an inline code span is **not** a mention.
- [ ] The chip is styled as the app's own tokens — a mention reads as part of the text.
- [ ] `unist-util-visit` becomes a direct dependency (it is already in the tree as a dependency of `react-markdown`).
- [ ] The compact renderer (the task card's two-line summary) shows the mention as plain text, not a chip — a chip in a clamped line is noise.
- [ ] A mention of the task itself is not offered by the picker.

**Verification:**
- [ ] `npm test` — the plugin is tested against a markdown fixture: a mention becomes a link, an unknown key does not, a mention in a code block does not.
- [ ] Manual check: type `@mxs-00001` into a description; it renders as a chip and links to the task.

**Dependencies:** Phase 3 (a mention needs a key), Task 11 (the markdown renderer is shared with the description preview)
**Files likely touched:** `src/lib/remark-task-mentions.ts` (new), `src/components/shared/markdown.tsx`, `package.json`
**Estimated scope:** Medium — 3 files

---

### Task 16: The mention picker

**Description:** Nobody types a key from memory. Typing `@` in the description
offers the tasks.

**Acceptance criteria:**
- [ ] The description editor offers a task list when the user types `@` — the existing `TaskPicker` pattern, reused rather than rebuilt.
- [ ] The list is filtered by the typed text — **by key and by title**.
- [ ] Choosing a task inserts its key, not its title: the mention stays readable when the title changes.
- [ ] The list excludes the task being edited.
- [ ] The editor keeps working as a plain markdown textarea: the `@` is an ordinary character when the user does not pick anything.
- [ ] The preview mode renders the mentions as chips (Task 15).

**Verification:**
- [ ] `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: type `@`, pick a task, the chip appears in the preview.

**Dependencies:** Task 15
**Files likely touched:** `src/components/tasks/task-dialog.tsx`, `src/components/shared/mention-picker.tsx` (new)
**Estimated scope:** Medium — 2 files

---

### Task 17: `task_links` — the relations

**Description:** A prose mention is a pointer in a sentence. A **relation** is
a fact about the work: this task blocks that one, this one is a duplicate of
that one (M3). It is a row, so it is queryable, exportable, and the board can
render a "blocked" marker from it.

**Acceptance criteria:**
- [ ] `pb_migrations/<ts>_create_task_links.js` creates the collection: `user`, `from_task`, `to_task` (both relations to `tasks`, `cascadeDelete: true`), `kind` (select: `relates`, `blocks`, `parent_of`, `duplicate_of`), `created`.
- [ ] Indexes on `from_task`, `to_task` and `(user, from_task, to_task, kind)`.
- [ ] `src/actions/task-links.ts` — the server actions: list a task's relations, add one, remove one.
- [ ] `src/domain/task-links.ts` — the pure rules: what the board shows for a task (how many relations, whether anything blocks it), and the inverse lookup.
- [ ] A relation never points at the task itself.
- [ ] `blocks` is **one-directional** — A blocks B does not make B block A.
- [ ] The task dialog has a **related-tasks picker**: pick a task, pick a kind, it appears in the list with a remove button.
- [ ] The card shows the relation count, and a **blocked** marker when another task blocks this one.
- [ ] Deleting a task deletes its relation rows (M5) — `cascadeDelete: true` does it.

**Verification:**
- [ ] `npm test` — `src/domain/task-links.test.ts` covers the board's view of a task's relations.
- [ ] Manual check: link two tasks, block one; the blocked card shows the marker; delete a task; the links go with it.

**Dependencies:** Phase 3
**Files likely touched:** `pb_migrations/<ts>_create_task_links.js`, `src/actions/task-links.ts` (new), `src/domain/task-links.ts` (new), `src/domain/task-links.test.ts` (new), `src/components/tasks/task-dialog.tsx`, `src/components/tasks/task-card.tsx`
**Estimated scope:** Large — 6 files

---

### Task 18: A task's page shows what it is linked to and from

**Description:** A relation you cannot see from the other side is half a
feature. The dialog lists the relations; the **backlinks** — who mentions this
task — are what a reader actually wants.

**Acceptance criteria:**
- [ ] The task dialog lists the task's outgoing relations and its **incoming** ones ("mentioned by", "blocked by").
- [ ] A relation to a task that no longer exists is shown as an unresolved entry, not as a link to nothing (M5).
- [ ] The report's task breakdown carries the key alongside the name, so a client can refer to a task the same way the user does.

**Verification:**
- [ ] `npm run typecheck` and `npm run lint` pass.
- [ ] Manual check: two tasks linked; each dialog shows the other side.

**Dependencies:** Tasks 15, 17
**Files likely touched:** `src/components/tasks/task-dialog.tsx`, `src/domain/report-share.ts`
**Estimated scope:** Medium — 2 files

---

## Phase 6 — Export/import v2

### Task 19: Version 2 of the format

**Description:** The format carries everything the phases above added: the
keys, the workflow, the relations, the project key configuration (E1, E6, E7).

**Acceptance criteria:**
- [ ] `EXPORT_VERSION` becomes 2. The parser accepts `version <= 2`, so a **version 1 file still imports** (E1).
- [ ] `ExportTaskSchema.status` becomes `z.string()` — a custom status must survive the round trip, or the feature is a lie.
- [ ] `ExportTaskSchema` gains `key` (optional). `ExportProjectSchema` gains `task_key_prefix` and `task_key_next` (optional). `ExportSettingsSchema` gains `task_key_prefix`, `task_key_next` and `task_workflow` (optional).
- [ ] The document gains a `task_links` array (optional, default `[]`).
- [ ] **Every new field is optional.** A version 1 file parses and imports unchanged.
- [ ] The export writes the project key configuration, so an imported account keeps numbering the same way (E7).
- [ ] The import **preserves a file's keys** (E6). A key already taken in the target account is regenerated, and the scope's counter moves past it.
- [ ] The import **rewrites the mentions** in an imported description when the mentioned task's key was regenerated: the old `@mxs-00042` becomes `@mxs-00043` (K9, E6). The import plans every key **before** writing any task, so the old → new map is known when the descriptions are written.
- [ ] A task whose status is not in the target account's workflow falls back to that account's `defaultStatus` (S9).
- [ ] The import applies the file's workflow in **replace** mode; in **merge** mode the account's own workflow wins and only the statuses the file uses and the account lacks are added (S9).
- [ ] The test suite keeps a **hand-written version 1 fixture** and imports it — the same pattern the shared report used for its version 1 payload.

**Verification:**
- [ ] `npm test` — a version 1 fixture imports; a version 2 round trip preserves keys, links and custom statuses; a key collision regenerates the key and rewrites the mention.
- [ ] `npm run check` passes.

**Dependencies:** Phases 3, 4, 5
**Files likely touched:** `src/domain/data-transfer.ts`, `src/lib/data-transfer-server.ts`, `src/domain/data-transfer.test.ts`
**Estimated scope:** Large — 3 files

---

### Task 20: The import can be run as a dry run

**Description:** The import preview shows **counts** today, and the user is
asked to trust it. A dry run computes the same plan and returns it without
writing anything (E3), and the dialog shows it: per record, create / merge /
skip / conflict, with the reason (E4).

**Acceptance criteria:**
- [ ] `ImportRequestSchema` accepts a `dryRun` flag. With it set, the route computes the plan and returns it **without writing a single record**.
- [ ] The plan is per record: the entity, the source id, what would happen (`create` / `merge` / `skip` / `conflict`), and **why** (E4) — "an equivalent record is already there", "its project is not in the file".
- [ ] The plan is computed by the same code the real import runs, so the dry run cannot disagree with the import.
- [ ] The preview dialog shows the plan, not just the counts.
- [ ] The counts stay — they are the summary of the plan.

**Verification:**
- [ ] `npm test` — a dry run against a fixture returns the plan and writes nothing; running the import for real afterwards produces the same plan and the same outcome.
- [ ] Manual check: a dry run against a file with a missing project shows the record and the reason.

**Dependencies:** Tasks 2, 19
**Files likely touched:** `src/app/api/data/import/route.ts`, `src/lib/data-transfer-server.ts`, `src/components/shared/data-transfer-panel.tsx`, `src/domain/data-transfer.ts`
**Estimated scope:** Large — 4 files

---

### Task 21: The export can be scoped

**Description:** The export takes the whole account and nothing else (E5). A
freelancer wants "this client's work" or "this month".

**Acceptance criteria:**
- [ ] `GET /api/data/export` accepts a scope: a project, a client, or a date range over the sessions.
- [ ] A scoped export keeps the relations it needs — a task's key, a link whose other end is inside the scope — and **drops** what it does not.
- [ ] The scoped export carries the account's settings and workflow unchanged: the account's configuration is not scoped.
- [ ] The file's name says what it holds (`logr-export-mxs-2026-02.json`).
- [ ] The UI offers the scopes next to the export button.

**Verification:**
- [ ] `npm test` — a scoped export holds the project and its tasks and drops the rest; a link with one end outside the scope is dropped.
- [ ] Manual check: export one project; the file holds that project and nothing else.

**Dependencies:** Task 19
**Files likely touched:** `src/app/api/data/export/route.ts`, `src/lib/data-transfer-server.ts`, `src/components/shared/data-transfer-panel.tsx`
**Estimated scope:** Medium — 3 files

---

## Checklist

### Phase 1 — The fixes
- [ ] Task 1: The server enforces the export version ceiling
- [ ] Task 2: A task whose project is missing is skipped, not created in the wrong bucket
- [ ] Task 3: The export keeps what it drops today

### Phase 2 — The board stops driving the clock
- [ ] Task 4: Moving a card does not start the timer

### Phase 3 — Task keys
- [ ] Task 5: The key column and the scopes
- [ ] Task 6: `src/domain/task-keys.ts` — the pure rules
- [ ] Task 7: Key allocation for every creation path
- [ ] Task 8: The key on the card, in the dialog and in the picker
- [ ] Task 9: The Jira sync matches on the key
- [ ] Task 10: A project settings form

### Phase 4 — The configurable workflow
- [ ] Task 11: The workflow lives in the settings
- [ ] Task 12: The board takes the status list as a parameter
- [ ] Task 13: Every default status stops being a literal
- [ ] Task 14: The settings editor for the workflow

### Phase 5 — Mentions and relations
- [ ] Task 15: `@key` mentions in a description
- [ ] Task 16: The mention picker
- [ ] Task 17: `task_links` — the relations
- [ ] Task 18: A task's page shows what it is linked to and from

### Phase 6 — Export/import v2
- [ ] Task 19: Version 2 of the format
- [ ] Task 20: The import can be run as a dry run
- [ ] Task 21: The export can be scoped

---

## Progress log

- **Next:** Task 1 — the version ceiling. It is the smallest fix in the plan and the one that protects the format every later phase changes.
- **Note:** Phases 3–5 change what an export *contains*; phase 6 changes the format's *version*. Until phase 6, an export carries no keys and no workflow. That is deliberate — shipping a version bump that reads fields the app does not yet write would be worse than the inconsistency.
- **Note:** Task 4 **amends D11** in [`tasks/plan.md`](./plan.md). A task in "In progress" no longer starts the timer, and moving a card no longer stops it. It lands early and on its own, because it changes a habit and it is what makes the configurable workflow honest — a status becomes a place rather than a trigger.
