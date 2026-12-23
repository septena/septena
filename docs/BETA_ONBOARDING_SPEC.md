---
verified: 2026-12-13
owns:
  - backend/src/api/beta.ts
  - registry/beta-mails.json
  - backend/src/store/betaInvites.ts
  - registry/beta.json
  - scripts/testflight-distribute.mjs
  - backend/scripts/setup-beta-secrets.sh
---

# Beta onboarding

- Status: accepted (2026-11-28); built in `backend/src/api/beta.ts`, `backend/src/store/betaInvites.ts` and septena/site `app/beta/page.tsx`
- Decision: [ADR 0064](adr/0064-beta-by-invite-code-tied-to-email.md), amended by
  [ADR 0078](adr/0078-every-new-account-is-in-the-beta.md) (every new account is in the beta) and
  [ADR 0079](adr/0079-welcome-first-the-beta-checklist-is-not-a-project.md) (the checklist is a page)
- Surfaces: septena/site `/beta`, `api.septena.app` (join, grants, mail,
  admin), App Store Connect (TestFlight group)

The beta is open to everyone (ADR 0076, ADR 0078). A person installs from
`septena.app/beta` or `septena.app/get`, and every new account gets the
starter project and the tester onboarding: the beta screen, the checklist on
the Beta page in Settings, the Today card and the feedback button (§7, ADR
0079). An app that has no Beta page yet seeds the "Septena beta" checklist
project instead (§7.1). The first run goes account, beta screen, connect your
agent, your other devices, Today (ADR 0078 amendment 1). A code from mz is a gift on top: the
person types it with their email on `septena.app/beta`, Apple's TestFlight
invite arrives, and a year of Plus follows that email to whatever account they
make. Sections 1 to 6 and 8 describe the code road; §7 holds for everyone.

All copy below went through the humanizer pass and `/house/language`. It
names install paths per device on purpose: these are the download actions,
the one place copy may name a platform. Copy never says when a new build
ships: testers do not need it, and TestFlight tells them.

## 1. The journey

| Step | Where | What the person sees | What runs |
|---|---|---|---|
| 1 | mz's own mail or message | The invite mail (§4.1) with a code and a link that carries it | mz makes the code on `/admin` |
| 2 | `septena.app/beta?code=…` | The page, code filled in. They type their email and press **Join the beta** | `POST /v1/beta/join` |
| 3 | Same page | “You’re in” with the Mac download and what to try first | Backend adds the email to the TestFlight group, writes the beta row, makes the plan link, sends §4.2 |
| 4 | Their inbox | Apple’s TestFlight invite, then our welcome mail | Apple sends its own mail |
| 5 | TestFlight, or the Mac download | Install. Sign in with any provider | At sign-in, a matching verified email gets the grant |
| 6 | The app, for a week | Their own list, an agent, Review | Nothing new in the app |
| 7 | Day 4, their inbox | The check-in mail (§4.3) | Backend cron, once per tester |
| 8 | `/support?from=beta` | The Support form, marked as beta | Starlings Septena inbox |
| 8b | Day 14, their inbox | The four questions (§8), the same for every tester | Backend cron, once per tester |
| 9 | Launch day | The launch mail (§4.4) | mz sets the launch date on `/admin`; every beta grant gets its end date |

## 2. Data and API (backend)

Both tables live in `AccountStore`, next to plan links.

- `beta_codes`: `id`, `code` (uppercase), `label`, `maxUses`, `useCount`,
  `endsAt`, `createdAt`, `closedAt`, `revokedAt`.
- `beta_testers`: `email` (lowercase, key), `codeId`, `joinedAt`,
  `ascTesterId`, `ascState` (`invited` | `failed`), `platform` (`apple` | `android` | `both`, ADR 0064 amendment 4), `planLinkId`,
  `grantedUserId`, `grantedAt`, `welcomeSentAt`, `checkinSentAt`.
- `beta_settings`: `launchAt` (null until mz sets it).

`POST /v1/beta/join` with `{ email, code, platform }` (`platform` is `apple` or `android`, default `apple`), CORS for `septena.app`:

| Case | Status | Page shows |
|---|---|---|
| New email, live code | 200 `joined` | §3 success |
| Email already joined | 200 `already_joined` | “You’re already in. I sent Apple’s invite again.” (resends through `betaTesterInvitations`) |
| Unknown, closed, ended or used-up code | 400 `bad_code` | “That code doesn’t work. Check it against your invite.” One answer for all four, so a guess learns nothing. |
| Not an email | 400 `bad_email` | “That email address doesn’t look right.” |
| Over 5 tries per IP in 10 minutes | 429 | “Too many tries. Wait a few minutes and try again.” |
| Android is not set up on the backend | 503 `unavailable` | “Something went wrong. Try again in a minute.” |
| Google refused the group add (Android) | 502 `google_unavailable` | “Google didn’t take the invite just now. Try again in a few minutes.” The row stays `failed`. |
| App Store Connect refused or timed out | 502 `apple_unavailable` | “Apple didn’t take the invite just now. Try again in a few minutes.” The row stays `failed` and does not use the code. |

App Store Connect: `POST /v1/betaTesters` with the email and the group. Apple
mails the invite itself. Secrets on the backend Worker: `ASC_KEY_P8`,
`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_BETA_GROUP_ID`. The group is the
existing external group (“Public beta”, the one `testflight-distribute.mjs`
fills). Its public link is on again since ADR 0076; a code join still adds the email to the group.

Android: the welcome mail (§4.2) carries the opt-in link of the Play open
testing track (`PLAY_OPTIN_URL`, #1670). The join also adds the email to the
Google Group that is the Play internal testing track's tester list (Cloud
Identity Groups API). Settings on the Worker: `PLAY_GROUP_NAME`,
`PLAY_GROUPS_SA_JSON`, `PLAY_OPTIN_URL`. Google sends no invite mail. The
email must be the Google account email of the phone.

The grant: one entitlement row `grant:beta`, plan `pro`, `expiresAt` null
until `launchAt` is set, then `launchAt + 12 months`. `launchAt` is the day
Septena 1.0 is released on the App Store, not the public beta (ADR 0064
amendment 7). Three writers, and the
first one wins:
1. Join, when an `email:` identity with that address exists.
2. `resolveProviderLogin` and email sign-in, when the verified email matches
   a beta row with no `grantedUserId`.
3. The personal plan link (ADR 0043, one use, plan `pro`, label
   `beta: <code label>`), claimed on the web.

The admin page gets a Beta section: codes (code, label, uses of limit,
joined, granted, close, take back), a “New code” form, a lookup by one email,
and the launch date. It lists no emails.

## 3. The page (`/beta`)

A public page (ADR 0078): indexed, in `sitemap.xml` and `llms.txt`, linked
from `/download` and the "What to expect" guide. No header item. All copy
went through the humanizer pass.

**Title:** The Septena beta
**Byline:** Open to anyone who wants to try it on real work

Blocks, in order:

1. **Hi, I’m Michell** (the letter, with the photo). It ends: “Now I want
   people to use it on real work and tell me where it falls short. Anyone can
   join.”
2. **Get the beta.** “Install Septena on the device you use, or start in your
   browser. A new account comes with the beta checklist, and the feedback
   button sits on every screen.” Then the device-routed install
   (`HeroActions`, `lib/install-links.ts`), then one line: “Have a code from
   me? Add it here, and you get Plus until a year after Septena 1.0 comes out on
   the App Store.” The line opens the
   join form (§2). An invite link (`/beta?code=…`) opens it at once.
3. **Who it’s for**, **What the beta tests** (the platforms that install
   today).
4. **Give it a real week.**
5. **What I’d like you to try**: the checklist from `registry/beta.json`
   without the `codeOnly` items, the same list a new account gets.
6. **Tell me what you find**: the feedback button, Send Beta Feedback in
   Settings ▸ Beta, the web form.
7. **If you have a code**: “A code from me adds a year of Plus. The year
   starts the day Septena 1.0 comes out on the App Store. Until then, your
   Plus has no end date. It belongs to the email you join with, so any account
   you make with that email gets it, on any device. Two weeks after you join
   with a code, I mail you four questions about how it went. One asks for a
   line I could quote on septena.app. You can skip it, and the Plus year is
   yours either way.”

Join form fields: device, Email, Code. Button: **Join the beta**. Success
state, in place of the form:

> **You’re in.** Apple’s TestFlight invite and a note from me are on their way
> to {email}. Open Apple’s mail on your phone or tablet to install. On a Mac,
> [download Septena](/mac/download).

## 4. The mails

All mails go from `notify@septena.app` with the name “Michell from Septena”,
plain HTML in the confirm-page style (system sans, Persimmon button, light
and dark), with a text part. No reply address: the feedback link is the
way back (ADR 0054).

The text of every mail the backend sends is `registry/beta-mails.json`
(#1569); the quotes below show it. The check-in (§4.3), the day-7 question
and the day-14 questions (§8) are nudges: each carries a one-line
unsubscribe and the `List-Unsubscribe` header (RFC 8058,
`/mail/beta-unsubscribe/:token`). The unsubscribe stops those three for the
tester (`mailOptOutAt`). The welcome, the install link and the launch mail
are service mails and still go.

### 4.1 Invite (mz sends it himself)

Subject: **You’re invited to the Septena beta**

> Hi {name},
>
> I’m letting a small group into the Septena beta, and I’d like you in it.
>
> Your code is **{CODE}**. Open septena.app/beta?code={CODE}, type the email
> you want to use, and Apple sends you a TestFlight invite.
>
> Use it on your real list for a week, then tell me what got in your way.
> Everyone in the beta gets a year of Plus.
>
> Please keep the code to yourself.
>
> Michell

### 4.2 Welcome (sent at join)

Subject: **You’re in the Septena beta**

> Thanks for testing Septena.
>
> Apple sends its own mail from TestFlight. Open it on your phone or tablet
> to install. On a Mac, download the app here: {mac link}.
>
> (An Android tester gets this instead: “On Android, open this link on your
> phone while signed in to Google Play with this address. Tap Become a tester,
> then install Septena from Play. Google sends no mail of its own.” A tester
> on both gets both lines.)
>
> What I’d like you to try this week:
>
> 1. Move a real piece of your list in. Give some tasks a day, and finish a
>    few.
> 2. Connect Claude or another agent ({agents link}). Give it one task you can
>    check, answer its question in the app, then Accept or Send back its work
>    in Review.
> 3. While an agent works on a task, press Stop, or Pause all agents, and see
>    what happens.
>
> (As sent, the list is the ten items of `registry/beta.json`, and the mail
> adds: “The beta notes which of these parts you used and when, never what
> you wrote.”)
>
> When something breaks, confuses you or works well, tell me here:
> {feedback link}. Say what you tried and what you expected. If an agent was
> involved, add the prompt.
>
> Your year of Plus starts the day Septena 1.0 comes out on the App Store.
> Until then, your Plus has no end date. It goes to any account you make with
> {email}. If you sign in with another address, or with Hide My
> Email, open this link once to claim it: {plan link}
>
> Michell

### 4.3 Check-in (day 4, once)

Subject: **How is Septena so far?**

> You joined the beta four days ago. What has got in your way? One line is
> enough: {feedback link}
>
> {only when no account has the grant yet:} Your Plus year isn’t on an
> account yet. Sign in to Septena, then open the claim link in my first mail,
> “You’re in the Septena beta”.

Only a hash of the plan link is stored, so this mail points at the welcome
mail instead of repeating the link. The launch mail does the same.
>
> Michell

### 4.4 Launch (when mz sets the App Store 1.0 release day)

Subject: **Your year of Plus has started**

> Septena 1.0 is on the App Store today, and your year of Plus runs until
> {date}. Thank you for testing it with me.
>
> Michell

Setting the date writes it once. The end date on each grant and the mail to
each tester who joined before the launch are stamped per tester
(`launchGrantAt`, `launchMailAt`) when each is done, and the hourly sweep
goes on with the rest. A launch that stops partway resumes, and no tester
gets the mail twice (#1569).

## 5. Decisions

Decided 2026-11-28 (mz took the defaults; overrule any of them):

| Decision | Answer |
|---|---|
| Does the Plus year need a sent note, as Codex’s page said? | No. Joining is enough. |
| Plus during the beta, or only from launch? | Plus from the claim, ending 12 months after the App Store 1.0 release (amended 2026-12-06, ADR 0064 amendment 7). |
| A day-4 check-in mail? | Yes, one, and none after it. |

## 6. Work, in order

1. Backend: tables, `POST /v1/beta/join`, App Store Connect client (reuse the
   ES256 signer from `scripts/testflight-distribute.mjs`), grant hook in
   sign-in, plan link at join, the four mails, day-4 cron, admin section,
   `gen:contract`. Unit tests for the store and the grant hook.
2. Secrets on the backend Worker from the local App Store Connect key: `backend/scripts/setup-beta-secrets.sh`.
3. Privacy page: a “Beta” block (what is stored, that Apple gets the email).
4. Site: the page in §3, the join form, the three-step drawing, Codex’s
   Support form changes.
5. mz: make the first code, send §4.1. (The public link stays on: ADR 0076, ADR 0078.)

## 7. The checklist in the app

mz, 2026-11-28 (ADR 0064 amendment): the beta asks for feedback on parts
of the app, and the backend measures which parts a code tester really used.
Since 2026-12-04 (ADR 0078) every new account is in the beta (§7.6). No
badges, no reminders.

**Since 2026-12-04 (ADR 0079) the checklist is a page, not a project.** An
app that sends `checklist=page` on `GET /v1/beta` shows the items on the
Beta page in Settings (§7.7) and gives every new account the starter
project; the server seeds no project for it. Apps that do not send it yet
keep the seeded project of §7.1 until they ship the page (web first, then
the other platforms).

### 7.1 The seeded project

- **The items** live in `registry/beta.json`: inbox-today, do,
  second-device, fade, connect-agent, review-stop, discuss, move-in, siri,
  capture, feedback, quote. The last two (2026-11-29) are asks, not app
  parts: `"kind": "ask"` lets an item name no feature.
- **New items no longer reach a seeded project** (ADR 0079 decision 4). They
  show on the Beta page only. The `project` block holds the project's title and notes.
- **When:** only on `GET /v1/beta` from an app without the Beta page (no
  `checklist=page`). Since ADR 0079 the grant and the hourly sweep seed
  nothing. The tester row records `seededAt` when seeding starts, so it
  runs once per account, even when the tester deletes the project. A seed
  that fails before it writes anything clears `seededAt` and runs again.
  Seeding never fails a sign-in or a claim.
- **What:** one project, "Septena beta", with no area and the registry
  notes. One open task per item, in registry order: title = the item title
  without its Markdown links, notes = the `try` line. Each link in the title
  becomes one `about` reference (a URL key on `https://septena.app` + path,
  snapshot title = the link words). `source` is `app`, `addedVia` is null.
- **How:** one push through `TaskStore.push`, checked against the push
  schema, with the actor `system:beta`. It syncs to every device like any
  other write. The tester row keeps `seedProjectId` and `seedTaskIds`
  (item id to task id).
- **The Today card:** the first time the app sees a tester, one card
  (`cardTitle`, `cardBody`) opens the project (`cardOpen`) or closes for good
  (`cardDismiss`). The app keeps the last answer on the device and draws the card
  from it on launch, so the card is in place when Today first draws; a failed
  read keeps that answer.

### 7.6 The open beta (every new account)

ADR 0078, 2026-12-04. `GET /v1/beta` enrolls an account that is no code
tester's when all of these hold: its `account_index.createdAt` is on or after
`BETA_OPEN_SINCE` (2026-12-04 00:00 UTC), its `onboardedAt` setting is unset
and it holds no live project (`TaskStore.betaFresh`). Enrolment writes one
`beta_open` row (`userId`, `enrolledAt`, `seedProjectId`, `seedTaskIds`,
`cardDismissedAt`) in `AccountStore` and seeds the same project as §7.1,
without the items marked `codeOnly` (today `quote`: its mails go to code
testers only). A seed that writes nothing deletes the row. The answer is the
same `member: true` shape as for a code tester, so every app shows the beta
screen, the Today card and the feedback button, and skips the starter
project. After the beta screen the first run shows the connect-your-agent
and other-devices steps, then Today (ADR 0078 amendment 1). Those steps do
not tick the checklist's connect-agent and second-device tasks. `POST /v1/beta/progress` closes the card for both.

- New registry items reach an open-beta project on its next `GET /v1/beta`,
  as in §7.1. There is no hourly sweep and no measurement for it.
- When a code grant later lands on an open-beta account, the tester row takes
  over the open project (`seededAt`, `seedProjectId`, `seedTaskIds`,
  `cardDismissedAt`), the `beta_open` row goes, and the next read adds the
  code-only items. One project, never two.
- No account made before the cutoff, and no account that finished its first
  run, is ever enrolled: no retroactive seed.
- **The end switch (ADR 0078 amendment 2).** The optional Worker var
  `BETA_OPEN_UNTIL` (an ISO date, e.g. `2027-01-15T00:00:00Z`) ends
  enrolment: an account made at or after it is not enrolled. Members
  enrolled before it stay members. Unset, the open beta has no end. A value
  that does not parse ends enrolment at once and logs
  `beta_open_until_invalid`. The value is the App Store 1.0 launch time.
  The launch date is not fixed (mz, 2026-12-09), so the var is unset in
  `wrangler.toml` until mz fixes the day.
- The App Review demo accounts (the store reviewer account of ADR 0055 and
  `REVIEWER_ACCOUNT_ID`) always get `{ member: false }` and are never
  enrolled.
- The open beta sends no beta mail. Its accounts get the lifecycle mails of
  ADR 0076 decision 6.
- Support marks a message from an open-beta account `beta`.
- Account deletion removes the `beta_open` row.

### 7.7 The Beta page (ADR 0079)

- **Ask:** `GET /v1/beta?platform=<p>&checklist=page`. The first call
  enrolls (open beta: account made on or after `BETA_OPEN_SINCE`, first run
  not finished, no code; the account may already hold the starter project)
  and seeds nothing. A code tester's seed is marked taken (`seededAt`), so an
  older app on another device never adds the project later.
- **Answer:** the member shape plus `items`: one `{ id, did, ticked }` per
  registry item, in registry order (code-only items for code testers only).
  `did` is when the account first used that part (code testers: the stored
  measurement; open beta: read on the call). `ticked` is the hand tick, or
  for an older seeded project its task being done. The card copy is
  `cardBodyPage` / `cardOpenPage` / `cardHidePage`; the toggle shows the
  checklist inside the card (amendment 1 of ADR 0079, 2026-12-07).
- **Hand tick:** `POST /v1/beta/progress { item, ticked }` writes one row in
  `beta_progress` (`at = 0` keeps an untick). 404 for a non-member.
- **The checklist:** inside the Today card, shown and hidden by the card's
  toggle. Not now closes the card (`{ dismissCard: true }`). Settings ▸ Beta,
  surface `beta_checklist` above Send Beta Feedback, says where the checklist
  is and, while the card is closed, offers Show on Today (`page.restore`,
  `{ dismissCard: false }`; a failure shows `page.restoreFailed`). Each row: the registry title (links to septena.app), the `try`
  line, "You used it" when `did` is set. A row reads done when it is ticked
  or used. Copy: `beta.json` `page`.
- **No dead ends** (docs/FIRST_RUN_JOURNEY_SPEC.md §2): a read waits at most
  10 seconds. While it reads the page says `page.loading`; a failed or slow
  read shows `page.failed` and Try again (`page.retry`), and the Beta tab
  stays so the person can reach it. A tick the server refuses or does not
  answer shows `page.tickFailed` and the state is read again.
- **First-run screen:** the beta step (`surfaces.json` `firstRun`, step
  `beta`) names the feedback button and says the checklist is on a card at
  the top of Today. It names no project.
- **No top-up:** registry items added later reach the page only; a seeded
  project keeps the tasks it has.

### 7.2 What the backend measures

Content-free: times and counts, never task text. A **user write** is a change
by an app session (`app:` actor). Agents (`mcp:`), the server (`system:`)
and other members of a shared project (`member:`) are not the user. The
seeded project and its tasks never count. Readings come from the account's
own tables (`TaskStore.betaUsage`); the tester row stores the result, and a
first time never moves later and never goes away (a device that signed out
or an agent that was disconnected still counts).

| Item | Did it, first at |
|---|---|
| inbox-today | A task whose insert had no area, no project and no Today, that a later user write gave Today, an area or a project (change log). |
| do | The earliest `do_sessions.startedAt`. |
| second-device | The `firstSeen` of the second device (devices row with a live session). A new sign-in on the same device is a new session, so it counts too. |
| fade | `fadeSweptAt` set (the weekly question answered), or a task dropped with `dropReason` "faded". |
| connect-agent | The earliest `connections.createdAt`. |
| review-stop | A user write that moves a conversation's `endState` off `needs_verify` (Accept or Send back), or sets `stoppedAt`, or turns `agentsPaused` on; or a conversation with `stoppedAt` set. |
| discuss | The earliest user turn in a thread that has a provider turn whose provider is not `claude`: the app's own model ran it. A thread with only a connected agent's turns does not count. |
| move-in | A task with `addedVia` "import". |
| siri | A task with `addedVia` "shortcut". |
| capture | A task with `addedVia` "quick_entry", "quick_add" or "share". |
| feedback | The tester's first inbound message in `SupportStore` (Contact Support, the beta feedback button, or TestFlight feedback from the tester's email). |
| quote | The tester's day-14 answers saved (`beta_stories.submittedAt`), with or without a quote. |

**Ticked** = the seeded task for the item is done.

`addedVia` (registry enum `taskAddedVia`) comes from the app push. The
server writes "agent" on a task an MCP connector creates (agent keys
included: they work over MCP). No REST path creates a task for an agent
key, so the server writes no "api" today. The watch's REST create sends no
`addedVia`.

Further readings, all per tester and content-free:

- **Repeat use.** Active days = distinct UTC days with at least one user
  write, settings and the seeded rows left out, and so are writes of the fade
  clock alone (`fadedAt`, `touchedAt`), which the app makes by itself. Week n
  after `joinedAt` = days [7(n−1), 7n). The backend keeps weeks 1, 2 and 4,
  and the time of the third active day of week 1.
- **Agent loops.** One task where an agent worked (any `mcp:` change on the
  task, its conversation or its turns, a claim included), a provider turn
  with a question has a later user turn, and a user write set a done end
  state (`agent_done`, `human_done`, `agent_assisted_done`; Accept in Review
  writes `agent_assisted_done`). Counted in total and in the last 7 days.
- **A normal week** (last 7 days): tasks the user added (inserts by a user
  write; headings and imports left out), tasks the user completed (status
  to done), tasks the user moved to Today (`today` to true).
- **The funnel:** joined, signed in (grant on an account), first own task
  added, first task completed, 3+ active days in week 1, day-7 answer given.
  Apple's invite accepted is unknown to us, so it is not a step.

The account summary (ADR 0043/0058) carries the product-wide versions of
the last two for every account (`agentLoops7d`, `userTasksAdded7d`,
`userTasksDone7d`, `userMovedToday7d`), so the Product page and the daily
snapshot show them with history.

The measurement runs on `GET /v1/beta`, on the admin lookup, and in the
hourly sweep for the testers whose reading is older than 6 hours.

### 7.3 The day-7 question

Once, on day 7 after the join (hourly sweep, as the day-4 check-in, which
stays):

Subject: **One question about Septena**

> You have had Septena for a week now. I have one question, and one tap
> answers it.
>
> **How would you feel if you could no longer use Septena?**
>
> [Very disappointed] [Somewhat disappointed] [Not disappointed]
>
> You can change your answer later with the same buttons.
>
> Michell

Each button links to `api.septena.app/beta/answer/<token>?a=very|somewhat|not`.
The token is random per tester; only its hash is stored. GET shows the
answer with a button and stores nothing, so a mail scanner answers nothing.
POST stores `answer` and `answeredAt` on the tester row; a later answer
replaces it. The thanks page offers the feedback link.

### 7.4 Admin

The Beta card on the admin Beta page (`/admin/beta`, its own tab since 2026-11-29): the codes; the funnel per code and in
total, with the drop between steps; per item, testers who did it and who
ticked it; per week (1, 2, 4), testers whose week has ended and those active
on 3+ days in it; medians of a normal week and of agent loops; the day-7
answers and the share of "very" among them (the usual bar is 40%). A lookup
by one email (a POST form, never in a URL) shows that tester's items (did:
date or no, ticked: yes or no), funnel dates, active days per week, week
counts, loops and answer. No list of emails anywhere.

### 7.5 API

`GET /v1/beta?platform=ios|ipados|macos|web|android|windows|linux`
answers `{ member: false }`, or `{ member: true, projectId, cardDismissedAt,
copy: { cardTitle, cardBody, cardOpen, cardDismiss } }` for a code tester and
for an open-beta account (§7.6) alike. `projectId` is null
only while the seed has not run. `platform` is still required; the answer no
longer depends on it.

`POST /v1/beta/progress` takes `{ dismissCard: true }` (and since ADR 0079
`{ dismissCard: false }` and `{ item, ticked }`) and answers 204,
or 404 for a non-tester. The item ticks, “I tried it” and “I used it this
week” are gone: ticking is the task's own checkbox.

## 8. The day-14 questions and the quotes

mz, 2026-11-28 (ADR 0064 amendment 2): every tester gets the same four
questions at the same point, so the answers compare, and the quotes on
septena.app come only from testers who allowed them. Answering is never a
condition: the Plus year is the tester's either way, and `/beta` says so.

### 8.1 The mail and the form

On day 14 after the join, the hourly sweep mails every invited tester once:
**Four questions about your two weeks**, with one link
(`api.septena.app/beta/story/<token>`). The token is random per tester; only
its hash is stored (`storyTokenHash`, `storySentAt` on the tester row). GET
shows the form and stores nothing, so a mail scanner answers nothing. POST
stores the answers; a later send replaces them. The launch mail adds one
line for a tester who got the questions and never answered.

The questions, in this order, from `STORY_QUESTIONS` in `backend/src/api/beta.ts`:

1. What did you use Septena for? (private)
2. What changed for you, if anything? (private)
3. What almost made you stop? (private, always)
4. What would you tell a friend about Septena? (the quote, at most 400 characters)

Then: a box "Yes, you may show my answer to the last question on
septena.app. You may shorten it.", the name, how to show it (full name,
first name and initial, or "A beta tester") and an optional role or place.
Clearing the box and sending again takes the quote back. At least one answer
is needed; the box needs a quote.

### 8.2 Storage

`beta_stories` in `AccountStore`, one row per tester email: `id` (random,
`bs_…`, the only handle outside the store), the four answers, `consent`,
`name`, `nameStyle`, `role`, `shown` (mz's edit), `status`
(`pending` | `approved` | `hidden`), `featured`, `activeDays` (weeks 1 and 2
at the time of sending, content-free), `submittedAt`, `updatedAt`,
`approvedAt`. Account deletion keeps the row: it belongs to the email, like
the day-7 answer. A tester removes the quote with the box.

### 8.3 Edits and approval

mz reads every answer on the admin Beta page (card "Beta quotes", masked
address, the day-7 answer, active days). mz may edit a quote down for the
site (`shown`) without asking the tester again: the form says so. New words
from the tester put the row back to `pending` and drop mz's edit. Nothing
shows until mz approves it.

### 8.4 The site

`GET api.septena.app/v1/testimonials` (public, CORS for septena.app,
cached 5 minutes) answers the approved quotes the tester allowed, featured
first: `id`, `quote` (`shown` or the words as written), `name` (from
`nameStyle`), `role`, `featured`, `since`, and `note` ("Beta tester, given a
free year of Plus"). The site shows the note with every quote. No email and
no private answer leaves the store.
