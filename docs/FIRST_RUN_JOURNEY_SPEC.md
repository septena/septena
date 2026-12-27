# First-run and agent-connect journey

- Status: accepted (2026-12-04, mz: "needs to be FLAWLESS"); the welcome
  after sign-in amended 2026-12-06 by ADR 0087 (shape tour, §3.1 to §3.8)
- Owner: agent (mechanism), mz (product)
- Rests on: ADR 0076 (one front door), ADR 0077 (start without an account),
  ADR 0078 (every new account in the beta), ADR 0079 (welcome first),
  ADR 0087 (shape tour on every device),
  ADR 0050 (agent contract), ADR 0038 (agents are the integrations)
- Replaces as the end-to-end view: the journey parts of #810 and #103.
  Detail specs stay where they are: SIGN_IN_SURFACES_SPEC,
  BETA_ONBOARDING_SPEC §7, CONNECTOR_DIRECTORY_SUBMISSION.

## 1. Why this spec

On 2026-12-04 a beta tester who trains teams in task tools set up Septena on
iPhone while mz watched (two Granola sessions, photos and videos). He could not
finish either journey without mz:

- He did not know where to start after sign-up, and the first thing in his new
  list was a list of chores for testers.
- He could not connect his agent from the app. The copy button copied
  nothing, the app did not mention that Septena is in Claude's directory, and
  the authorize step needed a second device and a code. mz guided every step.

Each part had an owner and an issue. Nobody owned the whole path. This spec is
the whole path, the bar it must meet, and the list of every break we saw.

## 2. The bar ("flawless")

A journey passes only when all of these hold, on every platform (iPhone, iPad,
Mac, Android, Windows, web), with the largest default text size:

1. **Unaided.** A new person finishes it with no help and no guessing.
2. **No copy and paste** in the main path. Copying a URL or a command is only
   for "Other agents".
3. **No second device** in the main path.
4. **Words match controls.** Every instruction names a control that is on
   that screen, on that platform.
5. **Every step confirms.** After an action the screen says what happened
   (connected, saved, sent). A copy button that copies nothing, a sheet that
   closes by itself, or silence after Connect fails the bar.
6. **No dead ends.** Every wait has a timeout, every failure says why and
   offers Try again (AGENTS.md, "No launch or load state without an exit").
7. **Nothing for the person to clean up.** No tester chores in their list
   (ADR 0079).
8. **Mail arrives.** Sign-in and beta mail lands in the inbox at Gmail and
   Outlook (#1253).

mz runs the checklist in §6 by hand. A journey ships when every row passes.

## 3. Journey A: a new person, from install to their first task

| # | Screen | What the person sees and does | Done when |
|---|---|---|---|
| A1 | Welcome | "Welcome to Septena", Create account (primary), Sign in, and the quiet Start without an account link (ADR 0077; the Start without an account link is not yet on the desktop app). | One tap moves on. |
| A2 | Create account | Sign in with Apple, Google (#137), or email. Email sends a code. | The code mail is in the inbox (#1253). |
| A3 | Email code | One field with the one-time-code type, so the system offers the code from Mail. Send a new code, Use a different email and Cancel each on their own line at any text size. | Code fills or pastes in one tap (#1254). |
| A4 | Your name | New, skippable. Prefilled from Apple or Google when they give one, with their photo as the avatar when they give one. | The Account page never says "Your name" empty after sign-up (#1256). |
| A4b | The shape of Septena | Four tour cards in the welcome modal (§3.1). Skip moves past the tour. | The person has seen or skipped every card. |
| A5 | You're in the beta | Three points: Things to try, Tell me what you think, What I can see. No project is named. Only while the server says `member`. | Copy matches ADR 0079. |
| A6 | Connect your agent | Journey B, step B1, inside the first run. Skip for now is always there. | Shows Connected when it worked (B5). |
| A7 | Your other devices | A large screen shows a QR code to septena.app/get and the link with Copy. A phone-width screen shows the link with Copy. Skip for now, then Continue after Copy. Every platform renders it (#1238). | |
| A7b | Your first three weeks, by email | Optional checkbox opt-in ("Email me one note a week", four notes in all) revealing the email field (`POST https://septena.app/api/letters/subscribe`). Web prefills the account email when signed in by email. Primary button sends the first note when checked, or opens Today when unchecked. | |
| A8 | Today | The Inbox band shows the starter Inbox task and Today shows two starter tasks; each tour card has one starter task that practises it (§3.6). A one-line cue says where new tasks go. Never an empty white screen on day one (#1260). | |

Sign in (returning person) is A1 ▸ Sign in ▸ the same methods. Its subtitle
says "Use the same method as before". The "I use Septena on another device"
choice names the control the screen shows: Scan where the device has a
camera, a code to type where it does not (#1255).

### 3.1 The welcome after sign-in (ADR 0087)

Sign-in and Create account stay their own screen (A1 to A4): the provider
redirects leave the page. Everything after sign-in is **one modal welcome**.

- One screen at a time: a tour card or a step.
- A dots indicator at the top: one dot per screen of this path, the current
  one filled (● ○ ○). Screen readers hear "Step 2 of 7" instead of the dots.
- **Back** on every screen but the first. **Skip** on every screen: on a tour
  card or the opening greeting it skips the rest of the tour, on a step it skips that step. On the
  last screen Skip ends the welcome.
- The primary button: Next on a tour card, the step's own button on a step.
  A `finish` button that is not the last screen of its path says Continue
  (chrome `next`) and moves on.
- Escape, or Close where the platform has one, ends the welcome at once. It
  stamps the flags and seeds the starter project as the last button does.
- The welcome wears Persimmon whatever accent the person picked (unchanged).

### 3.2 The step graph

Open with the Septena icon and a greeting before showing any task examples.
A returning account sees Welcome back first. New accounts, local mode and
replay open with Welcome to Septena. Show the Inbox next with no Anatomy
link. Desktop shows the greeting before its setup steps. The weekly review
copy describes the decision, independent of the current age threshold
([weekly fading](https://github.com/septena/septena/issues/1770)).


`firstRun.paths` in `registry/surfaces.json` lists each path in order.
A client picks the path, then drops every step whose `requires` fails or
whose `skipWhen` holds. No client keeps its own order.

| Case | When | Path |
|---|---|---|
| `newAccount` | Signed in on this device, the account has no `onboardedAt`. Tasks an agent made before the first app open do not count (#1584) | Welcome to Septena ▸ tour ▸ beta (`requires: betaMember`) ▸ connectAgent (`skipWhen: agentConnected`) ▸ otherDevices ▸ letters ▸ Today |
| `newDevice` | Signed in on this device, the account was set up before (`onboardedAt`) | Welcome back ▸ tour ▸ connectAgent (`skipWhen: agentConnected`) ▸ otherDevices ▸ Today |
| `local` | Start without an account (ADR 0077) on a fresh device | Welcome to Septena ▸ tour ▸ Today |
| `fromLocal` | Local mode creates or signs in to an account | beta (`requires: betaMember`) ▸ connectAgent ▸ otherDevices ▸ Today. No tour: this device saw it. |

- **Beta on or off.** The beta step shows only while `GET /v1/beta` says
  `member: true` within the 8 s bound. When the beta ends the server stops
  saying it, and the path loses the step. No client flag and no release is
  needed. `newDevice` never shows the beta step.
- **Agent connected.** The client reads the account's connections once when
  the welcome opens (2 s bound; no answer means "not connected").
- **Stored session.** A device that opens with a stored session shows no
  welcome, as today. "Show welcome again" in Settings opens the path of the
  account's case from the first tour card.
- The longest path is seven screens (four cards and three steps).

### 3.3 The per-device flag

- `welcomeSeenAt` in `registry/settings.json`: `scope: device`, a stamp,
  `ui: false`, storage key `septena.onboarding.welcomeSeenAt`. The registry
  names it as `firstRun.deviceCompletionSetting`.
- The welcome shows the tour only while the flag is unset. Finishing,
  skipping or closing the welcome stamps it. The synced `onboardedAt` keeps
  its job: it says the account was set up once (starter project, beta step).
- **Migration.** A device that opens with a stored session or local data and
  no flag stamps the flag without showing anything: it had Septena before
  this ADR.
- Sign-out does not clear the flag. A second account on the same device sees
  no tour, only its own steps.

### 3.4 Tour cards: the registry

`firstRun.tour` in `registry/surfaces.json`:

| Key | Meaning |
|---|---|
| `cast` | The cast person the cards draw (`registry/cast/<id>.json`), and `moment`, the moment id. One person for the whole tour, so one look. Today `fractional` (Persimmon, the welcome's own colour). |
| `chrome` | `tourNext`, `tourContinue`, `tourSkip`, `tourProgress` ("Step {n} of {total}"). Back is the existing `firstRun.chrome` `back`. |
| `link` | `title` ("More on septena.app/anatomy") and `url` (`https://septena.app/anatomy`). The greeting and Inbox card have no external link. A later card opens `url#<anatomy>`. |
| `cards` | One to four cards, in order. |

Each card:

| Key | Meaning |
|---|---|
| `id` | Stable id (`tourInbox`, `tourFade`, `tourAgent`, `tourNotes`); ids are unique across `surfaces.json`. |
| `mini` | The mini-UI kind, a closed set: `inboxBand`, `fade`, `agentTurn`, `projectNotes`. |
| `anatomy` | The section id on septena.app/anatomy (`inbox`, `fade`, `agents`, `places`). |
| `featureId` | The capability the card shows. A card shows only where it ships. |
| `sample` | Keys into the cast moment (task ids, `capture`, `agent`, `faded[i]`, a project title). Literal text only where the cast has none (project notes). |
| `title`, `body` | The words. One or two short lines. |
| `label` | The one screen-reader sentence that describes the mini-UI. |

gen-registries resolves the `sample` keys from the cast at generation time
and emits the resolved text, so no client reads `registry/cast/`.

### 3.5 Rendering the mini-UI kinds

Every platform draws the four kinds from the same resolved card, with its
own task-row parts and tokens. Never a screenshot, never an image.

| Kind | What it draws | Motion (≤ 2.5 s, once per show) |
|---|---|---|
| `inboxBand` | Today: the Inbox band at the top with the cast's Inbox tasks (one agent proposal with the dashed box), then two picked Today tasks with the Today mark. | The capture task drops into the band. |
| `fade` | Three rows of one project; the middle row is a cast faded task. | The middle row goes from full ink to `rules.fadeMinOpacity`, then moves under a "Faded" heading. |
| `agentTurn` | The cast agent task with its conversation: the agent's question with two answer chips, then its result and Accept and Send back. | One chip fills, the answer appears, the task moves to Review. |
| `projectNotes` | A project header, its notes block (the brief), and two of its tasks. | The notes block gets the selection wash, then an agent line under it says it read the notes. |

- The mini-UI is not interactive: no focus, no taps. It is one image to
  assistive tech.
- **Reduced motion** (system setting, and `prefers-reduced-motion` on the
  web): no motion. The kind draws its last frame.
- The mini-UI uses the cast person's accent for its row marks (Persimmon
  today, the welcome's own colour) and the device's appearance.

### 3.6 The starter project: now try what you just saw

Every new account gets "Welcome to Septena" once (ADR 0079), and local mode
gets it on a fresh device. It is permanent, not a beta part. The tour shows
the shape; the project is the hands-on part. Its tasks follow the tour, one
task per card in card order, then at most two extras.

**Rules for every task**

- The title is an action the person can finish in under a minute.
- The detail names the exact gesture, then says what the person sees when
  it worked.
- The same nouns as the tour cards: Inbox, Today, fade, Faded, Review, done,
  notes, agent.
- No dead ends. A task that needs something the person may not have (an
  agent, a second device) says what to do without it.
- No platform names, no em dashes, humanizer pass on every string.

**The project notes** say in two short lines what the project is and that
it is theirs to delete.

**The tasks** (`firstRun.starterProject.tasks`, in this order):

| # | key | practises | Where it starts | Title (action) | What the person sees |
|---|---|---|---|---|---|
| 1 | `inbox` | `tourInbox` | The Inbox (no project), so the Inbox band on Today shows from the first screen | Move this task out of the Inbox | The task leaves the band and shows in the project. |
| 2 | `fade` | `tourFade` | The project | Let this task fade | Choose whether to keep it at the weekly review. |
| 3 | `discuss` | `tourAgent` | Today | Open this task and answer its question | The answer shows under the question. |
| 4 | `notes` | `tourNotes` | Today | Write one line in this project's notes | The line sits above the project's tasks. |
| 5 | `agent` | (extra) | The project; only when no agent is connected | Connect your agent | Settings ▸ Agents shows the agent. Without an agent: check it off, Septena works without one. |
| 6 | `devices` | (extra) | The project; only with an account | Open Septena on a second device | The same tasks on the other device. Without one: another browser works. |

The first screen after the welcome: the Inbox band with task 1, then
Today with tasks 3 and 4.

**Registry fields** on a starter task: `key`, `title`, `detail`, `today`,
`discuss`, and two new ones:

- `inbox: true` seeds the task with no project, so it lands in the Inbox.
- `practises: <tour card id>` ties the task to its card (checked, not
  rendered).
- `requires: "signedIn"` drops the task where there is no account (local
  mode); `key: "agent"` is still dropped when an agent is connected.

Every seeder reads `inbox`: web, Apple (`TaskNotices.swift`) and Android
(`StarterProject.kt`). Web, Apple and Android read `requires`. The desktop
app seeds the same set (`DesktopStarterProject` in `DesktopFirstRun.kt`),
before it stamps `onboardedAt`. Local mode's sign-in
drop (#943) treats the Inbox task as part of the starter set.

**The words** (registry, after the humanizer pass):

- Notes: "One task for each part the welcome showed you. It's your project:
  check tasks off as you go, or delete it when you're done."
- Move this task out of the Inbox: "This task is in the Inbox at the top of
  Today. Open it and choose Welcome to Septena as its project. It leaves the
  Inbox and shows up in the project."
- Let this task fade: "Leave this task untouched for a week and it will move to Faded in Review. At your weekly review, decide whether to keep it or let it go."
- Open this task and answer its question: "Tap this task to open it. With a
  mouse, click it to select it, then double-click or press Return to open
  it. Septena asks you one question inside. Pick an answer, and it shows
  under the question."
- Write one line in this project's notes: "Go to Welcome to Septena and
  click or tap its notes at the top. Write what you want from Septena. The line stays
  above the tasks, and your agent reads it before it works on a task here."
- Connect your agent: "Open Settings ▸ Agents and connect the agent you
  already use. When it worked, its name shows there. No agent yet? Check
  this off. Septena works without one."
- Open Septena on a second device: "Open septena.app/get on your phone or
  computer and sign in with this account. These tasks show up there too. No
  second device? Open it in another browser."

### 3.7 Accessibility and keys

- **Focus.** When a screen opens, focus goes to its primary button. The
  title is the dialog's label; a polite live region reads "Step n of N" and
  the title. Tab order: Skip, the link, Back, the primary button.
- **Screen readers.** The mini-UI is one element with the card's `label`
  (VoiceOver `accessibilityLabel` with children ignored, TalkBack
  `contentDescription` with `clearAndSetSemantics`, web `role="img"` with
  `aria-label`). The dots are hidden from them; the live region says the
  step.
- **Keys** (web and desktop apps): Right arrow or Return is the primary
  button, Left arrow is Back, Escape ends the welcome. Arrows do nothing
  while focus is in a text field.
- **Text size.** Every screen fits the largest default text size with the
  buttons in reach; the mini-UI scales with the text and may scroll.
- **Contrast.** The mini-UI keeps the row's own contrast; the faded row ends
  at `fadeMinOpacity`, as in the app.

### 3.8 Tests

- `node scripts/gen-registries.mjs --check` (`scripts/registries/first-run.mjs`):
  - at most four cards; ids unique; `mini` in the closed set; `featureId`
    known; title, body and label present; the body is at most two sentences;
  - every `sample` key resolves in the cast moment;
  - `anatomy` is one of the anatomy section ids;
  - every card has exactly one starter task that practises it, in card
    order, and every `practises` names a card; at most two extras;
  - the `inbox` task has `inbox: true`;
  - every path names known steps, ends before `finish`, and keeps the order
    beta, connectAgent, otherDevices;
  - `deviceCompletionSetting` is a device-scoped stamp in `settings.json`;
  - the fade copy says "a week" only while `rules.fadeWindowDays` is 7.
- Web typecheck, lint and build. mz tests the welcome by hand (§6).

## 4. Journey B: connect an agent

### 4.1 The main path (Claude)

| # | Where | What happens | Done when |
|---|---|---|---|
| B1 | App: first run A6, or Settings ▸ Agents (top) | One button: "Connect Claude". It opens Septena's page in Claude's connector directory (`claudeListed: true`, mz confirmed 2026-12-04). Above it, two lines: what the agent can see and do, and that the agent proposes and the person accepts. | One tap, no URL. |
| B2 | Claude | The directory page, Connect. | |
| B3 | Authorize page (`api.septena.app/oauth/authorize`) | **Sign in right here** (mz, 2026-12-04): Sign in with Apple, Google, or an email code, on this page. Then one Allow button that names the agent and what it may do. "Signed in on your phone? Use a code instead" stays as the second option (the pairing code and scan). | No second device needed. |
| B4 | Claude | Back in Claude, connected. | |
| B5 | App | The connect step and Settings ▸ Agents show "Claude is connected" within seconds (poll or push on the new connector grant), with one suggested first prompt to try in Claude. | The person sees the connection without reloading. |

The connect step reads `GET /v1/access` every 3 seconds while it is open, on
every app. The first answer is the baseline; a failed read never sets it. The
first agent after it swaps the rows for the connected card (`connected` in
`firstRun.steps`): the name, the first prompt with Copy, and the Always allow
line. The Apple and Android apps also take a connection code on this step.

### 4.2 Other agents

- **ChatGPT:** submitted, not live (mz, 2026-12-04). Until it is listed it is
  under Other agents with the address and the steps. When it is listed it
  gets its own button, built from the registry (#1272).
- **Claude Code, Codex, Gemini CLI:** a row each with its command. **Any
  other MCP client:** the server address, under Any other agent. Each copy
  button copies, shows "Copied", and shows an error if the system refuses
  (#1251).
- Buttons come from the registry list `firstRun.connectAgent.directories`,
  never a list written into copy (AGENTS.md).

### 4.3 What the agent does next

The agent reads `api.septena.app/onboard.md` on its first run and offers to
set up areas, projects and tasks (`prompts.first`). The suggested prompt in
B5 starts that. Settings ▸ Agents lists the connected agent with its last
activity (#71).

## 5. Every break seen on 2026-12-04, and where it is fixed

| Break | Fix |
|---|---|
| Sign-in mail and code in spam | #1253 (auth passes; reputation; Postmaster Tools) |
| Code did not autofill; sheet links collide at large text | #1254 |
| "Another device" path names a camera button that is not there | #1255 |
| No name after email sign-up; wrong help line | #1256 |
| No Google sign-in | #137 |
| Empty Today after sign-up | #1260, PR #1275 |
| Tester checklist in the person's list ("polluted") | ADR 0079, #1261, PR #1275 |
| Beta screen names the beta project | PR #1275 (registry copy) |
| Projects and areas not explained | #1257 |
| Copy skill / MCP copy copied nothing | #1251 |
| App never mentions Claude's directory | #1259, PR #1274 |
| Authorize needs a second device and a code | #1280 |
| No "connected" confirmation in the app | #1281 |
| Agents and Connections confused; orb row on Agents | #1259 |
| Join a Shared Project sheet closed by itself | #1249, PR #1269 (merged) |
| Avatar photo picker closed the sheet | #1250 |
| Feedback button too small | #954 |
| Discuss answer not visible in the quick view | #552 |

## 6. The hand checklist (mz)

Run on a new account, Larger Text on, on iPhone, then Mac, Android and web.
Each row is pass or fail.

1. Install to Today with no help. Today shows the welcome project's first task.
1b. The tour shows once on each new device, Back, Skip and the dots work, and
   Reduce Motion stops the motion.
2. The code mail is in the inbox, and the code fills in one tap.
3. The Account page shows your name and avatar.
4. No "Septena beta" project in the list. The beta card on Today shows the
   checklist.
5. Connect Claude from the first run: no copy, no second device, the app says
   Connected.
6. Connect Claude from Settings ▸ Agents on a second account: same result.
7. Every copy button under Other agents pastes what it says.
8. Every instruction on every screen names a control you can see.

## 7. Order of work

1. Merge PR #1275 (welcome first, Beta page) and PR #1274 (Connect Claude
   first), aligned with this spec. Web first.
2. Authorize page: sign in on the page, one Allow (B3, #1280). Backend and the page;
   it serves every platform at once.
3. Connected confirmation (B5, #1281): web first.
4. First-run copy and name step (A3 to A5): web first.
5. The shape tour (ADR 0087, §3.1 to §3.8): web first, then Apple (#1417),
   then Android (#1418). The desktop app (#1419) follows.
6. mz approves web, then Apple, Android, Windows (#1271, #1276 to #1278, the
   ADR 0087 port issues and the issues from steps 2 to 4).
7. mz runs §6.
