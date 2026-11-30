# Implementation Plan: Task Keys, Mentions & a Configurable Workflow

Builds on the task entity from [`tasks/plan.md`](./plan.md) — decisions D1–D23
there stay binding — and on the data-transfer format introduced alongside it
(`src/domain/data-transfer.ts`).

> The **Decisions** section is the source of truth. Where this plan and an
> earlier draft disagree, the Decisions section wins.

---

## Overview

The task board landed as a five-column kanban with a hard-coded status list, a
title that doubles as the task's identity, and no way to point at one task from
another. Three things follow from that, and they are what this plan fixes:

1. **A task has no identifier.** Its title is its identity, and a title gets
   renamed, retyped and duplicated. Anything that wants to *refer* to a task —
   a mention, a link, a ticket number — has nothing stable to refer to.
2. **The status list is a constant.** `TASK_STATUSES` is a compile-time array
   (`src/domain/task-board.ts:9`) mirrored in a PocketBase `select` field
   (`pb_migrations/1758000015_create_tasks.js`). A user who wants "To do" to be
   called "Next up", or who wants a sixth column, cannot have it.
3. **The import/export format cannot carry either.** The export is a
   `z.enum` of five statuses and a title per task
   (`src/domain/data-transfer.ts:73-84`). The moment a status is custom or a
   task has a key, an export is a file the app itself cannot read back.

So this plan does three things, and then repairs the export format so all
three can travel:

- **Task keys** — a stable, human-facing identifier per task (`mxs-00001`),
  generated from a per-project prefix and a counter, unique per account, and
  never reused.
- **A configurable workflow** — the status list moves out of the code and into
  the settings, keeping today's five as the default, and gaining roles so no
  column carries a hidden side effect.
- **Mentions and relations** — a task mentions another by key in its
  description, and a task can *relate to* or *block* another through a
  structured edge.
- **A board that does not drive the clock** — moving a card no longer starts
  or stops the timer. A status is a place; the clock is a separate decision.
  This is what makes the configurable workflow honest: today, "In progress" is
  a column *and* a trigger, and only the trigger half can be configured away.

### The review that started this

A pass over the board and the import/export implementation turned up three
defects that are not features but are in the way of all three features. They
are fixed first (Phase 1), because the first two silently corrupt data:

| # | Defect | Where |
|---|---|---|
| F1 | The **server** does not enforce the export version ceiling. `parseExportDocument` rejects `version > 1` in the browser, but the import route validates with `ImportRequestSchema` alone — `version: z.number().int()`. A file from a newer Logr is accepted by a direct POST. The route's own comment says the browser "is never the gate". | `src/app/api/data/import/route.ts:22` |
| F2 | A task whose project is missing from the file is counted as **skipped and still created** — in the "no project" bucket, where it can then be *matched* against a real no-project task of the same title and merged into it. Two different tasks fold into one. | `src/lib/data-transfer-server.ts:566-577` |
| F3 | The export drops `updated_at` everywhere and `jira_project_mappings` entirely, so an exported account cannot be reconstructed faithfully. | `src/lib/data-transfer-server.ts:124-138` |

### What this plan is not

It is not a redesign of the board. The board's rules — grouping, ordering, the
tracked-time rollup, drag & drop — stay as they are. What changes is **what
they are parameterised by**: the status list becomes data instead of a
constant, every task gains an identity, and the board stops deciding whether
the clock runs (Phase 2).

---

## Decisions

### Task keys

| # | Decision |
|---|---|
| K1 | A task carries a **`key`** — a short, stable, human-facing identifier (`mxs-00001`). It is a separate column from the title: the title is free text and changes, the key does not. |
| K2 | A key is **unique per account**. Enforced by a unique index on `(user, key)`, not by convention. |
| K3 | A key is produced by a **scope**. There are two kinds of scope: a project, and the account's "no project" bucket. A scope has a prefix; a scope with an empty prefix produces **no keys** — opting in is explicit, per project. |
| K4 | The prefix is configured **per project** (`projects.task_key_prefix`) and once for the no-project bucket (`user_settings.task_key_prefix`). |
| K5 | The number is a **per-scope counter** (`task_key_next`), zero-padded to five digits: `mxs-00001`. The counter only ever increases — a key is **never reused**, even after its task is deleted. Gaps are normal (Jira behaves the same). |
| K6 | The counter is a **hint**; the unique index is the truth. A create that loses the race retries with the next number (up to 5 attempts). The counter is bumped after the task is written, so a failed create costs a number, not a key. |
| K7 | A key can also be **set explicitly** — by the Jira sync, or by a user typing one. An explicit key wins over the generated one and is never overwritten. |
| K8 | The **Jira sync writes the issue key** (`ENG-7`) into `tasks.key` and matches on it **exactly**. This replaces the title-prefix guess (`findTaskByIssueKey`, `src/domain/jira-sync.ts:176-188`) that had to explain why `ENG-7` matches "ENG-7 Fix the importer" but not "ENG-70 …". |
| K9 | Keys **survive an export/import round trip**. A key already taken in the target account is regenerated, and every imported description that mentions the old key is rewritten to the new one. |

### The workflow (statuses)

| # | Decision |
|---|---|
| S1 | The status list is **account-level** and lives in the settings (`user_settings.task_workflow`, a JSON field). It is edited in **Settings**. |
| S2 | The default workflow is exactly today's five, with **the same slugs** — `backlog`, `todo`, `in_progress`, `review`, `done` — so every existing task row stays valid and the existing translations keep working. |
| S3 | Each status has a stable **id** (the slug stored on the task), a **label** (the user's own text, or `null` = use the built-in translated label), a **role**, and an optional **WIP limit**. |
| S4 | Exactly one status has the role **`active`** — the column the work sits in while it is being done — and exactly one has **`done`** (terminal). This is what replaces the hard-coded `"in_progress"` and `"done"`. The role is a **label, not a trigger**: no column starts the clock (T1, T5). |
| S5 | `tasks.status` becomes a **text column**. The `select` field's fixed value list is the thing that has to go. |
| S6 | A new task lands in the workflow's **`defaultStatus`** (seeded `todo`). The title-bar picker creates in the **`active`** status and starts the clock (today's D10) — that is an explicit act, not a consequence of the column (T3). |
| S7 | **Removing a status moves its tasks** to `defaultStatus`. A task whose status is unknown would silently vanish from the board, so the removal must not be able to strand one. |
| S8 | The board's status list becomes a **parameter**, not a constant. `TASK_STATUSES` is deleted; every domain function that groups, moves or sorts by status takes the workflow's list. |
| S9 | The workflow **travels in the export**, inside `settings`, and comes back on import. A task with a status the target account does not have falls back to that account's `defaultStatus`. |
| S10 | The **WIP limit** is optional per status. A column at its limit shows `n / limit` and warns when a move would exceed it. It does not block the move. |

### The board and the clock

| # | Decision |
|---|---|
| T1 | **A task in "In progress" does not start the timer.** Dropping a card into the active column does not start the clock and does not point it at the task. This **amends D11** in [`tasks/plan.md`](./plan.md). |
| T2 | Moving a card **out of** the active column does not stop the clock either. The board does not touch the clock in either direction. |
| T3 | **Starting the clock is always explicit** — the Start button, the title bar's picker, the `S` shortcut, or the card's "start the clock" action. The capability the board loses is one click away, not gone. |
| T4 | The **split** (D12) is untouched: changing the clock's *target* by hand still saves the elapsed time against the old task and carries the clock on. D12 describes the target changing, not the board. |
| T5 | The `active` role therefore means **"where the work sits"**, not "what starts the clock". A status is a *place*; the clock is a separate *decision*. This is what makes a configurable workflow possible — no column has a side effect. |

### Mentions and relations

| # | Decision |
|---|---|
| M1 | A task **mentions** another by writing its key in the description: `@mxs-00001`. The mention renders as a chip that links to the task. |
| M2 | A mention is resolved **by key** against the loaded task list, at render time. An unknown key stays plain text — a mention never breaks the page. A prose mention stores nothing extra. |
| M3 | A **relation** is a row: `task_links` (`from_task`, `to_task`, `kind`). Kinds: `relates`, `blocks`, `parent_of`, `duplicate_of`. A relation is structured — queryable, exportable, and the thing the board can show a "blocked" indicator for. |
| M4 | The task dialog gets a **related-tasks picker** that writes relation rows. The card shows the count, and a blocked marker when another task blocks this one. |
| M5 | Deleting a task **deletes its relation rows**. A mention of it in another description degrades to plain text — no dangling link, no crash. |

### Export and import

| # | Decision |
|---|---|
| E1 | The export format goes to **version 2**. Version 1 files stay importable: every new field is optional and the parser accepts `version <= 2`. |
| E2 | The **server enforces the version ceiling** (F1). The browser's check stays, as a convenience for the preview. |
| E3 | The import gets a **dry run**. The same plan is computed and returned without writing anything, and the preview dialog shows it: per record, create / merge / skip / conflict, with the reason. |
| E4 | A record that is skipped says **why**, per record — "its project is not in the file", not a bare count. |
| E5 | The export can be **scoped** (a project, a client, a date range) and can carry the **Jira project mappings** (not the credentials — those stay put). |
| E6 | The import **preserves keys** and rewrites mentions when a key had to be regenerated (K9). |
| E7 | The export carries the **project key configuration** (prefix, counter) so an imported account keeps numbering the same way. |

### Housekeeping

| # | Decision |
|---|---|
| H1 | Everything new lives in a **pure domain module** with colocated tests — `src/domain/task-keys.ts` and `src/domain/task-workflow.ts` — matching `task-board.ts`, `task-import.ts` and `jira-sync.ts`. The components stay thin. |
| H2 | The board keeps its shape: **five columns is the default**, not the rule. A workflow with three columns renders three columns; the board's layout is already a horizontal scroll. |
| H3 | One branch, one PR per phase-group, off `feat/task-management-kanban`. Phase 1 (the fixes) is its own branch — it is shippable on its own and touches nothing else. |

---

## Architecture

### The data model

```
projects
  task_key_prefix   text      ← "mxs"; empty = this project produces no keys
  task_key_next     number    ← the next number this scope hands out

user_settings
  task_key_prefix   text      ← the prefix for the "no project" bucket
  task_key_next     number    ← its counter
  task_workflow     json      ← the account's status list (S1)

tasks
  status            text      ← was a select with five fixed values (S5)
  key               text      ← "mxs-00001"; unique per account (K2)

task_links                          ← new collection (M3)
  user, from_task, to_task, kind
```

### The workflow shape

```ts
export interface WorkflowStatus {
  /** The slug stored on the task. Stable: it never changes once tasks reference it. */
  id: string;
  /** The user's own name for the column. null = use the built-in translation. */
  label: string | null;
  /** What the column means to the app. A role is a label, not a trigger:
   *  no column starts or stops the clock (T1, T2, T5). */
  role: "normal" | "active" | "done";
  /** How many tasks the column may hold. null = no limit. */
  wipLimit: number | null;
}

export interface TaskWorkflow {
  statuses: WorkflowStatus[];
  /** Where a new task lands. */
  defaultStatus: string;
}
```

The default is today's board, unchanged:

```ts
export const DEFAULT_WORKFLOW: TaskWorkflow = {
  statuses: [
    { id: "backlog",     label: null, role: "normal", wipLimit: null },
    { id: "todo",        label: null, role: "normal", wipLimit: null },
    { id: "in_progress", label: null, role: "active", wipLimit: null },
    { id: "review",      label: null, role: "normal", wipLimit: null },
    { id: "done",        label: null, role: "done",   wipLimit: null },
  ],
  defaultStatus: "todo",
};
```

`label: null` means "translate me" — `tasks.backlog` and friends already exist in
all three locales, so a user who never touches the workflow sees the board they
have today, in their language. A status the user adds carries its own label, in
whatever language the user typed it.

### Key allocation

```
create a task
  │
  ├─ key given explicitly?  ── yes ─▶ use it; the unique index has the last word
  │
  └─ no
       ├─ read the scope's prefix and counter
       │    ├─ prefix empty ──▶ no key at all
       │    └─ prefix set ────▶ key = prefix + "-" + pad(counter, 5)
       ├─ create the task with that key
       ├─ unique violation? ── yes ─▶ re-read the counter, try the next number (×5)
       └─ on success: bump the scope's counter to counter + 1
```

The scope is the task's project, or the "no project" bucket. One helper does
this for **every** creation path — the board dialog, the title-bar picker, the
CSV import, the Jira sync, the MCP `create_task` tool when it lands, and the
data-transfer import. It lives in `src/lib/task-key-server.ts` (it does I/O) and
the formatting rules live in `src/domain/task-keys.ts` (they are pure).

### The board after the change

```
groupTasksByStatus(tasks, filters, workflow.statuses)   ← was TASK_STATUSES
moveTask(tasks, id, toStatus, toIndex, workflow.statuses)
dropPlacement(columns, id, overId)                      ← unchanged
resolveStoredIndex(tasks, id, toStatus, visibleIndex, filter, search)
```

The board no longer decides anything about the clock. The one place the timer
was decided — "dropping into `in_progress` starts the clock"
(`src/components/tasks/task-board.tsx:116`) — is **deleted** (T1, T2). The board
still reads `tracker.taskId` and `tracker.running` to mark the running card,
and nothing else.

### Mentions

The description is markdown, rendered by `react-markdown`. A mention is a plain
token in that markdown:

```
Fix the importer — see @mxs-00042 for the schema change.
```

A small **remark plugin** (`src/lib/remark-task-mentions.ts`) visits the text
nodes and turns `@<key>` into a link to `/app/tasks?task=<id>`, using a
key → task map closed over from the loaded task list. An unknown key is left
alone. `unist-util-visit` is already in the tree — it is a direct dependency of
`react-markdown` — and becomes a direct dependency of this project too.

Prose mentions cost no storage. **Relations** are the other half: a row in
`task_links`, written by the dialog's picker, which is what the board renders a
"blocked" marker from and what the export carries.

### The export after the change

```jsonc
{
  "format": "logr-export",
  "version": 2,
  "exported_at": "…",
  "settings": {
    "…": "…",
    "task_key_prefix": "task",
    "task_key_next": 12,
    "task_workflow": { "statuses": [ … ], "defaultStatus": "todo" }
  },
  "projects": [ { "…": "…", "task_key_prefix": "mxs", "task_key_next": 43 } ],
  "tasks":    [ { "…": "…", "status": "in_progress", "key": "mxs-00001" } ],
  "task_links": [ { "from_task": "…", "to_task": "…", "kind": "blocks" } ],
  "jira_project_mappings": [ … ]
}
```

Every one of those fields is **optional** in the schema, so a version 1 file
still parses and still imports. `ExportTaskSchema.status` becomes `z.string()`
— a custom status must survive the round trip, or the feature is a lie.

---

## Phases

| Phase | What lands | Branch |
|---|---|---|
| **1 — The fixes** | F1, F2, F3. The export/import defects, found in review. Shippable alone. | `fix/data-transfer-defects` |
| **2 — The board stops driving the clock** | T1–T5. Moving a card no longer starts or stops the timer. The card keeps an explicit "start the clock" action. | `fix/board-timer-decoupling` |
| **3 — Task keys** | The key column, the scopes, the allocation helper, the key on the card and in the dialog, the Jira sync's exact matching, the project settings form the prefix is edited in. | `feat/task-keys` |
| **4 — The configurable workflow** | The workflow in the settings, `tasks.status` as text, the board parameterised by the workflow, the roles, the WIP limits, the settings editor. | `feat/task-workflow` |
| **5 — Mentions and relations** | `@key` mentions in descriptions, the remark plugin, `task_links`, the related-tasks picker, the blocked marker. | `feat/task-mentions` |
| **6 — Export/import v2** | Version 2 of the format, the dry run, the per-record reasons, the scoped export, the key and workflow preservation. | `feat/data-transfer-v2` |

Phases 3–5 each change the export format's *content*; phase 6 changes the
format's *version* and ships the reading and writing of all of it at once.
Until phase 6, an export carries no keys and no workflow — a deliberate
inconsistency, because shipping a version bump that reads fields the app does
not yet write would be worse.

Phases 1, 2 and 3 are independent of each other. Phase 4 depends on phase 2
being conceptually settled (the `active` role means "where the work sits",
T5) but not on its code. Phases 5 depends on phase 3 (a mention needs a key to
mention). Phase 6 depends on all of them.

---

## Deferred

Not in this plan, listed so the menu is visible:

- **Task tags** — clients and sessions have them, tasks do not. One JSON field
  plus a board filter.
- **Task history** — nothing records who moved what when. A `task_events`
  collection.
- **Per-project workflows** — the workflow is account-level (S1). Per-project
  overrides are a natural follow-up once the account-level one has settled.
- **Bulk board actions** — select many cards, move them all.
- **Sub-task trees** — `parent_of` is a relation kind from the start, but
  rendering a hierarchy on the board is its own piece of work.
- **Jira issue numbers as the counter** — a Jira project key is already a
  prefix, and Jira's issue numbers are per-project sequential, so `ENG-7` fits
  the scheme exactly. Coupling the two is tempting and is not needed now.

---

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **Users rely on the board starting the clock.** Dragging a card into "In progress" has been the way to start timing work since the board landed (D11). Removing it changes a habit, not a bug. | Med | The card keeps an explicit "start the clock" action, one click away (T3). The title bar's picker still starts the clock on the task it creates (D10), so the common path — type a name, start working — is unchanged. Phase 2 lands on its own, before the workflow, so the change is reviewed in isolation. |
| **A clock left running against a task that has moved on.** With the board no longer stopping the clock, a task moved to "done" can keep accruing time until the user stops it. | Low | The running card is still marked with the live badge wherever it sits, so the clock is visible on a done task. The clock also survives a reload, so nothing is lost. |
| **The board re-renders every second while the timer runs.** `TrackerProvider` bumps `seconds` once a second; `useTracker()` consumers re-render on the tick (`CLAUDE.md`). | Med | The board reads only `tracker.taskId` / `tracker.running`. Only the live timer badge depends on `tracker.seconds`. Unchanged by this plan — but the workflow now arrives through a context, so it must not be read from `useTracker()`. |
| **The status list becomes data, so the board's shape is no longer known at compile time.** A typo in a status id becomes a task that is invisible on the board. | High | `groupTasksByStatus` filters against the workflow's list, and any task whose status is not in it falls into `defaultStatus` rather than disappearing (S7). The workflow is parsed and validated once, at the edge, by `parseWorkflow`. |
| **`tasks.status` changes from a `select` to a `text` column.** PocketBase may drop the column on the type change. | High | The migration reads every task's status out, changes the field, and writes the values back — asserted in the migration itself, so a silent data loss fails the deploy and not the user. |
| **Two tasks are created at once and take the same key.** | Med | The unique index refuses the second; the create retries with the next number (K6). The index, not the counter, is the guarantee. |
| **A key is reused after its task is deleted.** | High | The counter only increases (K5). A deleted task's key is never handed out again. |
| **An import rewrites a key and leaves a mention pointing at the old one.** | Med | The import plans every key **before** writing any task, so the old → new map is known when descriptions are written (K9, E6). |
| **The Jira sync starts creating a second task for an issue.** The old matcher found a task by title prefix; the new one matches on the key. | Med | The sync matches the key first, then falls back to the title-prefix matcher for tasks synced before this plan. Both are tested. |
| **The export format breaks.** A version 1 file must still import. | High | Every new field is optional (E1); the parser accepts `version <= 2`; the test suite keeps a hand-written version 1 fixture and imports it. |
| **The status list is edited while the board is open.** The settings and the board are two different screens; a workflow edited in one is not in the other until a reload. | Low | The data context reloads the settings on write; the board reads the workflow from the same context. The settings form writes through `updateSettings`, which the context already applies. |
| **A mention points at a task the reader cannot see.** | Low | A mention links to a task id; the reader gets the task or a not-found page. No permission model exists to leak through. |
| **`task_links` rows and task deletions get out of step.** | Med | `cascadeDelete: true` on both relations, so a deleted task takes its links with it. |
| **i18n key collisions.** `getAppTranslations` merges `app.ts` then `dashboard.ts`; **`dashboard.ts` wins**. | Low | New keys go in `src/i18n/app.ts` only, in all three locale blocks. Custom status labels are user data, not keys. |
