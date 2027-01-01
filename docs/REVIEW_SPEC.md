---
verified: 2027-01-01
owns:
  - registry/actions.json
  - registry/destinations.json
  - registry/surfaces.json
---

# Review — spec (v2)

**Status:** v1 accepted 2026-11-25 ([ADR 0044](adr/0044-review-is-one-place.md)),
amended 2026-11-26 ([ADR 0046](adr/0046-agent-work-is-a-review-group.md),
[ADR 0053](adr/0053-waiting-on-people-is-a-review-group.md): Waiting) and
2026-11-28 ([ADR 0066](adr/0066-tracked-work-is-a-review-group.md): Tracked).
v2 direction accepted 2026-12-13 (two-zone IA, FIFO/activity sorting, inline
row actions, queue auto-advance, keyboard triage). Details marked *(default)*
stand until mz overrules them. The [decision inbox spec](DECISION_INBOX_SPEC.md) owns attention and resolution.

Review is Septena's marquee loop: the one place for everything that waits on
you, plus a quieter shelf below it for work in flight or elsewhere. Nothing
else in the app is called Review. There is no separate Agent list (ADR 0046).

## 1. Three turns, one list (sorting, not prioritising)

Review organizes its 8 groups around **whose turn it is** (ADR 0094, 2026-12-15),
so active decisions never blend into passive status monitoring:

1. **Your turn** — items waiting on your call (`Questions`, `Finished work`,
   `Failed starts`) or your weekly keep-or-let-go decision (`Faded`). A level
   offer (§2.3) sits here too. `Questions`, `Finished work`, and `Failed starts`
   count in the Review badge (`waitsOnUser`).
2. **Agent's turn** — work currently held by an agent (`Working`, `Queued`,
   `Stopped`). Visually quieter, never counted in the badge.
3. **Others / Elsewhere** — work held by another person (`Waiting`) or
   continuing in an external tool (`Tracked`). Visually quieter, never counted
   in the badge.

*(v2 clients currently render Zone 1 `Needs you` and Zone 2 `In flight &
elsewhere`; #1752 aligns the visual section headers to the three turns above.)*

### Zone 1: Needs you

| Group | In when | Out when | Sort order | If ignored |
|---|---|---|---|---|
| **Questions** | The last turn is a provider turn with options, on an open task that is not stopped. | The user answers (the row leaves at once, even while the answer waits out its undo window), stops the agent, or closes the task. | Newest question turn first. | Stays. Does not fade. |
| **Finished work** | `endState = needs_verify` on an open task. | The user accepts, sends back, or closes the task. | Newest `endStateAt` first. | Stays. Does not fade. |
| **Failed starts** | The newest run in `agent_run_log` (`#1914`) is `failed` on an open, non-stopped, non-terminal task that is not claimed. | The user taps **Try again**, an agent claims the task later (`started`), or the user stops or closes the task. | Newest failed run first. | Stays. Does not fade. Does not also appear in Queued. |

### Zone 2: In flight & elsewhere

| Group | In when | Out when | Sort order | If ignored |
|---|---|---|---|---|
| **Waiting** | The open task waits on a person (§5): `waitingOn` is set, or the user assigned a shared task to another member. | The user taps Got It Back, completes or cancels it, or the member completes it. | Oldest `waitingSince` / `assignedAt` first. | Stays. Does not fade. Its When date brings it to Today to chase. |
| **Working** | An agent holds a live claim on the open task. | The claim ends, the agent asks or hands over, or the user takes the task back. | Newest provider turn first. | Stays. Does not fade. |
| **Queued** | Agent work (§3) with no live claim, not stopped and not terminal. | An agent claims it, or the user takes the task back or closes it. | Newest provider turn first. | Stays. |
| **Stopped** | The user stopped the agent on this task. | The user resumes the agent, takes the task back, or closes it. | Newest provider turn first. | Stays. |
| **Tracked** | `endState = decomposed` on an open task: the work goes on elsewhere (an issue, another tracker, smaller tasks). | The agent hands it over with `needs_verify` (moves to Finished work), the user taps Bring Back (`endState = open`), or the user closes it. | Newest `endStateAt` first *(default)*. | Stays. Does not fade. |
| **Faded** | The fade pass set `fadedAt` (`TASK_FADE_SPEC.md` §4), or a proposal expired (ADR 0039). | The user keeps, opens or edits it, or lets it go. A hand-off, a question, or a user's deadline also ends the fade. | Oldest `fadedAt` first *(default)*. | Stays. A timer never drops a task. |
| **Projects** | The project faded (`TASK_FADE_SPEC.md` §4.2, #585). | Keep, Done, or Let go. | Oldest fade first *(default)*. | Stays, dimmed in the sidebar. |

### Precedence & membership rules

- **First group that fits wins.** A task shows in one group only, evaluated in
  exact table order: `Questions` → `Finished work` → `Failed starts` →
  `Waiting` → `Working` → `Queued` → `Stopped` → `Tracked` → `Faded`.
  - *Exception:* `Tracked` (`endState = decomposed`) beats `Waiting` so a
    tracked task that also names a person stays in `Tracked`.
  - *Core alignment (RV0):* `Questions` strictly precedes `Finished work` in
    `core/crates/septena-core/src/convo.rs` (`review_group`), matching the
    table above. Full `reviewGroup` composition (including `waiting` and
    `faded`) moves into the shared Rust core so clients do not duplicate the
    merge order.
  - Ties in any group's sort order preserve stable list order (`position`).
  - Headings, deleted tasks, and closed tasks show in no group.
- **Tracked leaves the working lists** (ADR 0066). A tracked task is not on
  Today, in Upcoming, in Anytime, or in its area or project list. A deadline
  due today or past still puts it on Today; a When date or a Today pin does
  not. Search and Quick Find still find it. The rule is the core's
  (`taskViewMembership.isTracked`, vectors `task-views.json`).
- **Not in Review:** the Inbox band (new captures and proposals are decided on
  Today), overdue tasks, and the Today rollover (`TASK_FADE_SPEC.md` §6).
- **Done agent work has no group:** completed tasks live in the Logbook.

## 2. The list & experience

- **Sidebar:** right below Today by default, even when empty. Go ▸ Review and
  Quick Find always open it.
- **Badge:** `Questions` + `Finished work` + `Failed starts` only. Zone 2 (`Waiting`, `Working`,
  `Queued`, `Stopped`, `Tracked`, `Faded`, `Projects`) never counts.
- **Clear state for "Needs you" (RV1):** when `Questions` and `Finished work`
  are both empty while Zone 2 still has items, the top of Review renders a
  quiet one-line clear state ("Nothing waiting on you") before a subtle
  divider into Zone 2. That way clearing the badge always gives closure, even
  when agents or people still have work in flight.
- **Zone 2 visual hierarchy (RV1):** Zone 2 sits beneath a subtle section
  divider with quieter header styling than Zone 1, so the eye lands on
  `Questions` and `Finished work` first.
- **Collapsed groups:** `Tracked` and `Faded` start collapsed behind their
  toggle rows. `Faded`'s notice opens the keep-or-let-go sheet on any day; the
  weekly prompt on Today opens the same sheet.
- **No filters, no Magic +, no Search chrome:** Review draws no Starred
  toggle, no tag chips, no assignee chips (`showsFilterBar: false`), no Magic
  `+` orb, and no top-bar Search button. The groups are the filter, and
  Review stays a focused decision surface.
- **Opening a row:** tapping, clicking, double-clicking, or pressing Return on
  any group except `Faded` opens the task page (at `review` depth for
  `Questions` and `Finished work`, ADR 0029 / ADR 0071). It never expands the
  row inline. `Faded` rows expand inline like any other list.
- **Hand-back arrival:** when a row enters `Finished work` while Review is on
  screen, it slides in from the leading edge (`tokens.json`
  `motion.remoteMoment`) and phones play one `handedBack` beat. Under Reduce
  Motion it appears at rest (`docs/HAPTICS_SPEC.md` §3.1).
- **Today once on every row:** on any list, a task whose deadline is today
  shows the red "Today" deadline only; the Today sun hides (ADR 0068).

### 2.1 The Review row (#854, v2)

Every group except `Faded` draws one decision-first row, on every platform.
`Faded` keeps the standard task row because its rows expand inline and complete
like any list. Every row has the same padding and groups share the same card
spacing. Copy comes from `registry/surfaces.json` `reviewRow`.

- **No checkbox in Review.** Review is a decision surface, not a checklist:
  removing the leading checkbox gives full width to the question or hand-off
  note and prevents accidental completion on a Question or Tracked task.
  Plain Complete stays in the row menu and task page.
- **Decision-first hierarchy:** on `Questions`, the **question** is the
  headline (primary ink, up to 3 lines) and the task title (often a URL or raw
  capture) moves down to secondary context above the meta line. On `Finished
  work`, the **hand-off note** (`endStateNote`) leads as the headline when
  present, with the task title below. On Zone 2 (`Waiting`, `Working`,
  `Queued`, `Stopped`, `Tracked`), the task title remains the headline.

| Part | What it shows |
|---|---|
| **Headline** | **Questions:** the open question (up to 3 lines, primary ink). **Finished work:** `endStateNote` when present (up to 3 lines, primary ink), else the task title. **Zone 2:** the task title (up to 2 lines, primary ink). |
| **Secondary line** | **Questions & Finished work (with note):** the task title (1 line, secondary ink, middle-truncated if a URL). **Waiting:** `"Waiting on {name}"` (`waiting.label`). **Working, Queued, Stopped:** newest provider turn's text (`note` else `question`, up to 2 lines). **Tracked:** `endStateNote` (up to 2 lines). Hidden when empty. |
| **Meta line** | List as `"Area › Project"` (area or project alone, else Inbox), then `" · "` and the age (`reviewRow.age.<group>`). One line. |
| **Link (Tracked only)** | The issue link from the task's references, under the meta line; opens in the browser. |
| **Image preview (Finished work only)** | When the task has an image attachment, the newest raster image renders between the note and Accept (and at the Accept control on the task page), fitting the row width up to `tokens.json` `reviewPreview.maxHeight` without cropping. Tapping opens the full image. Additional image attachments show a `+N` badge that opens the task page. Loads lazily when visible, decodes to display size off the main thread, reuses cached files, and keeps row height stable while loading. SVG and HTML files are never drawn as previews; when an image is on another device or fails to load, its file name shows instead. Never disables Accept. Accessibility label comes from `surfaces.json` `reviewRow.imagePreview.accessibilityLabel`. Watch renders no image preview. |
| **Inline actions** | Full-width aligned under the meta line. Touch targets stay 44pt on touch screens. See per-group table below. |

#### Inline actions by group

| Group | Inline row controls | Behavior |
|---|---|---|
| **Questions** | *(RV2)* **Single, single-select question (2–4 options):** every option renders directly on the row as a tappable button (Recommended option prominent; optional 1-line description underneath), plus a subtle `Other…` button that opens the Answer page. **Multi-question or multi-select:** a prominent `Answer` button that opens the Answer page. | Tapping an option answers immediately using the same 5-second held-answer undo rule as `AGENT_QUESTIONS_SPEC.md` §4. |
| **Finished work** | **Accept** (prominent) + **Send Back…** (plain). | Accept completes the task (§4). Send Back… opens the task page with the Send back field open and focused (the row never hosts a text field). |
| **Failed starts** | **Try again** (prominent). | Calls `POST /v1/tasks/:id/runs/:runId/retry` to re-enqueue the wake event (idempotent; refused while agents are paused or the task is stopped). Shows the failure reason as secondary context. |
| **Waiting** | *(RV2)* **Got It Back** (plain). | Clears `waitingOn` / `waitingSince` (or takes ownership back on a shared task); Undo restores the wait. |
| **Stopped** | *(RV2)* **Resume** (plain). | Clears `stoppedAt` so the agent can pick the task up again; Undo restores `stoppedAt`. |
| **Working, Queued, Tracked** | None (Tracked shows its issue link; Bring Back, Complete, Delete live in `task.tracked` row menu). | Tap opens the task page. |

- **Age:**
  - `Questions`: `"asked {ago}"` from the open question turn (`ts`).
  - `Finished work`: `"handed over {ago}"` from `endStateAt`.
  - `Failed starts`: `"failed {ago}"` from the failed run's `endedAt` (or `startedAt`).
  - `Waiting`: `"started waiting {ago}"` from `waitingSince` / `assignedAt`,
    counted in whole days (`"today"`, `"yesterday"`, `"5 days ago"`).
  - `Working`, `Queued`, `Stopped`: `"updated {ago}"` from the newest
    **provider** turn's `ts` (never a user turn).
  - `Tracked`: `"tracked {ago}"` from `endStateAt`.
  - `{ago}` is the platform's full relative format (`"4 hours ago"`, never
    `"4 hr."`). No stamp, no age.
- **No trailing chips:** a Review row has no date, Today, conversation, tag,
  or provenance glyph.
- **Group headers:** group title + subtitle (`destinations.json`
  `review.groups[].detail`) in secondary ink, no icon. `Faded` has no header;
  its toggle row carries the subtitle. `Tracked` shows its header and subtitle
  above its toggle.

### 2.2 Review flow: Queue auto-advance & keyboard triage (RV3)

Clearing `Needs you` should feel like a focused triage queue, not a loop of
drill-down and back-navigation:

- **Queue / auto-advance (all platforms):**
  - Opening any item from `Needs you` (`Questions` or `Finished work`) enters
    review queue flow for the remaining `Needs you` items in newest-first order.
  - On **iPhone & Android** (pushed task page): the navigation bar shows a
    quiet position indicator (e.g., `1 of 4`) *(default)*. When the user taps
    **Accept**, submits **Send back**, or answers a **Question**, the page
    advances directly to the next item in `Needs you` (keeping the Undo toast
    overlay active so the previous decision can still be undone). When the
    last item is decided, the view pops back to Review showing the "Nothing
    waiting on you" clear state.
  - On **Mac, iPad & Web** (list + inspector): acting on the selected row
    automatically advances selection to the next item in `Needs you` (keeping
    the inspector open on it), or lands on the clear state when empty.
- **Keyboard-first triage (Mac & Web):**
  - **Web** (unmodified single keys when focus is not in a text input/editor):
    - `J` / `K` (and `↓` / `↑`): step through Review rows.
    - `Return`: open / focus the task page.
    - `A`: **Accept** on a `Finished work` row.
    - `S`: **Send Back…** on a `Finished work` row (opens and focuses the note
      field).
    - `1`–`4`: pick an option on a focused `Question`.
    - `G`: **Got It Back** on a `Waiting` row.
    - `R`: **Resume** on a `Stopped` row.
  - **Mac** (modifier-only shortcuts per `AGENTS.md`, never stealing bare
    letters from text fields; registered in `registry/actions.json`, `#if
    os(macOS)` where UIKit conflicts on iPad):
    - `↓` / `↑`: step through Review rows; `Return`: open inspector.
    - `⌘⇧A` *(default)*: **Accept** on a `Finished work` row.
    - `⌘⇧B` *(default)*: **Send Back…** on a `Finished work` row (opens
      inspector with Send back field focused).
    - `⌘⇧G` *(default)*: **Got It Back** on a `Waiting` row.
    - `⌘⇧R` *(default)*: **Resume** on a `Stopped` row.

### 2.3 Level offers (ADR 0098)

Septena can offer to move an agent one level up or down from its record
(`AGENT_PERMISSIONS_SPEC.md` §10). The offer is a group of its own in Your
turn, **Agent access**, after `Finished work` and before `Faded`. Copy is
`registry/agent-access.json` `offer`.

- **The row is the Review row** (§2.1) with no task behind it. Headline: the
  record in one line. Secondary line: the level it would move to and what that
  level does, up to 4 lines, so the person reads all of it before a tap. Meta
  line: the level now.
- **Allow** (prominent) and **Not now** (plain). Both work for up and for
  down: Allow on a "move it down" row lowers the level. The row leaves when the
  server answered. When the offer ended meanwhile, one line says so.
- **The row opens nothing**, has no menu and cannot be selected. It is not in
  the triage queue (§2.2).
- **Not in the badge** *(default)*: it can wait. It does count as something in
  Your turn, so the clear state and the empty state do not show with it, and
  Review stays in the sidebar.
- **It arrives and leaves with the list's row motion.**

## 3. Rules the store enforces

An agent is any `mcp:` actor. The rules live in `TaskStore.agentRefusal`; each
refusal carries its rule as text (`AGENT_WRITE_RULES`).

| Rule | Refused as |
|---|---|
| Agent work is ended by the user only: an agent may not mark it done, cancel it, or delete it. | `human_accepts` |
| An agent never takes a task out of Review. | `in_review` |
| An agent sets only `needs_verify`, or `decomposed` (work goes on as an issue or smaller tasks) and back. | `human_ends` |
| A hand-off has a note. | `note_required` |
| A closed task cannot be handed over. | `closed` |
| An agent does not give up a task that is assigned to it. | `human_only:assignee` |
| Only the user can set `verificationMode` to `auto` (or clear an explicit `human` override). | `human_only:verificationMode` |
| Auto-verification (`tasks_verify_receipt`) requires effective `verificationMode = auto` (task overrides project, default `human`). | `verification_requires_human` |
| Auto-verification enforces Generator != Verifier (`verifier != producer`, case-insensitive / trimmed). | `self_verification` |
| Auto-verification requires non-empty `evidence`. | `evidence_required` |

### 3.1 Independent auto-verification (`verify:auto`, `#1842`)

Tasks and projects carry an optional `verificationMode`: `auto` (Tier 0/1,
machine-verifiable) or `human` (Tier 2 default for outward, pricing, money,
privacy or taste work). Effective mode is `task.verificationMode ??
project.verificationMode ?? "human"`.

- **Human Review unchanged for `verify:human`:** tasks whose effective mode is
  `human` keep `human_accepts` unchanged and hand over via `needs_verify`.
- **Independent receipt path for `verify:auto`:** an independent verifier
  closes an open `verify:auto` task through `tasks_verify_receipt` (MCP) or
  `POST /v1/tasks/:id/verify` (REST) with `{ producer, verifier, check,
  evidence, rollback }`. The store enforces `verifier !== producer`
  (`self_verification`), non-empty `evidence` (`evidence_required`), and
  effective `verificationMode === "auto"` (`verification_requires_human`).
- **Out of Review, into Decision History:** a valid receipt closes the task
  with `status = "done"` and `endState = "agent_verified_done"`, stamps the
  server-owned `verificationReceipt` (with `verifiedAt`), appends a structured
  receipt turn to the task thread, and records an `auto_verified` entry in
  Decision History (`GET /v1/changes/decisions`) — never in human Review.
- **7-day reopen window:** Apple, Android, Desktop, and Web Decision History
  display auto-verified tasks separately with their receipt fields and a
  **Reopen** action (`POST /v1/tasks/:id/reopen`) for `autoVerifyReopenDays`
  (7 days). Reopening resets the task and conversation back to `open`; after
  7 days, reopen is refused with `reopen_window_expired`.

**Agent work** is a task assigned to `claude`, in Review, or claimed by an
agent. It stays agent work after the claim ends (`convos.agentWorkAt`, a
store-only column that does not sync). It ends when the user changes the
assignee or marks the task done.

The store also keeps these true:

- **A hand-off or a question ends the fade.**
- **A revised hand-off is a new hand-off.** When an agent changes the note,
  artifact, or handoff action in Review, `endStateAt` moves. An Accept that
  names the earlier `reviewAt` is refused as stale.
- **Finishing is leaving.** When the user marks a task in Review done by any
  button, its `endState` becomes `agent_assisted_done`. Reopening it does not
  put it back. A cancelled task keeps its hand-off, so undo is lossless.

## 4. Accept and Send back

Every client writes the same thing:

- **Accept** completes the task, sets `agent_assisted_done`, acknowledges a
  task an agent added, and stamps `touchedAt`. Undo puts it back in Review
  with its note.
- **Send back** appends a user turn with the note, sets `endState = open`,
  clears `endStateNote` and `stoppedAt`, and assigns `claude`. Undo restores
  the conversation. The note is required.

A plain completion of a task in `Finished work` is an Accept.

## 5. Waiting

Work handed to a person (ADR 0053). Built on every platform, including Shared
projects (#672).

### Fields

| Field | Type | Set by |
|---|---|---|
| `waitingOn` | text, 1 to 80 characters, or null | The user (Waiting On…), or an agent |
| `waitingSince` | `YYYY-MM-DD` or null | The store, on the day `waitingOn` goes from null to a value. Cleared with it. |

Both sync. There is no follow-up field: **the task's When date is the day to
chase.** The Waiting On… sheet edits the When date: it opens on the task's
When date, or a week out when it has none, and No date clears it. On a shared
task the two fields are personal, like When *(default)*.

### Where a waiting task shows

- In Review ▸ Waiting, oldest `waitingSince` first.
- Everywhere else as any task does: on Today when its When date comes, in
  Upcoming before that, in Anytime when it has no date, and in its project or
  area. The row carries a `"Waiting on Anna · 5 days"` label (`"Waiting on
  Anna"` on the first day).
- The weekly review shows the Waiting group *(default)*.

### Actions

From `registry/actions.json`. `Waiting On…` is on the task page, in the Task
menu, and in Quick Find; the row menu omits it to stay short. `Got It Back` is
in the row menu and (in RV2) inline on the Review ▸ Waiting row:

| Action | Writes |
|---|---|
| `Waiting On…` | `waitingOn`, and optionally When |
| `Got It Back` | clears `waitingOn` (and `waitingSince`); the task stays open in its list |
| `Complete` | completes the task; the wait ends with it |

To chase later, the user changes When, as for any task.

### Store rules

- A waiting task never fades. Setting a wait ends a fade.
- Only the user ends a wait. On a waiting task, an agent's write that clears
  `waitingOn`, completes, cancels, or deletes the task is refused as
  `in_review` (ADR 0044).
- An agent may set a wait and change its When date (e.g., when the user asked
  it to chase someone or it made the task from a sent message).
- An agent that sees a reply (reading the reference the task points at,
  ADR 0038) asks with a provider turn: `"Anna replied. Got it back?"` with
  options `Got It Back` and `Still Waiting`. The task then moves to
  `Questions` (§1), the first group that fits.

### Shared projects

`ProjectStore` stamps `assignedBy` (acting member id) and `assignedAt`
(`YYYY-MM-DD`, day of assignment) whenever `assignedTo` changes to a member,
and clears both when `assignedTo` is cleared (server-owned). Clients set them
optimistically in local storage until the echo lands.

A shared task waits on a member only when **this user** assigned it to that
member (`assignedBy == share.me && assignedTo != nil && assignedTo !=
share.me`): the client shows the member's name, and `assignedAt` is the start
day (sorted alongside `waitingSince`). Tapping **Got It Back** on a shared
waiting task takes ownership back (`assignedTo = share.me`). When the member
completes it, it closes for everyone with no Accept step.

## 6. Wire (MCP & REST)

- `tasks_set_waiting {id, waiting_on, scheduled?}` (`waiting_on: null` from an
  agent is refused as `in_review`).
- `tasks_list` supports:
  - `view = "review"` — returns **Finished work** (`needs_verify`) only.
  - `view = "questions"` — returns **Questions** (open provider question turns, not stopped), newest first.
  - `view = "tracked"` — returns **Tracked** (`endState = decomposed`), newest first.
  - `view = "waiting"` — returns `Waiting` (manual + shared), oldest first.
  - `view = "faded"` — returns `Faded`.

## 7. Implementation boundaries

The shared core gives open questions precedence over finished work. Clients
compose the remaining status groups. Apple and web render separate sections
for decisions and activity. The Watch shows decisions only. The Watch uses
`GET /v1/tasks?view=review&decisions=1`. The unqualified Review query remains
the handoff list for existing integrations. REST and MCP both expose questions.
Tracked is a separate MCP view.

The store routes questions and handoffs to Apple push by default. See
[the decision inbox](DECISION_INBOX_SPEC.md) for notification modes, the
difference between reading and deciding, and the remaining work. The queue
and keyboard rules above describe the target for each client. The
[feature map](../FEATURES.md) records platform coverage.
