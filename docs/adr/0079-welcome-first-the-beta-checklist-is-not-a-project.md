# 0079. Welcome first; the beta checklist is not a project

- Status: accepted (2026-12-04)
- Date: 2026-12-04
- Deciders: mz (product), agent (mechanism)
- Amends: [ADR 0064](0064-beta-by-invite-code-tied-to-email.md) (amendment
  decision 7: "the checklist is a project"),
  [ADR 0078](0078-every-new-account-is-in-the-beta.md) (decision 3: enrolment
  seeds the "Septena beta" project and skips the starter project)
- Keeps: ADR 0078 decisions 1, 2, 5, 6, 7 and amendment 1 (every new account
  is in the beta; the beta screen, then the agent step, then other devices)
- Spec: [BETA_ONBOARDING_SPEC.md](../BETA_ONBOARDING_SPEC.md) §7

## Context

On 2026-12-04 a beta tester made a new account on iPhone while mz watched.
What he saw:

- He landed on an empty Today. Nothing said where to start.
- The "Septena beta" project was in the list (under Anytime), but he did not
  find it. When mz showed it, he said the checklist made his new app feel
  "polluted": the first thing in his own list was a list of chores for
  someone else.
- He expected to learn the app from a welcome he can skip (a visual
  overlay or a welcome project), not from tasks mixed into his real data.

mz agreed in the session: the beta checklist is a job for testers, and a new
person still needs the new-person welcome. Since ADR 0078 every new account
is a tester, so every new account lost the welcome.

## Decision

1. **Every new account gets the welcome.** The first run seeds the starter
   project ("Welcome to Septena", #810 / #812) for every new account, open
   beta and code testers included. Today is never empty after the first run:
   it shows the starter project's first task or a line that opens the
   project.
2. **The beta checklist leaves the task list.** No account gets a new
   "Septena beta" project. The items in `registry/beta.json` show on a
   **Beta page in Settings**, with the same titles and `try` lines. An item
   ticks when the backend measures that the tester did it (ADR 0064
   amendment decision 8), or when the tester ticks it by hand.
3. **One Today band, once.** The beta Today card (`cardTitle`, `cardBody`)
   stays. Its open action opens the Beta page, not a project. Dismiss closes
   it for good, as today.
4. **Existing beta projects stay.** A project that was seeded before this ADR
   is the tester's data. We do not delete or move it. New registry items no
   longer reach it (§7.1 "new items reach testers" stops), and they show on
   the Beta page.
5. **The feedback button stays on every screen** for beta accounts, and it
   gets more weight (#954): larger, with its own colour from
   `registry/tokens.json`.

## Consequences

- One welcome for every person. The beta and the welcome no longer fight for
  the first screen of the list.
- The Beta page is a new surface on every platform: registry first
  (`surfaces.json`), web first, then Apple, Android and Windows.
- The checklist loses the "it is just a project" simplicity of ADR 0064
  amendment decision 7: it needs its own page and its own tick state on the
  server (`POST /v1/beta/progress` gains a per-item hand tick).
- Measurement (did it, ticked it) does not change.

## Amendment 1 (mz, 2026-12-07): the checklist lives on Today

The Today card said "Your checklist is in Settings ▸ Beta" next to a button
that opened it there. mz: why point to Settings when the card is already in
the app, and should a checklist be in Settings at all? Decision: the
checklist sits inside the Today card. The card's toggle (`cardOpenPage`,
`cardHidePage`) grows it open and shut. Not now closes the card; Settings ▸
Beta keeps one row (`beta_checklist`) that brings a closed card back
(`page.restore`, `POST /v1/beta/progress { dismissCard: false }`).
Settings ▸ Beta is otherwise feedback only. Web first; Apple, Android and
Windows follow after mz reviews web.

## Links

Issues: #810 (Onboarding v2), #812 (starter project), #954 (beta feedback
button). Session notes: Granola, 2026-12-04, two sessions with a beta tester.
