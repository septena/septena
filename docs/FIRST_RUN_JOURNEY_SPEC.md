# First-run and agent-connect journey

- Status: accepted (2026-12-04, mz: "needs to be FLAWLESS")
- Owner: agent (mechanism), mz (product)
- Rests on: ADR 0076 (one front door), ADR 0077 (start without an account),
  ADR 0078 (every new account in the beta), ADR 0079 (welcome first),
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
| A1 | Welcome | "Welcome to Septena", Create account (primary), Sign in. Web also offers Start without an account (ADR 0077). | One tap moves on. |
| A2 | Create account | Sign in with Apple, Google (#137), or email. Email sends a code. | The code mail is in the inbox (#1253). |
| A3 | Email code | One field with the one-time-code type, so the system offers the code from Mail. Send a new code, Use a different email and Cancel each on their own line at any text size. | Code fills or pastes in one tap (#1254). |
| A4 | Your name | New, skippable. Prefilled from Apple or Google when they give one, with their photo as the avatar when they give one. | The Account page never says "Your name" empty after sign-up (#1256). |
| A5 | You're in the beta | Two points: the feedback button, and "Your checklist is in Settings ▸ Beta". No project is named. | Copy matches ADR 0079. |
| A6 | Connect your agent | Journey B, step B1, inside the first run. Skip for now is always there. | Shows Connected when it worked (B5). |
| A7 | Your other devices | A large screen shows a QR code to septena.app/get and the link with Copy. A phone-width screen shows the link with Copy. Skip for now, then Open Today after Copy. Every platform renders it (#1238). | |
| A8 | Today | The Welcome to Septena project's first task sits in Today. A one-line cue says where new tasks go. Never an empty white screen on day one (#1260). | |

Sign in (returning person) is A1 ▸ Sign in ▸ the same methods. Its subtitle
says "Use the same method as before". The "I use Septena on another device"
choice names the control the screen shows: Scan where the device has a
camera, a code to type where it does not (#1255).

## 4. Journey B: connect an agent

### 4.1 The main path (Claude)

| # | Where | What happens | Done when |
|---|---|---|---|
| B1 | App: first run A6, or Settings ▸ Agents (top) | One button: "Connect Claude". It opens Septena's page in Claude's connector directory (`claudeListed: true`, mz confirmed 2026-12-04). Above it, two lines: what the agent can see and do, and that the agent proposes and the person accepts. | One tap, no URL. |
| B2 | Claude | The directory page, Connect. | |
| B3 | Authorize page (`api.septena.app/oauth/authorize`) | **Sign in right here** (mz, 2026-12-04): Sign in with Apple, Google, or an email code, on this page. Then one Allow button that names the agent and what it may do. "Signed in on your phone? Use a code instead" stays as the second option (the pairing code and scan). | No second device needed. |
| B4 | Claude | Back in Claude, connected. | |
| B5 | App | The connect step and Settings ▸ Agents show "Claude is connected" within seconds (poll or push on the new connector grant), with one suggested first prompt to try in Claude. | The person sees the connection without reloading. |

### 4.2 Other agents

- **ChatGPT:** submitted, not live (mz, 2026-12-04). Until it is listed it is
  under Other agents with the address and the steps. When it is listed it
  gets its own button, built from the registry (#1272).
- **Gemini CLI, Copilot, any MCP client:** under Other agents. Each copy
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
2. The code mail is in the inbox, and the code fills in one tap.
3. The Account page shows your name and avatar.
4. No "Septena beta" project in the list. Settings ▸ Beta shows the checklist.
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
5. mz approves web, then Apple, Android, Windows (#1271, #1276 to #1278 and
   the issues from steps 2 to 4).
6. mz runs §6.
