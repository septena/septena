# 0085. WebMCP tools on the web app

- Status: accepted (mz, 2026-12-08)
- Date: 2026-12-06
- Deciders: agent (defaults below); mz may overrule
- Extends: [ADR 0050](0050-septena-publishes-its-agent-contract.md),
  [ADR 0082](0082-connectors-are-allowed.md)
- Rests on: [ADR 0046](0046-agent-work-is-a-review-group.md),
  [ADR 0039](0039-unanswered-proposals-expire.md),
  [ADR 0036](0036-plan-ladder-one-agent-then-three.md)

## Context

`api.septena.app` serves the task tools to any MCP client through a remote
connector. A browser agent that works inside the open tab can add two things
the connector cannot: the page context (the task that is open, the current
view, the selection) and no setup (it uses the session the user already signed
in with). WebMCP is the browser API for this. A page registers JavaScript
tools and the agent in the browser calls them.

### Facts checked

Read on 2026-12-06.

- **Spec.** W3C Web Machine Learning Community Group, WebMCP, "Draft Community
  Group Report", 4 December 2026
  (`https://webmachinelearning.github.io/webmcp/`). It is not a W3C Standard
  and is not on the Standards Track.
- **Entry point.** `document.modelContext` (`[SecureContext, SameObject]`).
  `navigator.modelContext` is not in the spec. Chrome deprecated it in 150
  and removed it in 152.
- **Imperative API.** `registerTool(tool, { signal, exposedTo })` returns a
  Promise in Chrome 151 and later. A tool has `name`, `description`,
  `execute(input, { signal })`, and optional `title`, `inputSchema`,
  `outputSchema`, `annotations`. `provideContext()`, `clearContext()` and
  `unregisterTool()` are gone (Chrome 147 and 148): a tool is removed by
  aborting the `signal` it was registered with. Also in the spec:
  `getTools()`, `executeTool()`, `waitForToolsUntil()` and the events
  `toolchange`, `toolactivated`, `toolcancel`.
- **Annotations.** `readOnlyHint`, `untrustedContentHint`, `consequentialHint`
  and `debugging`, all default `false`. The spec says an agent can use
  `consequentialHint` to require user confirmation before a high-stakes tool,
  and `untrustedContentHint` to mark output that carries user-written text.
  A site can leave a hint out or set it wrong, so the agent's own safety model
  is the real guard.
- **Confirmation.** The current spec has no `requestUserInteraction` or other
  call that lets a tool ask the browser to confirm. Confirmation is the
  agent's job, driven by `consequentialHint`. A page can still show its own
  dialog inside `execute` and wait for the user to answer. (An older Chrome
  guide page still mentions a tool-side confirmation request; the spec does
  not define one.)
- **Declarative API.** Chrome documents form-based tools (annotated HTML
  forms). The spec text has no `toolname` or `tooldescription` form attribute
  that we could find, so the declarative API is not part of the standard
  draft yet. Chrome removed a `toolparamtitle` attribute in 148.
- **Security.** Tools run with the page's credentials. By default only
  same-origin documents see a tool. `Permissions-Policy: tools=()` turns the
  API off. The spec lists prompt injection through tool metadata and output,
  misrepresented intent, and over-parameterization as open risks.
- **Browsers.** Chrome only. Chrome's guide (updated 2026-10-07) lists an
  origin trial from Chrome 149 and a local flag
  (`chrome://flags/#enable-webmcp-testing`). Chrome's API change log
  (published 2026-11-26) still lists WebMCP under an origin trial, with
  Chrome 160 stable on 2027-01-05. Not confirmed: the end date of the trial
  (the issue text said Chrome 162; no primary source says so). No public plan
  from Firefox or Safari was found.
- **Churn.** The API changed in 11 of the last 14 Chrome releases (150 to
  160). Expect more.

## Decision

1. **Scope: web.septena.app only.** Not septena.app (the Markdown twins of
   ADR 0050 cover reading there). Not the native apps (no such API).
2. **Imperative tools only.** No declarative form tools: the web app does
   not use plain forms, and the draft spec does not define them.
3. **One source of truth.** Browser tool definitions are generated from the
   connector's tool schemas (`backend/src/tools/taskTools.ts`,
   `backend/src/tools/writeTasks.ts`) and `registry/capabilities.json`.
   There is no hand-written second list. A check fails when the generated
   file is stale or names a tool the backend does not register.
4. **Same rules as the connector.** A WebMCP call is a normal `/v1` call with
   the user's session. No new server path. Agent work lands in Review
   (ADR 0046). `human_accepts` stays enforced on the server. Proposals
   expire (ADR 0039). Tool output that carries user text sets
   `untrustedContentHint`.
5. **Thin wrapper.** One file in `web/src/lib/` detects `document.modelContext`,
   registers the tools with one `AbortController`, and does nothing when the
   API is missing. It does not fall back to `navigator.modelContext` (removed
   in Chrome 152; no shipping browser needs it). When the API moves, only that
   file changes.
6. **No copy while it is a trial.** No site, store or help copy names WebMCP
   until it ships outside an origin trial. Agent docs
   (`docs/AGENT_SURFACE_SPEC.md`, `/spec.md`) may describe it.
7. **No new behavior for the user.** This is a browser-agent entry point, like
   App Intents on Apple. It adds a way in, not a feature that other
   platforms lack.

## Open questions (defaults chosen)

| Question | Default |
|---|---|
| Which tools in v1? | Page-context reads (`current_view`, `open_task`, `selected_tasks`, all `readOnlyHint`) plus the connector's write tools that the web app already offers in its UI, except complete and delete |
| Confirm on complete or delete? | Not registered in v1. The issue default holds: the spec has no tool-side confirmation request, so the complete and delete tools stay out of the browser surface. A later ADR can add them with a page dialog and `consequentialHint` if mz wants that |
| Who may call? | Any agent in the tab. Auth is the user's session. Server limits apply as for the connector |
| Cross-origin use (`exposedTo`)? | None. Same-origin only (the spec default) |
| Counts toward the plan's agent limit (ADR 0036)? | Yes, the same as a connector agent. Limits only log today |
| Agent name on writes? | Reported as a browser agent; the web app shows added-by-agent marks as for the connector. The tab cannot know which agent calls, so the name is generic |
| Origin trial token? | Needs mz: #1179 registers the origin. Local development uses the Chrome flag |

## Consequences

- Browser agents in Chrome get page-aware tools with no connector setup.
- The tool list follows the connector by generation, so the two cannot drift.
- The API is a moving draft. The wrapper file and the generator are the only
  code that knows its shape. If the trial ends without a stable API, the
  feature turns off by removing one file.
- The page has to guard against prompt injection in task text it returns.
  The annotations help only when the agent honors them.

## Links

ADR 0046, ADR 0050, ADR 0082, `docs/AGENT_SURFACE_SPEC.md` (WebMCP section),
#1177, #1178, #1179, #1180.
