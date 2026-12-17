# 0087. Onboarding: a shape tour on every device

- Status: accepted (2026-12-06)
- Date: 2026-12-06
- Deciders: mz (product), agent (mechanism)
- Amends: [ADR 0076](0076-one-front-door-the-public-beta-is-the-launch.md)
  (decision 4: the one first run gains a tour before the beta step),
  [ADR 0078](0078-every-new-account-is-in-the-beta.md) (amendment 1: the
  order after sign-in), [ADR 0079](0079-welcome-first-the-beta-checklist-is-not-a-project.md)
  (decision 1: the starter project practises the tour)
- Keeps: [ADR 0077](0077-start-without-an-account.md) (local mode),
  ADR 0079 decisions 2 to 5 (the Beta page, the Today card, the feedback
  button)
- Spec: [FIRST_RUN_JOURNEY_SPEC.md](../FIRST_RUN_JOURNEY_SPEC.md) §3, §3.1 to §3.8

## Context

- After sign-in a new person sees the beta screen, the agent step, the
  devices step and Today. No screen says how Septena is different from an
  ordinary task list. A beta tester on 2026-12-04 did not know where to
  start, and asked for "a visual overlay or a welcome project" (ADR 0079).
- Six parts of Septena work differently on purpose. septena.app/anatomy
  explains them: the Inbox is on Today, you pick Today, old tasks fade,
  projects keep their notes, your agent works in the task, you decide when
  it is done. The app explains none of them.
- The first run is per account (`onboardedAt`, a synced setting). A person
  who signs in on a second device sees "Welcome back" and nothing else, even
  when that device is the first one with a large screen or a keyboard.
- Each platform draws the first run on its own, from `registry/surfaces.json`
  `firstRun`. The beta step is temporary. Everything else is permanent.

## Decision

1. **One welcome, after sign-in.** Sign-in and Create account stay their own
   screen, because the provider redirects leave the page. Everything after
   sign-in is one modal welcome: one screen at a time, a dots indicator
   (one dot per screen), and Back and Skip on every screen.
2. **A shape tour comes first.** The welcome opens with at most four tour
   cards, one idea each, from the anatomy page:
   1. Your Inbox sits inside Today (it also carries "you pick Today").
   2. Old tasks fade.
   3. Your agent works in the task, and you decide when it is done.
   4. Projects keep their notes.
   Each card draws a small live piece of the app with the app's own
   components and tokens, with light motion that stops under Reduce Motion.
   The sample content comes from the registry cast. Each card has a title,
   one or two lines, and an optional link to its part of septena.app/anatomy. The greeting and Inbox card omit it. No
   screenshots and no generated images.
3. **The tour and the starter project work together.** The tour shows the
   shape. The "Welcome to Septena" project is the hands-on part, for every
   new account and for local mode, and it is permanent (not a beta part). It
   reads as "now try what you just saw": one task per tour card, in card
   order, then at most two extras (connect your agent, a second device). Each
   task is an action that takes under a minute, names the exact gesture and
   says what the person sees when it worked. A task that needs an agent or a
   second device says what to do without one. The Inbox task starts in the
   Inbox, so the first screen shows the Inbox band at work (spec §3.6).
4. **Every device, once.** The tour shows the first time Septena opens on a
   device, for every account. The flag is a device setting
   (`welcomeSeenAt`), not the synced `onboardedAt`. The steps after the tour
   depend on the case (spec §3.2):
   - New account: tour, beta (only while the server says `member`), connect
     your agent, your other devices, Today.
   - Existing account on a new device: tour, Welcome back, connect your
     agent (only when the account has no agent), your other devices, Today.
     No beta step.
   - Local mode: tour, Today.
   The order of the steps after the tour does not change: beta, agent,
   devices.
5. **The path is data.** `firstRun.paths` lists the steps of each case in
   order. `requires` and `skipWhen` on a step drop it from a path. Every
   platform walks the same paths. No client keeps its own order.
6. **Web first.** The tour step carries `platforms: ["web"]` until each
   platform ports it. Apple, Android and the desktop app keep the current
   first run until then (one issue per platform).

## Consequences

- A new person sees how Septena works before they meet the beta, the agent
  or a second device. The longest path is seven screens. Skip moves past
  one screen. Escape (or Close) ends the welcome at once.
- A person who signs in on a new device sees the tour once more. That is
  intended: one tap skips it.
- Devices that had Septena before this ADR count as having seen the tour.
  A stored session or local data at the first start of the new build sets
  `welcomeSeenAt` without showing anything.
- The tour cards are a new kind of registry content (mini-UI kinds). Each
  platform builds four small views. The registry check in gen-registries
  keeps every card in step with the cast, the anatomy link and the starter
  project.
- The beta step leaves the welcome when the beta ends (the server stops
  saying `member`). Nothing else changes then.

## Links

- septena.app/anatomy (site `lib/anatomy.ts`): the six parts and their anchors.
- ADR 0030 (the cast), ADR 0012 (project notes), ADR 0006 (fade), ADR 0046
  (Review holds agent work).
- Issues: the platform ports, filed with this ADR.
