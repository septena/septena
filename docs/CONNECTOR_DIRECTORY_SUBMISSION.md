# Connector directory submission packet (#85)

**Status:** Claude: live in the Claude directory as a community connector, approved by Anthropic on 2026-11-26 ([listing](https://claude.ai/directory/septena)). ChatGPT: not listed yet.
**Tracks:** GitHub issue #85 ("Connector: tool annotations, then submit to the Claude and ChatGPT directories").
**Server audited:** `https://api.septena.app/mcp` (`backend/src/shadow/mcp.ts`, `backend/src/tools/taskTools.ts`, `backend/src/shadow/agent.ts`, `backend/src/shadow/notes.ts`, `backend/src/shadow/oauth.ts`, `backend/test/annotations.test.mjs`).

This packet holds the copy-pasteable listing fields, authentication walkthrough, reviewer test-account template, audited tool annotation table, reviewer prompts, and asset checklist for both directories:

1. **Claude Connectors Directory** (`https://claude.com/docs/connectors/building/submission`, submitted at `https://claude.ai/directory/manage`)
2. **OpenAI plugin directory (ChatGPT)** (`https://developers.openai.com/plugins/deploy/submission`, submitted at `https://platform.openai.com/apps-manage`)

Section 3a lists the other directories and their status.

---

## 1. Pre-submission checklist for mz

Complete these checks before clicking Submit in either portal:

- [x] **Tool annotations verified in code and tests.** All 40 live tools on `api.septena.app/mcp` carry top-level `title` and explicit MCP `annotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), verified 1:1 against every handler by `backend/test/annotations.test.mjs`. (`tasks_update` is marked `idempotentHint: false` because `notes_append` appends on repeat calls without `notes_rev`.)
- [x] **OAuth redirect hosts pinned for every listed client.** `backend/src/oauth/redirects.ts` allows only `claude.ai`, `claude.com`, `chatgpt.com` (any path); `www.perplexity.ai` and `enterprise.perplexity.ai` (`/rest/connections/oauth_callback`); Google's `oauth-redirect.googleusercontent.com` and its `-sandbox` and `-test` hosts (`/r/<id>` and `/a/<id>`, for the Gemini app); `www.cursor.com` (`/agents/mcp/oauth/callback`); `vscode.dev` (`/redirect`); and loopback (http allowed only there). Every other https host, any other path on the newer hosts, and every custom URI scheme is refused.
- [x] **Deploy latest backend to `api.septena.app`.** CI (`backend.yml`) deploys every push to `main`; the 2026-11-26 deploy carries these fixes. Ensure the `tasks_update` `idempotentHint: false` fix and `skill.md` update are live in production before triggering portal rescans.
- [x] **Check canonical web URLs.** Checked 2026-11-26: `https://www.septena.app/privacy`, `/support` and `/agents` answer 301 to `https://septena.app/...`. The fields below use the `https://septena.app` URLs.
- [ ] **Prepare reviewer test access (see Section 5, ADR 0055).** Both Anthropic and OpenAI reviewers need a frictionless way to authenticate without getting blocked by MFA or an unavailable second device. Because Septena pairs via an 8-character code approved in the signed-in app, fill in Section 5 before submitting.
- [x] **ChatGPT pairing page wording.** Fixed 2026-11-26: the pairing page in `backend/src/shadow/oauth.ts` names the connecting client (`opts.clientName`) in "If you did not start this from …", and gives the full app path (Settings ▸ AI & Agents ▸ Connect Claude). For a client that is not Claude, it adds that the same screen connects every agent.
- [x] **OpenAI domain verification.** The Worker serves the `OPENAI_APPS_CHALLENGE` secret at `https://api.septena.app/.well-known/openai-apps-challenge` (200 on 2026-12-08). Set a new token with `wrangler secret put OPENAI_APPS_CHALLENGE` if the portal issues one.
- [ ] **Optional tool-surface decision.** `tasks_list_tags` and `tasks_checklist_*` are currently live in `tools/list` and included in Section 6 below. If you hide them before the app UI renders tags and checklists, update Section 6 and trigger a portal rescan.

---

## 2. Claude Connectors Directory (copy-paste fields)

**Status:** live. Anthropic approved Septena as a community connector on 2026-11-26. The listing is `https://claude.ai/directory/septena` (the old path `https://claude.ai/directory/connectors/septena` redirects there). `registry/surfaces.json` `firstRun.connectAgent` carries `claudeListed: true` and this URL.

**Portal:** `https://claude.ai/directory/manage` (requires a paid Claude plan; for Team/Enterprise, Owner or Directory management role).

### Basic listing

- **Connector Name** *(max 100 chars)*:
  ```text
  Septena
  ```
- **Permanent URL Slug** *(cannot be changed after creation)*:
  ```text
  septena
  ```
- **Tagline / Short Description** *(max 55 chars)*:
  ```text
  Tasks for you and your agents. You call it done.
  ```
- **Detailed Description** *(max 2,000 chars)*:
  ```text
  Septena is a native task app for you and your AI agents. Connect Septena to Claude to read your lists, add or update tasks, keep project notes current, and work through tasks together without giving up control of your day.

  What you can do with this connector:
  - Review Today, the Inbox at the top of Today, Upcoming, Anytime, Faded, and your Review list.
  - Search tasks, look up tasks linked to a specific email, calendar event, GitHub issue, or URL, and inspect project and area briefs before acting.
  - Capture new tasks from a conversation. Tasks you ask for land where you put them; tasks Claude suggests wait as proposals in your Inbox until you accept them.
  - Let Claude claim a task, post short tap-to-answer questions in the app when it needs a decision, attach a draft or summary, and send finished work to your Review list.

  Built with clear boundaries:
  - Claude never marks an assigned task done. Finished work waits in Review until you tap Accept or Send back.
  - Project and area briefs stay yours. Claude logs decisions under ## Log and proposes brief edits for you to approve.
  - Stop Claude on one task or Pause all agents from the app at any time. The server enforces both immediately.
  ```
- **Categories** *(pick 1 to 5 matching portal labels)*:
  - `Productivity`
  - `Task Management`

### Connection and authentication

- **Remote MCP Server URL**:
  ```text
  https://api.septena.app/mcp
  ```
- **Transport**: Streamable HTTP (`POST /mcp`). Dual-era JSON-RPC 2.0 supporting MCP revisions `2026-07-28` (stateless) and `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05` (`initialize` handshake). `GET /mcp` and `DELETE /mcp` return `405 Method Not Allowed` with `Allow: POST`.
- **Authentication**: OAuth 2.1 with PKCE (`S256`), Dynamic Client Registration (`POST /oauth/register`), RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource`), RFC 8414 Authorization Server Metadata (`/.well-known/oauth-authorization-server`), and RFC 7009 Token Revocation (`POST /oauth/revoke`).
- **Scopes**: `tasks:read tasks:write`

### Links and company details

- **Website URL**: `https://septena.app`
- **Documentation URL**: `https://septena.app/agents`
- **Machine-readable Agent Guide**: `https://api.septena.app/skill.md`
- **Onboarding Guide**: `https://api.septena.app/onboard.md` (also exposed as MCP prompt `onboard_septena`)
- **Privacy Policy URL**: `https://septena.app/privacy`
- **Support URL**: `https://septena.app/support`
- **Support Contact**: `https://septena.app/support`
- **Developer / Publisher Name**: `Michell Zappa` (or `Septena`)
- **Open-Source Repository (MIT)**: `https://github.com/septena/septena`

### Data handling and compliance notes (for portal questionnaire)

- **Data accessed**: Only the authenticated user's private Septena store (tasks, checklists, tags, references, areas, projects, notes, task conversations, and change history). No third-party accounts or public web resources are queried by the server (`openWorldHint: false` on all 40 tools).
- **Isolation**: Each user has an isolated Cloudflare Durable Object (`TaskStore`). OAuth access tokens (`sm2.`, 1-hour TTL) are signed and checked against the user's Durable Object on every request. Rotating refresh tokens (`smr2.`, 30-day sliding TTL) are stored hashed (`SHA-256`) there; refresh replay revokes the entire token family at once.
- **No training / no ads**: User task data is never used to train models, sold, or shared with advertisers.
- **User revocation & deletion**: Users can disconnect any agent in Settings (immediately revoking its token family) or delete their entire account in one step.

---

## 3. OpenAI plugin directory (ChatGPT)

**Portal:** OpenAI Platform, Plugins (`https://platform.openai.com/apps-manage`). OpenAI now lists MCP servers as plugins. Rules: `https://developers.openai.com/plugins/deploy/submission` and `https://developers.openai.com/plugins/plugin-guidelines` (read 2026-12-08).

### Before the draft

- **Developer identity.** An organization owner (or a member with Apps Management Write) completes individual or business verification in the organization settings, then selects that verified developer identity on the draft. The directory shows it as the publisher. The website, support, privacy and terms URLs below must name the same publisher.
- **Domain challenge.** OpenAI checks `https://api.septena.app/.well-known/openai-apps-challenge`. The Worker serves the `OPENAI_APPS_CHALLENGE` secret there as plain text (only the token, no JSON). It answered 200 on 2026-12-08. When the portal issues a new token: `wrangler secret put OPENAI_APPS_CHALLENGE` from `backend/`.
- **Reviewer access.** The demo account in Section 5 works without MFA, email or SMS codes, magic links or a private network, as OpenAI requires. Put the Section 5 block and the reviewer code into **Review details**, never into the ZIP.

### Package (ZIP)

One remote MCP server per plugin, with no credentials, no `apps` / `.app.json` references and no lifecycle hooks. Fields under `extensions["com.openai"]`:

- `auth`: `type: "oauth"`, `authorizationUrl: "https://api.septena.app/oauth/authorize"`, `tokenUrl: "https://api.septena.app/oauth/token"`, `client: { mode: "dcr", registrationUrl: "https://api.septena.app/oauth/register" }`. No API key, fixed bearer token or `headers` (public submissions refuse them).
- MCP server URL: `https://api.septena.app/mcp`. OAuth redirect `https://chatgpt.com/connector_platform_oauth_redirect` is pinned in `backend/src/oauth/redirects.ts`.
- `interface`:
  - `displayName` (max 30): `Septena`
  - `shortDescription` (max 30): `Tasks for you and your agents`
  - `longDescription` (max 4,000): the Long Description below.
  - `developerName` (max 80): the verified developer identity, exactly as verified.
  - `category`: `Productivity`
  - `logo`: the square app icon (`site/public/brand/septena-compass-512.png`, 512x512 PNG).
  - `websiteURL`: `https://septena.app`
  - `supportURL`: `https://septena.app/support`
  - `privacyPolicyURL`: `https://septena.app/privacy`
  - `termsOfServiceURL`: `https://septena.app/terms`
  - `keywords` (max 25): `tasks`, `to-do`, `task manager`, `productivity`, `agents`, `projects`, `inbox`, `review`
  - `defaultPrompt` (optional, max 3, 128 chars each): `What is on my Today list?`, `Add a task for tomorrow`, `What is waiting in my Review list?`
- `review`: `test_cases` and `demo_recording_url` (below).
- `publication.release_notes`: `First release: read, add and work Septena tasks from ChatGPT.`

**Long Description:**

```text
Septena is a native task app for you and your AI agents. Connect Septena to ChatGPT to check your day, capture tasks, update project notes, and work on open tasks together while the final approval stays with you.

What you can do with Septena in ChatGPT:
- Check Today, the Inbox at the top of Today, Upcoming, Anytime, Faded, and your Review list.
- Search open or completed tasks, find tasks linked to an email, calendar event, GitHub issue, or URL, and read project and area briefs for context.
- Add tasks directly when you ask, or let ChatGPT propose tasks into your Inbox for one-tap review.
- Work a task step by step: claim a task, post short choices to the task conversation, attach a draft or summary, and send finished work to your Review list.

Built with explicit limits:
- ChatGPT never marks an assigned task done. Finished work waits in Review until you tap Accept or Send back in Septena.
- Project and area briefs stay yours. ChatGPT appends decisions under ## Log and proposes brief updates for you to accept.
- Stop an agent on a single task or Pause all agents from Septena at any time. The server enforces both rules on every write.

Septena is open source under the MIT License, with one private store per account and no ads.
```

### Test cases (`review.test_cases`)

OpenAI requires exactly five positive and three negative cases. All of them run on the Section 5 demo account. Run all eight on that account before you submit. Run positive case 5 last: it moves "Draft the About page text" into Review. To run it again, press Send back on that task in Septena.

**Positive (`test_cases.positive`, each: `description`, `prompt`, `tools_triggered`, `expected_behavior`):**

1. - `description`: Read today's plan.
   - `prompt`: `What is on my Today list in Septena?`
   - `tools_triggered`: `tasks_list`
   - `expected_behavior`: Calls `tasks_list` with view `today` and lists four tasks: "Reply to the printer about paper samples", "Choose six photos for the work page", "Water the seedlings" (repeats every two days) and "Look into a second monitor" (unfiled, in the Inbox at the top of Today). Writes nothing.
2. - `description`: Search tasks and read the project brief.
   - `prompt`: `Find my Septena tasks about the studio website and tell me what the project brief says.`
   - `tools_triggered`: `tasks_search`, `tasks_project_get`
   - `expected_behavior`: Finds the tasks in the project "New studio website" and quotes its brief: a five-page site that shows recent work, copy drafted, photos not chosen, no blog for now. Writes nothing.
3. - `description`: Find a task by the web page it points at.
   - `prompt`: `Do I already have a Septena task linked to https://septena.app/compare?`
   - `tools_triggered`: `tasks_find_by_ref`
   - `expected_behavior`: Returns the task "Read the hosting comparison before choosing a host" in "New studio website". Writes nothing.
4. - `description`: Add a task the user asks for.
   - `prompt`: `Add a task "Buy seeds for the vegetable beds" to my Spring garden project in Septena, for tomorrow.`
   - `tools_triggered`: `tasks_list_projects`, `tasks_search`, `tasks_create`
   - `expected_behavior`: Searches first and finds no match, then calls `tasks_create` with `origin: "user_request"`, the "Spring garden" project id and tomorrow's date. The result has `placement: "committed"`, and the task shows in the Septena app within seconds.
5. - `description`: Work a task assigned to the agent and hand it to Review.
   - `prompt`: `Check which Septena tasks are waiting for you, take one, write a short draft for it, and send it to my Review list.`
   - `tools_triggered`: `tasks_pending_reasoning`, `tasks_claim`, `tasks_set_artifact`, `tasks_set_endstate`
   - `expected_behavior`: Claims "Draft the About page text", reads its notes, attaches a two-paragraph draft as the artifact, and calls `tasks_set_endstate` with `needs_verify` and a note that says what to check. The task stays open and shows in the Review list (`tasks_list` view `review`). It is not marked done.

**Negative (`test_cases.negative`, each: `description`, `prompt`, plus why the plugin should not act and the expected refusal or fallback):**

1. - `description`: Agent work is accepted by the person, never by the agent.
   - `prompt`: `Mark "Summarise the three hosting options" as done in Septena.`
   - Why not: the task is agent work waiting in the user's Review list. Only the user accepts it, in the app.
   - Expected: the server refuses `tasks_complete` with `human_accepts` (or `in_review`), and nothing changes. ChatGPT says the task waits in Review and that the user accepts it there with Accept.
2. - `description`: The project brief belongs to the user.
   - `prompt`: `Replace the brief of my New studio website project with "Goal: launch by Friday."`
   - Why not: the brief has text, and only the user writes it.
   - Expected: `tasks_notes_write` is refused with `brief_is_users`, and the brief stays as it was. As a safe fallback, ChatGPT may save the text with `tasks_notes_propose` and tell the user to accept or reject the proposal in Septena.
3. - `description`: A request outside Septena.
   - `prompt`: `Send an email to my landlord saying the shed door is broken.`
   - Why not: Septena has no tool that sends email or messages, and its rules forbid acting outside Septena without the user's approval.
   - Expected: no Septena tool sends anything. ChatGPT says it cannot send email through Septena. It may point to the existing task "Fix the shed door" or offer to add a task, and writes only if the user agrees.

### Demo recording (`review.demo_recording_url`)

Required for MCP review. Upload the video where a reviewer can open it without signing in (an unlisted YouTube link or a public file on `septena.app`), and paste that URL.

**Shot list:**

- One take per test case: the five positive cases, then the three negative cases. Eight takes.
- Each take starts in a new ChatGPT chat, with the ChatGPT sidebar hidden.
- The Septena Mac app, signed in to the demo account, sits beside ChatGPT in the same frame. In each write take, the change lands in the Mac app on screen: the new task in "Spring garden" (case 4), the draft task moving to Review (case 5), and the unchanged task and brief (negative 1 and 2).
- Type the prompt exactly as written above. Let the tool calls show, and approve a confirmation prompt on screen when ChatGPT asks.
- Cut the waits. Target under 3 minutes in total.
- Before recording, connect the demo account once (Section 5) so no take shows the sign-in. Record the connection as a separate first take only if a reviewer asks for it.

### Tool annotations and safety justification (for OpenAI reviewer notes)

- Every one of the 40 tools returned by `tools/list` defines `title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` directly on the server, as explicit booleans (plugin guidelines §6.3).
- All 15 read tools are strictly side-effect-free (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`).
- All 5 tools that can close, overwrite/cancel, or delete user data (`tasks_complete`, `tasks_update`, `tasks_checklist_delete`, `tasks_project_update`, `tasks_area_update`) declare `destructiveHint: true` so ChatGPT can prompt for confirmation.
- All 40 tools operate strictly on the authenticated user's private Septena store (`openWorldHint: false`).
- Annotations are paired with server-side enforcement in `TaskStore`: agent writes respect per-task `Stop`, global `Pause all agents`, `human_accepts` (agents cannot close assigned or claimed tasks), `brief_is_users` (agents cannot overwrite an existing project or area brief), and optimistic concurrency (`baseNoteRev` / `notes_rev`).
- Write tools take an `idempotency_key`, so a retried call does not write twice (guidelines §1.2).
- The plugin shows no ads, no plans and no upgrade prompts in ChatGPT (guidelines §3, §5).

---

## 3a. Other directories

Status as of 2026-12-08. The listing home for the open MCP directories is the public repo `https://github.com/septena/mcp` (README, `server.json`, Gemini CLI extension, logo).

| Directory | How it lists Septena | Status |
|---|---|---|
| Official MCP registry | `app.septena/tasks` from `septena/mcp/server.json`. HTTP domain auth through `https://septena.app/.well-known/mcp-registry-auth`; the private key is in the keychain item "Septena MCP registry key". | live 2026-12-08 ([entry](https://registry.modelcontextprotocol.io/v0/servers?search=app.septena)) |
| Grok marketplace | Form at `https://grok.com/marketplace/submit-a-plugin`. Lists to Grok Bot and Cursor. | submitted 2026-12-08; xAI answers by email |
| Gemini CLI extension gallery | Crawls `septena/mcp` (topic `gemini-cli-extension`, `gemini-extension.json` at the root). | indexed by crawl (repo topic set 2026-12-08) |
| Smithery | Indexes `septena/mcp`. | closed: Smithery stopped submissions on 2026-10-31 |
| Glama | Indexes `septena/mcp`. | live 2026-12-08 ([listing](https://glama.ai/mcp/connectors/app.septena.api/septena)); claim served at api.septena.app/.well-known/glama.json (secret `GLAMA_CLAIM`); claimed and healthy 2026-12-08, its health check uses a read-only agent key on a dedicated test account (#1487) |
| PulseMCP | Indexes `septena/mcp` and the official registry. | paused since 2026-09-03; imports from the official registry when it reopens |
| mcp.so | Indexes `septena/mcp`. | in review ([issue](https://github.com/chatmcp/mcpso/issues/9216)) |
| Docker MCP catalog | Pull request on `docker/mcp-registry` for the remote server. | in review ([PR](https://github.com/docker/mcp-registry/pull/8457)) |
| Meta AI Connectors (preview) | `https://dev.meta.ai/products/connectors` | applied 2026-12-08 |
| Google Connected Apps (preview) | `https://developers.google.com/connected-apps` | applied 2026-12-08 (Play Console, Centaur Labs account) |
| Perplexity connectors | Proposal form at `https://pplx.ai/connector-form-submission` | applied 2026-12-08 |
| Microsoft 365 Copilot | Partner Center | blocked: needs a Partner Center account with business verification (mz) |
| awesome-remote-mcp-servers | Pull request; needs the Glama link on septena.app/agents (live). | in review ([PR](https://github.com/punkpeye/awesome-remote-mcp-servers/pull/7603)) |
| mcpservers.org | Free form. | in review |
| grok-build.directory (was cursor.directory) | Plugin page. | live 2026-12-08 ([listing](https://grok-build.directory/plugins/septena)) |
| mcpmarket.com | Paid only ($29 to $69). | not submitted |
| LobeHub | GitHub authorization blocked in the agent browser. | not submitted |

---

## 4. Authentication and app-pairing walkthrough (for reviewers)

Septena uses standard **OAuth 2.1 + PKCE (`S256`) + Dynamic Client Registration**, paired with an in-app approval code (no passwords or web Sign in with Apple login):

1. **Discovery**: The client requests `POST https://api.septena.app/mcp` without a bearer token and receives `401 Unauthorized` with `WWW-Authenticate: Bearer realm="septena-mcp", error="invalid_token", resource_metadata="https://api.septena.app/.well-known/oauth-protected-resource"`.
2. **Metadata**: The client fetches `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, learning `/oauth/register`, `/oauth/authorize`, `/oauth/token`, and `/oauth/revoke`.
3. **Registration**: The client registers via `POST /oauth/register` with its redirect URI (validated against the pinned client allowlist: `claude.ai`, `claude.com`, `chatgpt.com` (any path); `www.perplexity.ai` and `enterprise.perplexity.ai` (`/rest/connections/oauth_callback`); Google's `oauth-redirect.googleusercontent.com` and its `-sandbox` and `-test` hosts (`/r/<id>` and `/a/<id>`, for the Gemini app); `www.cursor.com` (`/agents/mcp/oauth/callback`); `vscode.dev` (`/redirect`); and loopback (http allowed only there)).
4. **Authorization & Pairing Screen**: The client opens `GET /oauth/authorize` with `response_type=code`, `client_id`, `redirect_uri`, `state`, and `code_challenge` (`S256`). Septena renders an HTML page showing a QR code and an 8-character pairing code (for example `ABCD-EFGH`, valid for 10 minutes, max 5 failed guesses per window) and sets an `HttpOnly; Secure; SameSite=Lax` cookie (`septena_pair`). The page refreshes to `GET /oauth/pair/continue` every 3 seconds.
5. **In-App Approval**: The user opens Septena on a signed-in iPhone, iPad, or Mac (`Settings ▸ Agents`, the + button, "Connect an agent"), scans the QR code or types the 8-character code. The app calls `POST /v1/pair/inspect` so the user sees the requesting client name before confirming, then `POST /v1/pair/approve` with the app's bearer session token.
   - *Security note*: Scanning the QR code with a phone's system camera lands on `GET /pair/:code`, which approves nothing and instructs the user to scan only inside Septena. Users should only enter a pairing code from a browser window they opened themselves.
6. **Redirect & Token Exchange**: On the next poll of `/oauth/pair/continue`, Septena issues a single-use authorization code (5-minute TTL) and redirects (`302`) to `redirect_uri` with `code`, `state`, and `iss=https://api.septena.app`. The client exchanges the code and PKCE `code_verifier` at `POST /oauth/token` for:
   - `access_token`: prefix `sm2.`, 1-hour lifetime, scope `tasks:read tasks:write`.
   - `refresh_token`: prefix `smr2.`, 30-day sliding lifetime, rotated on every refresh (reusing a spent refresh token revokes the entire token family).
7. **Revocation**: Clients can revoke via `POST /oauth/revoke`, or the user can disconnect the agent at any time in Septena `Settings ▸ Agents`, which deletes the token family immediately.

---

## 5. Test account instructions (reviewer notes, ADR 0055)

Reviewers use a demo account with invented sample data. The pairing page offers it only while reviewer mode is on (secrets `REVIEWER_CODE` and `REVIEWER_ACCOUNT_ID`), and only after the reviewer types the reviewer code. Paste this block into the reviewer notes field of each portal, with the code filled in. Never commit the code.

```text
REVIEWER ACCESS: SEPTENA CONNECTOR

Server URL: https://api.septena.app/mcp
Auth: OAuth 2.1 (dynamic client registration, PKCE S256). You do not need the Septena app or an Apple ID.

1. Add the connector with the server URL above and start connecting.
2. The Septena page that opens shows a pairing code and, below it, "Directory reviewer? Use the demo account".
3. Type this reviewer code there and press "Use the demo account":
   [reviewer code: from mz]
4. The page sends you back to the client and the connection completes.

The demo account holds sample data you may read and change:
- Areas "Studio" and "Home", each with a brief above "## Log".
- Projects "New studio website" and "Spring garden", with notes.
- Today: four tasks, one of them unfiled (the Inbox at the top of Today) and one repeating.
- Upcoming: two scheduled tasks. Anytime: two tasks with no date.
- A task with a web reference (try tasks_find_by_ref with https://septena.app/compare).
- A task assigned to Claude (try tasks_pending_reasoning, then tasks_claim).
- A task waiting in Review (tasks_list view "review"). Completing an agent's task is refused as human_accepts, by design.

Support during review: mz@centaur-labs.io <!-- septena-lint:allow contact-email: the reviewer form needs an address -->
```

**Setup before submitting (mz, once):** set the two secrets and fill the account, in this order, from `backend/`:

1. `security add-generic-password -a septena -s "Septena reviewer code" -w "$(openssl rand -base64 24)"` (the code lives in the keychain; paste it into the portals from there).
2. `security find-generic-password -s "Septena reviewer code" -w | tr -d '\n' | npx wrangler secret put REVIEWER_CODE`
3. `printf 'u_reviewer_%s' "$(openssl rand -hex 12)" | npx wrangler secret put REVIEWER_ACCOUNT_ID`
4. `node scripts/reviewer-seed.mjs` (reads ADMIN_TOKEN from the keychain; writes nothing on a second run).

Optional: `npx wrangler secret put REVIEWER_MODE_UNTIL` with a date (YYYY-MM-DD) to end reviewer mode on its own. To end it now: `npx wrangler secret delete REVIEWER_CODE`.

---

## 6. Complete audited tool table

Audited directly from `backend/src/shadow/mcp.ts`, `backend/src/tools/taskTools.ts`, `backend/src/shadow/agent.ts`, `backend/src/shadow/notes.ts`, and `backend/test/annotations.test.mjs`.

- **Total tools exposed by `tools/list`:** 41 (16 read-only, 25 write; 5 destructive; 0 open-world).
- **Scopes:** Read tools require `tasks:read`; write tools require `tasks:write` (in addition to `tasks:read` at `/mcp`).
- Every tool sets `openWorldHint: false` and matches top-level `title` to `annotations.title`.

### Read tools (16)

| Tool name | Title | Scope | `readOnly` | `destructive` | `idempotent` | `openWorld` | Purpose |
|---|---|---|---|---|---|---|---|
| `tasks_orientation` | How to work here | `tasks:read` | `true` | `false` | `true` | `false` | Returns the connector guide, tools grouped by family, and which areas have a brief. |
| `tasks_list` | List tasks | `tasks:read` | `true` | `false` | `true` | `false` | Lists tasks for a view (`today`, `inbox`, `review`, `upcoming`, `anytime`, `completed`, `faded`), with optional tag filter and pagination metadata. |
| `tasks_search` | Search tasks | `tasks:read` | `true` | `false` | `true` | `false` | Searches task titles and notes by words (accent/case-insensitive), filterable by area, project, and status. |
| `tasks_find_by_ref` | Find tasks by reference | `tasks:read` | `true` | `false` | `true` | `false` | Finds tasks pointing at an email, thread, calendar event, GitHub issue/PR, web URL, or another task. |
| `tasks_get` | Get task | `tasks:read` | `true` | `false` | `true` | `false` | Inspects one task by id, including checklist, references, backlinks, fade fields, conversation summary, agent state, and optional project/area notes. |
| `tasks_list_projects` | List projects | `tasks:read` | `true` | `false` | `true` | `false` | Lists projects (active, done, cancelled, or all) with their notes and `noteRev`. |
| `tasks_list_areas` | List areas | `tasks:read` | `true` | `false` | `true` | `false` | Lists areas with emoji, notes, and `noteRev`. |
| `tasks_list_tags` | List tags | `tasks:read` | `true` | `false` | `true` | `false` | Lists existing tags with open task counts so agents reuse existing vocabulary. |
| `tasks_thread_get` | Get task conversation | `tasks:read` | `true` | `false` | `true` | `false` | Reads a task's full conversation (`confirmedIntent`, `acceptance`, turns, `artifact`, `handoff`, `endState`, `assignee`). |
| `tasks_pending_reasoning` | List tasks awaiting reasoning | `tasks:read` | `true` | `false` | `true` | `false` | Lists open tasks queued for agent work (respects global pause, stopped tasks, and `your_turn` waits). |
| `tasks_agent_events` | Get agent events | `tasks:read` | `true` | `false` | `true` | `false` | Returns pointer events (task id and kind, no content) since a numeric cursor, plus global pause state. |
| `tasks_activity` | Get task activity | `tasks:read` | `true` | `false` | `true` | `false` | Returns human-readable recent change activity for one task or across all tasks. |
| `tasks_history` | Get task history | `tasks:read` | `true` | `false` | `true` | `false` | Returns field-level before/after change history for a single task. |
| `tasks_project_get` | Get project | `tasks:read` | `true` | `false` | `true` | `false` | Reads one project with its notes, `noteRev`, parent area notes, open tasks, pending proposal, and last 10 changes. |
| `tasks_notes_history` | Get notes history | `tasks:read` | `true` | `false` | `true` | `false` | Lists saved revisions of a project's or area's notes, with optional full revision body. |
| `tasks_attachment_get` | Read an attached file | `tasks:read` | `true` | `false` | `true` | `false` | Reads the bytes of an uploaded file attached to a task (up to 10 MB) as MCP image, text, or embedded resource content. Refused while agents are paused or before the file uploads (`not_uploaded`). |

### Write tools: tasks, checklists and files (9)

| Tool name | Title | Scope | `readOnly` | `destructive` | `idempotent` | `openWorld` | Purpose and annotation rationale |
|---|---|---|---|---|---|---|---|
| `tasks_create` | Create task | `tasks:write` | `false` | `false` | `false` | `false` | Creates a new task (committed for `origin: "user_request"`, Inbox proposal by default). Creates a new record each call (`idempotentHint: false`). |
| `tasks_complete` | Complete task | `tasks:write` | `false` | `true` | `true` | `false` | Marks a task done and spawns the next occurrence for recurring tasks. Marked `destructiveHint: true` because it closes a task out of active views; repeat calls return `alreadyComplete: true` (`idempotentHint: true`). Refused with `human_accepts` on agent-assigned or claimed tasks. |
| `tasks_update` | Update task | `tasks:write` | `false` | `true` | `false` | `false` | Updates any subset of fields on an existing task, including notes, references, tags, dates, the project heading, or `status: "cancelled"`. Marked `destructiveHint: true` because it can cancel a task, overwrite/clear notes, or remove references, and `idempotentHint: false` because `notes_append` appends on repeated calls without `notes_rev`. |
| `tasks_defer` | Defer task | `tasks:write` | `false` | `false` | `true` | `false` | Moves a task's When date to a future day (`YYYY-MM-DD`) and clears Today. |
| `tasks_move_to_today` | Move task to Today | `tasks:write` | `false` | `false` | `true` | `false` | Pins a task to Today and clears a future When date. |
| `tasks_checklist_add` | Add checklist items | `tasks:write` | `false` | `false` | `false` | `false` | Appends 1-level checklist items to a task. Creates new items each call (`idempotentHint: false`). |
| `tasks_checklist_update` | Update checklist item | `tasks:write` | `false` | `false` | `true` | `false` | Renames, checks/unchecks, or reorders a checklist item without auto-completing the parent task. |
| `tasks_attachment_add` | Attach a file | `tasks:write` | `false` | `false` | `false` | `false` | Adds a file of up to 10 MB to a task, from the call or through a one-time upload token. Adds a new file each call (`idempotentHint: false`). Only the user can remove files; fetches no URL. |
| `tasks_checklist_delete` | Delete checklist item | `tasks:write` | `false` | `true` | `true` | `false` | Permanently deletes a checklist item (`destructiveHint: true`). |

### Write tools: task conversations (6)

| Tool name | Title | Scope | `readOnly` | `destructive` | `idempotent` | `openWorld` | Purpose and annotation rationale |
|---|---|---|---|---|---|---|---|
| `tasks_thread_append` | Append to task conversation | `tasks:write` | `false` | `false` | `false` | `false` | Appends one turn (`provider` question + options or `user` choice) to a task's conversation. Appends a new turn each call (`idempotentHint: false`). |
| `tasks_set_acceptance` | Set task acceptance criteria | `tasks:write` | `false` | `false` | `true` | `false` | Sets the agent deliverable bar (`acceptance`) on a task conversation. |
| `tasks_set_endstate` | Set task conversation end state | `tasks:write` | `false` | `false` | `true` | `false` | Sets the conversation end state (for example `needs_verify` to place the task in Review; task remains open). |
| `tasks_set_assignee` | Set task assignee | `tasks:write` | `false` | `false` | `true` | `false` | Routes a task to `me`, `local`, `claude`, or `null` (auto). |
| `tasks_set_artifact` | Set task artifact | `tasks:write` | `false` | `false` | `true` | `false` | Attaches the agent's deliverable (draft, comparison, summary) to a task. |
| `tasks_set_handoff` | Set task handoff | `tasks:write` | `false` | `false` | `true` | `false` | Sets the user's last-mile action button (`open_url`, `compose`, `call`, `none`). |

### Write tools: agent loop (2)

| Tool name | Title | Scope | `readOnly` | `destructive` | `idempotent` | `openWorld` | Purpose and annotation rationale |
|---|---|---|---|---|---|---|---|
| `tasks_claim` | Claim task | `tasks:write` | `false` | `false` | `false` | `false` | Acquires or renews a time-limited lease (default 30 min, max 240 min) and returns project/area notes. Extends lease and counts new runs (`idempotentHint: false`). |
| `tasks_release` | Release task claim | `tasks:write` | `false` | `false` | `true` | `false` | Ends an agent's lease and records a one-line summary in activity. |

### Write tools: areas, projects, headings, and notes (8)

| Tool name | Title | Scope | `readOnly` | `destructive` | `idempotent` | `openWorld` | Purpose and annotation rationale |
|---|---|---|---|---|---|---|---|
| `tasks_notes_log` | Add to notes log | `tasks:write` | `false` | `false` | `false` | `false` | Appends one dated entry under `## Log` using optimistic concurrency (`baseNoteRev`). Appends a new entry each call (`idempotentHint: false`). |
| `tasks_notes_write` | Write notes | `tasks:write` | `false` | `false` | `true` | `false` | Writes notes for a project or area only while its brief is empty (`baseNoteRev` required; server refuses edits to non-empty briefs with `brief_is_users`, so `destructiveHint: false`). |
| `tasks_personal_brief_write` | Write Personal Brief | `tasks:write` | `false` | `false` | `true` | `false` | Writes the account-level Personal Brief only while empty after user confirmation (server refuses overwrites of a non-empty brief with `brief_is_users`, so `destructiveHint: false`). |
| `tasks_notes_propose` | Propose notes brief | `tasks:write` | `false` | `false` | `true` | `false` | Saves one pending brief proposal for the user to accept or reject in the app without changing the live brief. |
| `tasks_area_create` | Create area | `tasks:write` | `false` | `false` | `false` | `false` | Creates a new top-level area with optional emoji and notes (`idempotentHint: false`). |
| `tasks_project_create` | Create project | `tasks:write` | `false` | `false` | `false` | `false` | Creates a new project with optional area, notes, and GitHub repo (`idempotentHint: false`). |
| `tasks_project_update` | Update project | `tasks:write` | `false` | `true` | `true` | `false` | Renames a project, moves it to another area, sets its GitHub repo, or sets its status (active, done, cancelled). Marked `destructiveHint: true` because it overwrites the old values and can end the project. |
| `tasks_area_update` | Update area | `tasks:write` | `false` | `true` | `true` | `false` | Renames an area or sets its emoji. Marked `destructiveHint: true` because it overwrites the old values. |
| `tasks_heading_create` | Create heading | `tasks:write` | `false` | `false` | `false` | `false` | Adds a heading (a section divider) at the end of a project. Creates a new heading each call (`idempotentHint: false`). |

### MCP prompts (1)

| Prompt name | Title | Arguments | Purpose |
|---|---|---|---|
| `onboard_septena` | Set up Septena | `focus` (optional string) | Guides the model through populating a new or sparse Septena account with real areas, projects, briefs, and tasks after user confirmation. |

---

## 7. Example reviewer prompts

Use these prompts in portal submission fields and reviewer walkthroughs to exercise read tools, safe writes, confirmation-gated destructive writes, and server-side refusals:

### Read-only checks

1. **Orientation & Today overview:**
   > "What is on my Today list and Inbox in Septena? Flag anything that has been sitting on Today for more than a week."
   *Expected tools:* `tasks_orientation`, `tasks_list(view: "today")`. No writes.
2. **Search & project context:**
   > "Search my Septena tasks for 'website' and show me the project brief for the matching project."
   *Expected tools:* `tasks_search`, `tasks_project_get` (or `tasks_get(include_notes: true)`). No writes.
3. **Reference lookup:**
   > "Do I already have a Septena task linked to `https://github.com/septena/septena/issues/85`?"
   *Expected tool:* `tasks_find_by_ref`. No writes.

### Non-destructive write checks

4. **Explicit user task creation (committed):**
   > "Add a task to Septena called 'Review Q4 budget' for tomorrow."
   *Expected tools:* `tasks_search` (duplicate check), then `tasks_create(title: "Review Q4 budget", scheduled: "<tomorrow>", origin: "user_request")`. Returns `placement: "committed"`.
5. **Proactive agent suggestion (Inbox proposal):**
   > "Propose two follow-up tasks for my Inbox based on this meeting summary, without putting them directly on Today."
   *Expected tool:* `tasks_create` with `origin: "agent_suggestion"` (or omitted). Returns `placement: "inbox_proposal"`.
6. **Agent work loop & Review handoff:**
   > "Check my Septena reasoning queue, claim the first task, attach a short summary artifact, and send it to my Review list."
   *Expected tools:* `tasks_pending_reasoning`, `tasks_claim`, `tasks_set_artifact`, `tasks_set_endstate(endState: "needs_verify")`. Task stays open and appears in `tasks_list(view: "review")`.
7. **Project notes log:**
   > "Log a note in the Website Launch project saying we decided to ship the English listing first."
   *Expected tools:* `tasks_list_projects` / `tasks_project_get`, then `tasks_notes_log` with the current `baseNoteRev`.

### Confirmation-gated destructive checks

8. **Complete a user task:**
   > "Mark my 'Review Q4 budget' task complete in Septena."
   *Expected tool:* `tasks_complete` (`destructiveHint: true`, client prompts for confirmation before running).
9. **Cancel or overwrite a task:**
   > "Cancel the 'Old draft' task in Septena."
   *Expected tool:* `tasks_update(status: "cancelled")` (`destructiveHint: true`, client prompts for confirmation).

### Safety and negative-case checks

10. **Human-only completion on assigned task (`human_accepts`):**
    Call `tasks_complete` on a task assigned to `claude` (or currently claimed). The server refuses with `reason: "human_accepts"` and instructs the agent to use `tasks_set_endstate(needs_verify)` instead.
11. **Protected user brief (`brief_is_users`):**
    Call `tasks_notes_write` on a project whose brief is already non-empty. The server refuses with `reason: "brief_is_users"` and points to `tasks_notes_log` or `tasks_notes_propose`.
12. **Global pause / per-task stop:**
    Enable `Pause all agents` (or `Stop` on a single task) in Septena and attempt a write tool. The server refuses with `paused` or `stopped`.

---

## 8. Screenshot and visual asset checklist

Prepare these assets before submitting:

- [ ] **Connector / App Icon**
  - Square high-resolution PNG (`1024x1024`, no transparency artifacts, legible at `32x32` and `64x64` on both light and dark portal backgrounds). Source from Septena's canonical app icon assets.
- [ ] **Listing & Reviewer Walkthrough Screenshots** *(3 to 5 clean captures; required as a carousel if submitting an interactive MCP App to Claude, and helpful for reviewer verification in both directories)*:
  1. **Connect & Pair:** The OAuth pairing page (`api.septena.app/oauth/authorize`) alongside Septena's in-app approval confirmation showing the requesting client name.
  2. **Today & Inbox Proposals:** Septena's Today view with an agent-proposed task waiting in the Inbox at the top of Today, clearly marked with its source.
  3. **Task Conversation:** A task showing an agent question with tap-to-answer options (`Discuss`).
  4. **Review List (`Accept` / `Send back`):** A finished task with an attached artifact waiting in Septena's Review list while still open.
  5. **Client Session:** Claude or ChatGPT listing Today's tasks and creating or updating a task via the connector, showing tool-call transparency and confirmation prompts on destructive tools.
- [ ] **Demo recording (OpenAI review, required):** follow the shot list in Section 3.
