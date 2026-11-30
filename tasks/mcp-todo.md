# MCP Server + Transcript → Tasks — Task List

Plan: [`tasks/mcp-plan.md`](./mcp-plan.md) · Decisions D1–D20 in the plan are binding.

**Verification commands**
- Type check: `npm run typecheck` · Lint: `npm run lint` · Tests: `npm test` (Vitest)
- Full gate: `npm run check` (typecheck → lint → test → build)
- PocketBase: `docker compose up -d` applies `pb_migrations/` on container start
- Dev app: `npm run dev`

---

## Phase 1 — Domain foundation

### Task 1: `src/domain/transcript-tasks.ts`

**Description:** The pure planning logic: turn a list of extracted candidates into a
list of tasks to create plus a list of skips. No I/O, no React — the same shape as
`src/domain/task-board.ts` and `src/domain/task-import.ts`.

**Acceptance criteria:**
- [ ] Exports `TranscriptCandidate`, `PlannedTask`, `TranscriptPlan` and:
  - [ ] `normalizeTaskTitle(title)` — trim, collapse whitespace, lower-case, strip trailing punctuation. Mirrors `taskLookupKey` in `src/domain/task-import.ts` so the CSV import and this tool agree on "the same task" (D13).
  - [ ] `buildTaskDescription(candidate)` — the model's `description`, plus the `evidence` quote under a `From the transcript:` heading. Returns `null` when there is neither (D11).
  - [ ] `planTranscriptTasks(candidates, options)` — resolves the project, applies the defaults, and splits the result into `create` and `skipped`.
  - [ ] `formatTranscriptSummary(plan)` — the human-readable summary the tool returns.
- [ ] Project resolution (D12): `options.fallbackProjectId` wins; else the candidate's `projectId` **only if** it is in `options.allowedProjectIds`; else `null`.
- [ ] Dedupe (D13): normalised title + same project → skipped with reason `duplicate`. The same title in a *different* project is not a duplicate. A duplicate inside one batch is skipped too.
- [ ] An empty title is skipped with reason `empty_title`.
- [ ] Defaults come from `options`: `defaultStatus` (D14 → `todo`) and `defaultPriority` (D14 → `normal`).
- [ ] `due_date` and `estimate_minutes` stay `null` when the model omits them; `estimate_minutes` is a positive integer or `null`.
- [ ] No `TaskInsert` is produced here — the handler maps `PlannedTask` onto `TaskInsert`.

**Verification:**
- [ ] `npm run typecheck` passes.

### Task 2: `src/domain/transcript-tasks.test.ts`

**Description:** The unit tests for Task 1, colocated in `src/domain/` like every other domain test in the repo.

**Acceptance criteria:**
- [ ] Cases: empty title skipped; duplicate in the same project skipped; same title in a different project **not** skipped; duplicate inside one batch skipped; caller's `projectId` overrides the model's; a model `projectId` outside `allowedProjectIds` becomes `null`; `dueDate` / `estimateMinutes` stay `null` when omitted; the description carries the evidence quote; the summary lists both created and skipped tasks.
- [ ] Runs in the default node environment (no `@vitest-environment` docblock needed — the module is pure).
- [ ] `npm test` passes.

---

## Phase 2 — The MCP server

### Task 3: `src/lib/mcp-auth.ts`

**Description:** The token verification for the MCP route, plus the client-config
snippet the settings panel shows.

**Acceptance criteria:**
- [ ] `verifyMcpToken(bearerToken)` returns `{ pb, userId }` for a valid token and `null` otherwise.
- [ ] Verification uses `pb.collection("users").authRefresh()` on a client whose `authStore` carries the presented token — the method PocketBase documents for verifying a 3rd-party auth token (D5).
- [ ] The returned PocketBase client is **user-scoped**, so the collection API rules apply as they do for the browser session (D5).
- [ ] No superuser identity, no privileged read, no second authorisation path (D5).
- [ ] An invalid or expired token returns `null` rather than throwing.
- [ ] `clientConfig(endpoint)` returns a ready-to-paste JSON config for Claude Desktop, Claude Code and Cursor.

**Verification:**
- [ ] `npm run typecheck` passes.

### Task 4: `src/app/mcp/route.ts`

**Description:** The MCP endpoint itself.

**Acceptance criteria:**
- [ ] `src/app/mcp/route.ts` exports `GET` and `POST` (D1).
- [ ] `export const runtime = "nodejs"` and `export const maxDuration = 60` (D19).
- [ ] `createMcpHandler(initServer, { serverInfo: { name: "logr-mcp", version: "1.0.0" } }, { disableSse: true, sessionIdGenerator: undefined })` (D2) — stateless Streamable HTTP, **no Redis** (the SSE branch of `mcp-handler@1.1.0` requires it).
- [ ] `withMcpAuth(handler, verifyToken, { required: true })` — **no** `resourceMetadataPath` and **no** `/.well-known/oauth-protected-resource` route (D6). `withMcpAuth` puts a `resource_metadata=` URL in the `WWW-Authenticate` header either way, so an OAuth-only client will fetch it and get a `404` — an honest failure, rather than a flow that does not exist.
- [ ] `initServer` registers **every tool from `src/api/agent-tools.ts`** (D3) with `server.tool(tool.name, tool.description, tool.schema, handler)`.
- [ ] The registry's Zod raw shapes are passed straight through — the MCP SDK 1.26 `zod-compat` layer handles zod v4 shapes, so no hand-rolled JSON Schema conversion is needed.
- [ ] **Destructive tools are skipped** (D4): `delete_client`, `delete_project`, `delete_session`, `delete_invoice` are not registered. MCP has no confirmation affordance.
- [ ] The handler pulls `{ pb, userId }` from `extra.authInfo` and calls `tool.handler(args, { pb, userId })` (D3).
- [ ] The route does **not** import anything from `src/actions/` — Server Actions need `cookies()` and cannot be used from a route handler for an MCP client (D16).
- [ ] `export const dynamic = "force-dynamic"` so the endpoint is never cached.
- [ ] The route is **not** behind `src/proxy.ts` (its matcher is `/app/:path*`), so an unauthenticated call gets a `401`, not a `302` to the login page.
- [ ] The file contains **no reference to the old backend** — `src/no-supabase-imports.test.ts` scans every `.ts`/`.tsx`/`.mdx` under `src/` for that word and only allow-lists `api/agent-tools.ts` (D: the guard is a build breaker).

**Verification:**
- [ ] `npm run typecheck` passes.
- [ ] `npm run build` succeeds.

### Task 5: Manual verification of the endpoint

**Description:** Prove the endpoint works before building anything on top of it.

**Acceptance criteria:**
- [ ] `POST /mcp` with no `Authorization` header → `401`.
- [ ] `POST /mcp` with a garbage token → `401`.
- [ ] `POST /mcp` with a valid PocketBase user token → a JSON-RPC response.
- [ ] `tools/list` returns the registry's non-destructive tools; `delete_client` is **not** among them (D4).
- [ ] `tools/list` shows a sensible JSON Schema for `create_task` (zod v4 shapes reach the wire intact).
- [ ] `GET /mcp` → `405` from the transport (stateless Streamable HTTP has no GET stream).

---

## Phase 3 — The tools

### Task 6: `src/lib/anthropic.ts`

**Description:** One place that knows about the Anthropic API key, so "is a key
configured?" is answered the same way everywhere (D10).

**Acceptance criteria:**
- [ ] Exports a factory that returns an `Anthropic` client, or `null` when `ANTHROPIC_API_KEY` is unset.
- [ ] `src/app/api/chat/route.ts` and `src/app/api/suggest/route.ts` are refactored to use it. **Their behaviour does not change**: the chat still returns `{ type: "disabled" }` and the suggest route still returns `{ suggestion: null }` without a key.
- [ ] The model name stays `claude-sonnet-4-6` (the repo's existing choice).
- [ ] No key, no request, no log line that could contain a key.

### Task 7: `create_task` in the tool registry

**Description:** The atomic tool. Everything else can be built on it.

**Acceptance criteria:**
- [ ] Added to `src/api/agent-tools.ts` with `schema`: `name` (string, required), `projectId?`, `description?`, `status?`, `priority?`, `estimateMinutes?`, `dueDate?`.
- [ ] `status` and `priority` are constrained to the values in `src/types/database.ts` (`TaskStatus`, `TaskPriority`) — the same enums the board and the migrations use.
- [ ] A `projectId` that is not one of the user's projects is an **error**, not a silent no-project.
- [ ] Defaults: `status` `todo`, `priority` `normal` (D14).
- [ ] The task is written with `pb.collection("tasks").create({ ...fromTask({ ...data, user_id: userId }), user: userId })` — the mapper handles the relation encoding (`project`/`priority`/`due_date` become `""`, not `null`).
- [ ] `estimate_minutes` is `undefined`, not `null`, when there is no estimate.
- [ ] The position comes from `nextPosition(tasks, status)` (`src/domain/task-board.ts:250`).
- [ ] The handler returns a short human-readable string (title, project, status, priority) — the registry's contract is a plain string.
- [ ] The tool is **not** destructive, so it appears on both surfaces (D3, D4).

**Verification:**
- [ ] `npm test` passes.

### Task 8: `create_tasks_from_transcript` in the tool registry

**Description:** The headline tool.

**Acceptance criteria:**
- [ ] Added to `src/api/agent-tools.ts` with `schema`: `transcript` (string, required, max 100 000), `projectId?`, `clientId?`, `status?`, `priority?`, `dryRun?` (D19).
- [ ] Without `ANTHROPIC_API_KEY` the handler returns a clear message saying no key is configured and pointing at `create_task` — it does not throw (D10).
- [ ] Loads the user's projects (with `expand: "client"`) and builds the candidate list shown to the model as `- id: name (client: name)`.
- [ ] A `clientId` narrows the candidate list to that client's projects; an unknown `clientId` is an error.
- [ ] Calls the model with `messages.parse` + `zodOutputFormat`, following `src/app/api/suggest/route.ts` (D9).
- [ ] The system prompt encodes the rules in the plan: concrete commitments only; imperative titles ≤ 80 chars; `projectId` must come from the list; `urgent` only for a stated deadline; `dueDate` only for a stated date (never a relative phrase); `estimateMinutes` only for a stated duration; `evidence` is a verbatim quote ≤ 200 chars; few specific tasks beat many vague ones; an empty list is a valid answer.
- [ ] The model's `projectId` is validated against the candidate list; an id it invented becomes `null` (D12).
- [ ] `planTranscriptTasks` (Task 1) does the planning; the handler does the I/O (D15).
- [ ] `dryRun: true` plans and reports but creates nothing (D8).
- [ ] Each planned task is created with the same mapper path as `create_task`, with positions assigned in transcript order (D14).
- [ ] The response lists what was created and what was skipped and why (D13).
- [ ] The tool is **not** destructive.

**Verification:**
- [ ] `npm test` passes.

### Task 9: The in-app chat picks up both tools

**Description:** Confirm the shared registry really is shared, and that the chat
behaves (D3, D20).

**Acceptance criteria:**
- [ ] `/api/chat` lists `create_task` and `create_tasks_from_transcript` with no change to `src/app/api/chat/route.ts` — the tool list is derived from `agentTools`.
- [ ] The chat's `MUTATING` regex in `src/components/chat/chat-panel.tsx` already matches `create_*`, so the dashboard reloads after a successful call — verified, not assumed.
- [ ] The chat's Anthropic tool schema conversion (`z.toJSONSchema`) handles the new tools' schemas.
- [ ] The chat's `MAX_STEPS = 8` is still enough for a transcript run (one extraction call, then the creates).

---

## Phase 4 — The settings surface and the docs

### Task 10: `src/actions/mcp.ts` — issue the token

**Description:** The server action behind the settings panel.

**Acceptance criteria:**
- [ ] `issueMcpToken()` requires an authenticated session (`getAuthedPb()`), so it can only be called by the signed-in user.
- [ ] Mints a fresh token with `pb.collection("users").authRefresh()` on the cookie-scoped client and returns the raw token.
- [ ] The token is **returned, never persisted**. Logr stores nothing about it.
- [ ] No key, no secret, no cookie is written — the browser session is untouched by the call.

### Task 11: `src/app/app/settings/mcp/page.tsx` + `src/components/shared/mcp-panel.tsx`

**Description:** The settings surface (D17).

**Acceptance criteria:**
- [ ] A new page at `/app/settings/mcp`, linked from the settings form next to "Manage integrations".
- [ ] Shows the endpoint URL (derived from `APP_URL` / the request origin).
- [ ] A "generate token" action that calls `issueMcpToken()` and shows the token **once**, with a warning that it is a full account credential that should be treated like a password.
- [ ] A copy-ready client config for Claude Desktop, Claude Code and Cursor.
- [ ] Copy-to-clipboard uses the repo's existing `copyToClipboard` from `src/lib/clipboard.ts`.
- [ ] The panel states plainly that signing out does **not** revoke the token, and that changing the password does.
- [ ] i18n keys go in `src/i18n/app.ts` (en / uk / ru), matching the existing plan's convention.
- [ ] The panel renders sensibly when the app is self-hosted on a plain HTTP origin.

### Task 12: `pb_migrations/1758000018_set_users_token_duration.js`

**Description:** Decouple the MCP token's lifetime from the web session's (D7).

**Acceptance criteria:**
- [ ] Sets `users.authToken.duration` to 365 days via `app.findCollectionByNameOrId("users")` — never a hand-written collection id.
- [ ] Has a `down` step that restores the previous duration.
- [ ] The migration is idempotent: running it twice changes nothing.

### Task 13: Cap the browser cookie's lifetime

**Description:** The other half of D7 — the web session must not silently inherit
the longer token life.

**Acceptance criteria:**
- [ ] `src/lib/session-cookie.ts`'s `tokenMaxAge` is capped at `SESSION_MAX_AGE` (7 days) instead of returning the token's full remaining lifetime.
- [ ] The comment explains **why**: the token is long-lived for MCP clients, the browser session is not.
- [ ] `src/lib/session-cookie.test.ts` covers the cap.

### Task 14: `docs/MCP.md`

**Description:** The client setup guide (the old one was deleted with the Supabase
migration).

**Acceptance criteria:**
- [ ] The endpoint, the transports (Streamable HTTP only) and the fact that SSE is disabled.
- [ ] How to get a token (Settings → MCP) and the warning about what it grants.
- [ ] Client configs for Claude Desktop, Claude Code and Cursor.
- [ ] The full tool list, including `create_task` and `create_tasks_from_transcript`, with their arguments.
- [ ] **An honest "no OAuth" section:** there is no Authorization Server, so clients that only support OAuth auto-discovery cannot connect; use manual headers (D6).
- [ ] The revocation story: changing the password invalidates every token; signing out does not.
- [ ] The self-hoster note: without `ANTHROPIC_API_KEY` the transcript tool is unavailable and `create_task` still works (D10).
- [ ] `README.md` is updated where it currently says a PocketBase-native MCP endpoint is "an open follow-up" (`README.md:265`).

---

## Final gate

- [ ] `npm run check` passes (typecheck → lint → test → build).
- [ ] `docker compose up -d` applies the new migration cleanly on an existing database.
- [ ] `src/no-supabase-imports.test.ts` still passes. Only `src/api/agent-tools.ts` is allow-listed, so **no new file under `src/` may contain the word "supabase"** — `src/app/mcp/route.ts`, `src/lib/mcp-auth.ts`, `src/lib/anthropic.ts` and `src/actions/mcp.ts` must not mention the old backend. `docs/MCP.md` and `tasks/*.md` are outside `src/` and are not scanned.
- [ ] A real transcript, run through the MCP client end to end, lands on the board with the right project, the right priority and no duplicates.
