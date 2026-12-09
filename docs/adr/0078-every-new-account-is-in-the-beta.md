# 0078. Every new account is in the beta; the code is a gift

- Status: accepted (2026-12-04), amended 2026-12-04 (the agent and devices steps follow the beta screen), amended 2026-12-09 (an end switch, `BETA_OPEN_UNTIL`); decision 3 amended by [ADR 0079](0079-welcome-first-the-beta-checklist-is-not-a-project.md) (welcome first, no beta project)
- Date: 2026-12-04
- Deciders: mz (product), agent (mechanism)
- Amends: [ADR 0064](0064-beta-by-invite-code-tied-to-email.md) (decision 1
  and amendment 1, decision 7: who gets the checklist project),
  [ADR 0076](0076-one-front-door-the-public-beta-is-the-launch.md) (decision 1:
  "a public-link tester is an ordinary new account"; decision 4: the starter
  project)
- Keeps: [ADR 0077](0077-start-without-an-account.md) (local mode)
- Spec: [BETA_ONBOARDING_SPEC.md](../BETA_ONBOARDING_SPEC.md)

## Context

ADR 0076 opened the beta to everyone: the TestFlight public link is on, and
`septena.app/get` sends each device to its install. But the tester
experience stayed with the code holders. A code tester got the "You're in
the beta" screen, the "Septena beta" checklist project, the Today card and
the feedback button. A person from the public link got the starter project
and none of these. Two people in the same beta had two different first
runs, and `septena.app/beta` still said it was for people with a code.

On 2026-12-04 mz decided that every new person gets the tester experience,
and that the code only adds a gift.

## Decision

1. **The public link stays on.** ADR 0064 decision 1 ("code only", public
   link off) no longer holds. ADR 0076 already turned the link on; this ADR
   records that the beta page agrees.
2. **`septena.app/beta` is a public page.** It is indexed, in the sitemap and
   in `llms.txt`. Its main action is the device-routed install (the same
   component and links as the home page). It keeps mz's letter, the "give it
   a real week" ask and the checklist. The join form stays, behind one line
   for people who have a code.
3. **Every new account is in the beta (the open beta).** The backend enrolls
   an account at its first `GET /v1/beta` when all of these are true:
   - the account was made on or after 2026-12-04 00:00 UTC
     (`BETA_OPEN_SINCE`, read from the account index);
   - its first run has not finished (no `onboardedAt` setting);
   - it holds no project (so it never got the starter project);
   - it is no code tester's.
   Enrolment writes a `beta_open` row and seeds the same "Septena beta"
   project, once. `GET /v1/beta` then answers `member: true` with the same
   card copy, so every app shows the beta screen, the Today card and the
   feedback button, and does not seed the starter project.
4. **No retroactive seed.** An account made before the cutoff, or one that
   finished its first run, is never enrolled. Seeding into an existing
   account would give it a second welcome project next to its starter
   project, and existing accounts did not ask for a checklist. The rule is
   idempotent (one row per account, a deleted project does not come back),
   but it is not harmless for existing accounts, so it does not run for them.
5. **The code is a gift.** A code adds the year of Pro (ADR 0064 decisions
   4 and 5), the beta mails (welcome, day 4, day 7, day 14, launch) and the
   day-14 questions. Items that only make sense with those mails carry
   `codeOnly` in `registry/beta.json` (today: `quote`) and are seeded for
   code testers only. When a code reaches an open-beta account later, the
   tester row takes over the open project, and the next read adds the
   code-only items. The account never gets a second project.
6. **The apps say nothing about the code or Pro.** The beta screen loses its
   "A year of Pro" point: it is not true for every account, and App Review
   3.1.1 keeps the code and the claim on the web. The apps change nothing
   else: they already render what `GET /v1/beta` answers.
7. **The open beta sends no beta mail.** The backend keeps a sign-in's
   address only for the lifecycle mails (ADR 0043, amended 2026-12-09). Open-beta accounts get the lifecycle
   mails of ADR 0076 decision 6, as every new account does. Code testers
   still get their own mails and no lifecycle mails.

## Consequences

- A new account's first run on every platform: account, then the beta
  screen, then connect your agent, then your other devices, then Today with
  the "Septena beta" project (amendment 1). The checklist keeps its task for
  each of the two steps.
- An account whose first `GET /v1/beta` fails or times out gets the starter
  project. It is then not fresh, so it is never enrolled: one welcome
  project.
- Local mode (ADR 0077) has no server, so it shows the starter project as
  before. Signing in moves that project into the account, so the account is
  not fresh and is not enrolled.
- Feedback from an open-beta account is marked `beta` in the support queue,
  and its diagnostics are always on, as for code testers (SUPPORT_SPEC
  §11.2).
- The admin page measures code testers only (ADR 0064 amendment 1). The
  open beta has no admin readings yet; the account metrics of ADR 0076
  decision 7 cover new accounts.
- Apple and Android now show the beta screen only to an account whose first
  run has not finished, as the web already did (#1233). An account that
  signs in on a second device gets "Welcome back".

## Amendment 1 (2026-12-04): the agent step follows the beta screen

mz, 2026-12-04: "yes put the connect agent and other devices after beta".
The first version of this ADR let the beta screen replace the
connect-your-agent and other-devices steps. The agent step is the activation
step for weekly loop closers, so it comes back:

8. **Beta screen, then the agent step, then other devices, then Today.** The
   beta screen's button is Continue (registry action `next`) and the
   `firstRun` steps list it before `connectAgent`. A code tester gets the same
   order. An account the server does not enroll keeps its flow: the agent
   step, then other devices, then Today with the starter project. `next`
   never lands a new account on "Welcome back": with no step left, the first
   run ends. Every platform renders the other-devices step (#1238); the
   `connectAgent` buttons are `next`.
9. **The checklist does not tick itself.** The "Connect your agent" and
   "Use a second device" tasks stay open after the first run. Copying the
   connector address does not prove a connection, and the open beta has no
   usage measurement (BETA_ONBOARDING_SPEC §7.6). The person ticks them, as
   every checklist task.

## Amendment 2 (2026-12-09): the open beta has an end switch

The open beta had a start (`BETA_OPEN_SINCE`) and no end. A person who
downloads the App Store 1.0 and an App Review reviewer would both get "You're
in the beta".

10. **`BETA_OPEN_UNTIL` ends enrolment.** An optional Worker var, an ISO
    date. An account made at or after it is not enrolled. An account
    enrolled before it stays a member. Unset, the open beta has no end. A
    value that does not parse ends enrolment at once (fail closed). mz picks
    the date. **Set 2026-12-09:** mz decided the open beta stops enrolling at
    the launch on 4 January 2027, `BETA_OPEN_UNTIL = "2027-01-04T00:00:00Z"`
    in `backend/wrangler.toml`. **Unset 2026-12-09:** mz said the launch
    date is not fixed and is probably a month later. The var stays unset
    until mz fixes the launch day.
11. **App Review demo accounts are never members.** `GET /v1/beta` answers
    `{ member: false }` for the store reviewer account (ADR 0055) and for
    `REVIEWER_ACCOUNT_ID`, whatever the date.

## Links

`backend/src/api/beta.ts` (`seedOpenBeta`, `betaState`),
`backend/src/store/betaInvites.ts` (`beta_open`), `registry/beta.json`,
`registry/surfaces.json` (`firstRun` step `beta`), septena/site
`app/beta/page.tsx`.
