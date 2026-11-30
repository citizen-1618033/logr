# Implementation Plan: MCP Server + Transcript → Tasks

## Overview

Logr has no agent-facing surface today. The in-app assistant at `/api/chat` can run
tools, but only from inside the logged-in browser. A freelancer who records a client
call has to leave Logr, paste the transcript into a chat window, and then retype
every action item onto the board by hand.

This plan adds a **hosted MCP server at `POST /mcp`** on the existing app, and a
headline tool on it: **`create_tasks_from_transcript`** — the client hands the server
a meeting transcript, the server extracts the action items, and the board gets the
tasks.

The interesting part is that most of the machinery already exists:

| Already there | Where |
|---|---|
| `mcp-handler@1.1.0` (installed, **never imported**) | `package.json` |
| MCP SDK 1.26 (transitive dep of `mcp-handler`) | `node_modules` |
| A transport-agnostic tool registry with 18 tools | `src/api/agent-tools.ts` |
| Structured-output Anthropic calls (`messages.parse` + `zodOutputFormat`) | `src/app/api/suggest/route.ts` |
| A `tasks` collection, its mappers and its board rules | `pb_migrations/1758000015_create_tasks.js`, `src/lib/pocketbase-mappers.ts`, `src/domain/task-board.ts` |
| A server-side PocketBase client scoped to the signed-in user | `src/lib/pocketbase-server.ts` |

So this is mostly **wiring**, plus one genuinely new piece of domain logic (deciding
what a transcript means as a set of tasks).

---

## Decisions

| # | Decision |
|---|---|
| D1 | The MCP server runs **inside the existing Next.js app** at `src/app/mcp/route.ts` (`POST /mcp`), not as a separate service. It reuses `mcp-handler` and the shared tool registry. |
| D2 | **Streamable HTTP only, stateless.** `sessionIdGenerator: undefined` and `disableSse: true`. SSE in `mcp-handler@1.1.0` calls `initializeRedis()`, which throws `"redisUrl is required"` — and this deployment has no Redis. The stateless Streamable-HTTP branch uses none. |
| D3 | The MCP server exposes **the same registry the in-app chat uses** (`src/api/agent-tools.ts`), so there is one source of truth for tool behaviour and one place to add a tool. New task tools go in the registry, never in the route. |
| D4 | **Destructive tools are not registered on the MCP surface.** MCP has no confirmation affordance — a tool call is a tool call. `delete_client` / `delete_project` / `delete_session` / `delete_invoice` stay available in the in-app chat, which *does* have a confirm step (`/api/chat` returns `type: "confirm"`). Reversible: one line in the route. |
| D5 | **Auth is a manual bearer token.** The token is a PocketBase **user auth token**, verified with `authRefresh()` — the method PocketBase documents for "verify an existing auth token from a 3rd party app". The token is issued from Settings → MCP and pasted into the client config. |
| D6 | **No OAuth 2.1 in v1.** The Supabase Authorization Server that backed the old MCP endpoint is gone (see `README.md:265`). Re-implementing an AS is a separate project, not a footnote. `withMcpAuth` is used with `required: true`, and the RFC 9728 metadata document is **not** served — so a client that only speaks OAuth auto-discovery fails with a `404` on the metadata URL instead of being sent through a flow that does not exist. Manual headers are the supported path. |
| D7 | **Token lifetime is decoupled from the web session.** A migration raises `users.authToken.duration`, and `src/lib/session-cookie.ts` **caps the cookie's `maxAge`** at 7 days. The web session posture does not change; the MCP token gets a long life. |
| D8 | Two new tools: **`create_task`** (one task) and **`create_tasks_from_transcript`** (transcript in, tasks out). |
| D9 | `create_tasks_from_transcript` calls the **Anthropic API server-side** with structured output, the same shape as `/api/suggest`. The MCP client does not need to be an Anthropic client to use it. |
| D10 | A self-hoster **without `ANTHROPIC_API_KEY` still gets `create_task`** — the MCP client can do the extraction itself and call the atomic tool. The transcript tool returns a clear "no key configured" message instead of failing obscurely. |
| D11 | **The transcript is not stored.** The quote that justifies a task goes into `tasks.description`, so the task carries its own provenance without a new collection. |
| D12 | **Project resolution**: an explicit `projectId` argument wins; otherwise the model picks from the user's project list and the pick is **validated against that list**. An id the model invented becomes "No project" — never a guess, never a write. |
| D13 | **Dedupe on normalised `(project, title)`**, reusing `taskLookupKey` from `src/domain/task-import.ts`. Pasting the same transcript twice must not create the same task twice. Skipped candidates are reported back, not silently dropped. |
| D14 | New tasks land in **`todo`**, `priority` `normal`. This is the board's honest default (the existing plan's D10: "the board's 'New task' dialog defaults to `todo`"). `position` is assigned from `nextPosition` so a batch keeps its transcript order. |
| D15 | All the planning logic lives in a **pure domain module**, `src/domain/transcript-tasks.ts`, with colocated tests — the same shape as `task-board.ts` and `task-import.ts`. The tool handler does I/O; the module decides. |
| D16 | The MCP route **must not call Server Actions.** `src/actions/tasks.ts` is `"use server"` and reads `cookies()`; a route handler has no cookie session for the MCP client. The route uses the PocketBase client directly, exactly like the registry handlers do. |
| D17 | Settings gains an **MCP panel**: the endpoint, a "generate token" action that shows the token once, and a ready-to-paste config for Claude Desktop / Claude Code / Cursor. |
| D18 | **No new PocketBase collection** in v1. The only migration is the token-duration one (D7). |
| D19 | The transcript is capped at **100 000 characters** and the route sets `maxDuration = 60`, matching `mcp-handler`'s default budget. |
| D20 | The in-app chat gets both new tools for free (same registry, D3). The chat's `MUTATING` regex in `src/components/chat/chat-panel.tsx` already matches `create_*`, so the dashboard reloads on a successful call with no change. |

> The **Decisions** section is the source of truth. Where this plan and an earlier
> draft disagree, the Decisions section wins.

---

## Architecture

### Request flow

```
MCP client (Claude Desktop / Claude Code / Cursor)
  │  POST /mcp   Authorization: Bearer <pocketbase user token>
  ▼
src/app/mcp/route.ts
  │  withMcpAuth → verifyToken()
  │      pb.collection("users").authRefresh()      ← D5: verify a 3rd-party token
  │      ⇒ { pb: user-scoped client, userId }
  ▼
createMcpHandler → initServer(server)
  │      for each non-destructive tool in agentTools:
  │        server.tool(name, description, zodRawShape, handler)
  ▼
tool.handler(args, { pb, userId })                  ← src/api/agent-tools.ts
  │
  ├─ create_task                  → pb.collection("tasks").create(...)
  └─ create_tasks_from_transcript
        1. load the user's projects (+ client names)
        2. Anthropic messages.parse + zodOutputFormat  → candidate tasks
        3. planTranscriptTasks(candidates, ctx)          ← src/domain/transcript-tasks.ts
        4. pb.collection("tasks").create(...) for each planned task
        5. return a human-readable summary
```

`src/proxy.ts` only matches `/app/:path*`, so `/mcp` is not behind the signed-out
redirect — the endpoint does its own authentication, and a failure there is a `401`,
not a `302` to the login page.

### The auth detail

`verifyToken` is the whole of the auth surface:

```ts
async function verifyToken(_req, bearerToken) {
  if (!bearerToken) return undefined;
  const pb = createPb();
  pb.authStore.save(bearerToken, null);
  try {
    const auth = await pb.collection("users").authRefresh();
    return {
      token: bearerToken,
      clientId: auth.record.id,
      scopes: [],
      extra: { pb, userId: auth.record.id },
    };
  } catch {
    return undefined;   // → 401
  }
}
```

`authRefresh()` is a verified PocketBase auth token and hands back the user record.
The resulting client is **user-scoped**, so every PocketBase API rule
(`user = @request.auth.id`) applies exactly as it does for the browser session, and
the registry's own `ownedBy(userId)` filters line up with them. No superuser, no
privileged identity, no second source of truth for authorisation.

The token is minted from the settings page, where the browser session already exists:

```ts
// src/actions/mcp.ts
const { pb } = await getAuthedPb();
const auth = await pb.collection("users").authRefresh();
return { token: auth.token };   // shown once; never persisted by Logr
```

### Module layout

```
src/
  app/mcp/route.ts                 NEW   the MCP endpoint (D1)
  lib/mcp-auth.ts                  NEW   verifyToken + the client config
  lib/anthropic.ts                 NEW   one place that knows about the API key (D10)
  domain/transcript-tasks.ts       NEW   the pure planning logic (D15)
  domain/transcript-tasks.test.ts  NEW
  api/agent-tools.ts               EDIT  + create_task, + create_tasks_from_transcript
  actions/mcp.ts                   NEW   issueToken / the settings server action
  app/app/settings/mcp/page.tsx    NEW   the settings panel (D17)
  components/shared/mcp-panel.tsx  NEW
pb_migrations/1758000018_set_users_token_duration.js   NEW (D7)
docs/MCP.md                        NEW   the client setup guide
```

---

## The tools

### `create_task`

Create one task on the board.

| Argument | Type | Notes |
|---|---|---|
| `name` | string, required | The task title |
| `projectId` | string | Optional. Validated against the user's projects; unknown → error |
| `description` | string | Optional |
| `status` | `backlog`/`todo`/`in_progress`/`review`/`done` | Defaults to `todo` (D14) |
| `priority` | `low`/`normal`/`high`/`urgent` | Defaults to `normal` (D14) |
| `estimateMinutes` | number | Optional, positive integer |
| `dueDate` | string | Optional ISO date |

Returns the created task's title, project, status and priority.

### `create_tasks_from_transcript`

The headline tool.

| Argument | Type | Notes |
|---|---|---|
| `transcript` | string, required | Raw transcript text, ≤ 100 000 chars (D19) |
| `projectId` | string | Optional. Pins every task to one project |
| `clientId` | string | Optional. Narrows the project candidates to that client's projects |
| `status` | task status | Optional. Defaults to `todo` |
| `priority` | task priority | Optional. Defaults to `normal` |
| `dryRun` | boolean | Optional. Plans and reports, creates nothing |

Returns a summary: what was created, what was skipped and why.

```
Created 3 tasks:
• Send the revised quote — Acme Website — high — due 2026-02-02
• Export the December CSV — Acme Website — normal
• Reply about the hosting migration — No project — normal
Skipped 1: "Send the revised quote" (a task with that title already exists in Acme Website)
```

### The extraction contract

The server asks the model for structure, not prose, using the pattern already in
`src/app/api/suggest/route.ts`:

```ts
const ExtractedTask = z.object({
  title: z.string(),
  description: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).nullable().optional(),
  dueDate: z.string().nullable().optional(),       // YYYY-MM-DD
  estimateMinutes: z.number().nullable().optional(),
  evidence: z.string().nullable().optional(),     // verbatim quote
});
const Extracted = z.object({ tasks: z.array(ExtractedTask) });

const out = await client.messages.parse({
  model: "claude-sonnet-4-6",
  max_tokens: 2048,
  system: EXTRACTION_PROMPT,
  messages: [{ role: "user", content: prompt }],
  output_config: { format: zodOutputFormat(Extracted) },
});
```

The system prompt holds the rules that keep the output honest:

- Only concrete commitments, deliverables and agreed next steps. Skip pleasantries,
  opinions and background chatter.
- A title is an imperative phrase of at most 80 characters.
- `projectId` must be one of the ids listed in the prompt; `null` otherwise.
- `priority` is `urgent` only for a stated deadline or escalation, `high` for an
  agreed commitment, `normal` otherwise.
- `dueDate` only when the transcript states a date. A relative phrase like "next
  Friday" is **not** a date — leave it null.
- `estimateMinutes` only when a duration is stated.
- `evidence` is the verbatim quote (≤ 200 chars) that justifies the task.
- Prefer few specific tasks over many vague ones. An empty list is a valid answer.

The prompt carries the transcript **and** the candidate projects:

```
Projects:
- abc123: Acme Website (client: Acme Corp)
- def456: Internal (client: No client)

Transcript:
<the transcript>
```

Whatever `projectId` comes back is then checked against that list (D12). An id the
model invented is dropped to `null` — the task still gets created, in "No project".

### The domain module

`src/domain/transcript-tasks.ts` — pure functions, no I/O, no React:

```ts
export interface TranscriptCandidate {
  title: string;
  description?: string | null;
  projectId?: string | null;
  priority?: TaskPriority | null;
  dueDate?: string | null;
  estimateMinutes?: number | null;
  evidence?: string | null;
}

export interface PlannedTask {
  name: string;
  project_id: string | null;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  estimate_minutes: number | null;
}

export interface TranscriptPlan {
  create: PlannedTask[];
  skipped: Array<{ title: string; reason: "duplicate" | "empty_title" }>;
}

export function normalizeTaskTitle(title: string): string;
export function buildTaskDescription(candidate: TranscriptCandidate): string | null;
export function planTranscriptTasks(
  candidates: TranscriptCandidate[],
  options: {
    existingTasks: Task[];
    allowedProjectIds: string[];
    fallbackProjectId: string | null;
    defaultStatus: TaskStatus;
    defaultPriority: TaskPriority;
  },
): TranscriptPlan;
export function formatTranscriptSummary(plan: TranscriptPlan): string;
```

`planTranscriptTasks` is where the rules live:

1. An empty title is skipped (`empty_title`).
2. The project is `fallbackProjectId` if the caller pinned one, else the candidate's
   `projectId` if it is in `allowedProjectIds`, else `null` (D12).
3. The title is normalised (trim, collapse whitespace, lower-case, strip trailing
   punctuation) and compared against the existing tasks **in the same project** —
   and against the tasks already planned in this batch. A match is skipped
   (`duplicate`) (D13).
4. The description is the model's `description` plus the evidence quote under a
   `From the transcript:` heading (D11).

`normalizeTaskTitle` deliberately mirrors `taskLookupKey` in
`src/domain/task-import.ts` so the CSV import and the transcript tool agree on what
"the same task" means.

### Writing the tasks

The handler writes through the mapper, never by hand:

```ts
await pb.collection("tasks").create({
  ...fromTask({ ...planned, user_id: userId }),
  user: userId,
});
```

`fromTask` is what keeps the PocketBase relation encoding honest — `project`,
`priority` and `due_date` become `""` rather than `null`, and `undefined` keys are
dropped so a partial write never blanks a field. `estimate_minutes` must be
`undefined` (not `null`) when there is no estimate; `defined()` drops only
`undefined`, and PocketBase rejects `null` for a number field.

Positions come from `nextPosition(tasks, status)` (`src/domain/task-board.ts:250`),
incremented per task so a batch keeps the order the transcript gave it.

---

## Testing

The repo tests `src/domain/*` hard — 55 cases in `task-board.test.ts` alone — and
keeps the domain layer free of React and I/O so it can be tested that way. This
work follows the same rule.

**`src/domain/transcript-tasks.test.ts`** (pure, node environment, no mocks):

- an empty title is skipped
- a duplicate title in the same project is skipped; the same title in a *different*
  project is not
- a duplicate inside one batch is skipped (the second one)
- the caller's `projectId` overrides the model's
- a model `projectId` outside `allowedProjectIds` becomes `null`
- `dueDate` / `estimateMinutes` stay `null` when the model omits them
- the description carries the evidence quote
- the summary lists created and skipped tasks

**Integration-ish checks** (manual, against a running PocketBase):

- `POST /mcp` without a token → `401`
- `POST /mcp` with a valid token → `tools/list` returns the registry's non-destructive
  tools, and `delete_client` is **not** among them (D4)
- `create_task` creates a task owned by the token's user, and no other user can
  read it (PocketBase rules)
- `create_tasks_from_transcript` with `dryRun: true` creates nothing
- the same transcript twice creates tasks once (D13)

---

## Risks and known limits

| Risk | Handling |
|---|---|
| The MCP token is a **full Logr session token**. Anyone holding it can act as the user. | It is shown once, never stored by Logr, and the panel says to treat it like a password. D5's upgrade path (below) narrows this. |
| PocketBase does not revoke tokens. An issued MCP token stays valid until it expires. | The only revocation is a **password change**, which invalidates every token the account holds. Documented in `docs/MCP.md`. |
| Signing out of the browser does **not** revoke an MCP token. | Documented. A dedicated Logr-issued token would fix this; see below. |
| A self-hoster has no `ANTHROPIC_API_KEY`. | `create_tasks_from_transcript` says so plainly; `create_task` still works (D10). |
| A long transcript can exceed the route's time budget. | Capped at 100 000 chars, `maxDuration = 60` (D19). |
| The model misreads a transcript. | `dryRun` (D8), the summary listing exactly what was created and skipped (D13), and the "No project" fallback (D12). |
| `mcp-handler`'s SSE branch would demand Redis. | `disableSse: true`; the stateless branch needs none (D2). |
| A future `mcp-handler` upgrade changes the endpoint contract. | The route is one file; `basePath`/`streamableHttpEndpoint` are the only knobs. |

### The v2 auth path (not in this plan)

D5's token is a full session token because PocketBase has no scoped, revocable
credentials for regular users — the only "API key" it offers is a superuser
impersonation token. A narrower design is available and worth doing later:

- a new `mcp_connections` collection holding `sha256(token)`, a label, and the user;
- the app resolves the token with a service identity and **impersonates** the user
  through `pb.collection("users").impersonate(userId, duration)`, so every query
  still runs as that user against that user's rules;
- the credential becomes revocable, per-client, and worthless outside `/mcp`.

It is deferred because it requires the app to hold a privileged PocketBase identity
(`PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` are already in `.env.example`), which is a
security posture change the project has so far avoided: today the app never
authenticates as a superuser.

---

## Not in v1

- **OAuth 2.1 / RFC 9728 auto-discovery** (D6). Re-implementing an Authorization
  Server is its own project.
- **Storing transcripts** (D11). No new collection.
- **An `activities` row** for the meeting. The `activities` collection already has a
  `meeting` type and a `client` relation, so logging the meeting against the client
  is a natural follow-up once the transcript tool has proved itself.
- **Task updates and deletions over MCP** (D4).
- **A stdio transport** for local MCP servers. The hosted HTTP endpoint covers the
  same clients; a stdio bridge is a packaging problem, not a protocol one.
- **Transcription.** The tool takes text. Turning audio into text is the client's
  job (every MCP client can already do it) or a separate service's.
