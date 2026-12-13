# 0077. Start without an account; a free account syncs two devices

- Status: accepted (2026-12-04); amended by [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md) (2026-12-13); files amended by [ADR 0092](0092-free-has-no-files-and-every-plan-has-ceilings.md) (local mode keeps device-only files, a free account adds none)
- Date: 2026-12-04
- Deciders: mz (product), agent (mechanism)
- Supersedes: the first-run rule of 2026-11-29 "Septena needs an account; the
  welcome has no skip" (commit `7156f314a`, `Septena/App/SeptaskFirstRun.swift`
  header, `registry/surfaces.json` `firstRun`)
- Amends: [ADR 0047](0047-every-way-in-creates-an-account.md) (every way in
  still offers every sign-in method, and now also a way to start without
  one), [ADR 0075](0075-plans-sell-memory-not-agents.md) (the free account's
  device count: 1 becomes 2), [ADR 0023](0023-sync-across-devices-is-plus.md)
  (the device count only), [ADR 0076](0076-one-front-door-the-public-beta-is-the-launch.md)
  (decision 4: "a new person needs an account, there is no local-only start"
  no longer holds; the rest of its one first run stands)
- Spec: [SYNC_SUBSCRIPTION_SPEC.md](../SYNC_SUBSCRIPTION_SPEC.md) §1, §3, §3.2,
  §3.3, §7

## Context

- On 2026-11-29 the welcome lost its skip. Every person had to create an
  account before they saw a task. Before that date the welcome had "Open
  Today", and the app worked on one device with no account (ADR 0010,
  ADR 0023 "Free, no account").
- An account wall before the first task loses people who only want to try a
  task list. The first task costs nothing to give away: it lives on the
  device and uses no server.
- ADR 0075 made the free account sync one device. Phone and computer is the
  most common pair, so most free accounts meet the device limit on day one.
  That limit then sells Plus before the person has used Septena for a week.
- ADR 0076 (earlier on 2026-12-04) kept the account wall in its one first
  run for every road in.
- mz decided later on 2026-12-04 to give each step one reason to move up:
  the app alone, then the server, then more server. That puts a third way
  into the one first run. Every other part of ADR 0076 stands: one primary
  action, the public beta, the trial line, the lifecycle mails.

## Decision

**Three steps, one reason per step.**

| | No account | Free account | Plus | Pro |
|---|---|---|---|---|
| Where | This device only, offline | 2 devices | All devices | All devices |
| Sync and backup | No | Yes | Yes | Yes |
| Agents | No | No limit | No limit | No limit |
| Memory | Everything on the device | 30 days | 1 year | Everything |
| People you share with | No | Join only | 1 | 10 |
| Synced files | On the device | On the device | 10 GB | 50 GB |
| Export | Yes | Yes | Yes | Yes |

Plus and Pro do not change from ADR 0075. The 7-Year Pass (ADR 0061) does
not change.

### 1. No account (local mode)

- The full task app on one device: every list, area, project, date, repeat,
  note, tag, import and export. Nothing leaves the device.
- No sync, no backup on the server, no agents, no sharing. These need the
  server, and the server needs an account.
- Memory does not apply: the device shows all it holds. Memory is a server
  window (ADR 0075) and there is no server here.
- The welcome offers "Start without an account" next to Create account and
  Sign in (`firstRun` welcome step, action `startLocal`). It is a quiet link,
  never the main button.
- A person in local mode can create an account or sign in at any time from
  Settings ▸ Account and from each upsell moment.

### 2. Signing in moves the local tasks into the account

- The first sign-in on a device in local mode keeps every local row and
  sends it to the account, through the normal outbox. Nothing is lost.
- It is the same on a new account and an existing one. On an existing
  account the local rows join the rows that are there. Septena does not
  merge duplicates: two tasks with the same title stay two tasks.
- Mechanism: local mode writes every change to the local store and queues it
  in the outbox, as a signed-in device does, but never syncs. The device
  stores no account id. The account-switch rule (#575) already keeps local
  data when the device has no stored account, so `start(userId)` keeps the
  rows and drains the outbox. No new import path.
- One exception, the starter project (#943). Local mode seeds the Welcome
  to Septena project before the device knows an account. When the account
  already finished its first run (`onboardedAt` is set), the device drops
  that project if the person never touched it: no task completed, edited,
  answered, added, deleted or moved out, and the project not renamed,
  filed or completed. A touched starter project moves in like every other
  row. Mechanism (web, `web/src/lib/sync/starterOnSignIn.ts`): local mode
  keeps a device mark with the seeded ids and the seed time. The first sync
  after sign-in pulls before it pushes, reads the pulled `onboardedAt`,
  and removes the untouched rows and their queued changes before the
  outbox drains. Then it removes the mark. Apple carries the same rule
  (`SeptenaCore/TaskBackend/StarterOnSignIn.swift`, #1227). Android seeds
  the starter project only when signed in until it gets local mode (#1228),
  and carries the same rule then.
- After a sign-out the device does not return to local mode with the
  account's tasks. The welcome shows again. iPhone, iPad, Mac, Android and
  the desktop app keep the account's tasks and unsent changes on the device:
  the same account picks them up at its next sign-in, and another account
  removes them after the account-switch prompt (#575). Code: Apple
  `TaskSyncEngine.signOut()`, Android `AppCredentials.signOut()` (only the
  credentials) and `AccountSwitch.kt`, desktop `DesktopAccountShell` ("the
  account's database and unsent changes stay on disk"). The web app clears
  the browser (`engine.signOutAndWipe()` in `SeptenaApp.tsx`) on
  sign-out, because a browser is often shared. Decided by mz on 2026-12-09
  (septena/site#258): a sign-out never reads as deleting your work.

### 3. Free account: 2 devices

- `limits.account.devices` is 2. The rest of the free account stays as in
  ADR 0075: every agent, backup, 30 days of memory, join shared projects.
- Moving the free account to a new device stays free (ADR 0023): the device
  used least recently stops syncing and keeps its data.

### 4. Upsell moments

All copy comes from `registry/plans.json`, is calm and shows once per moment.
No countdowns, no badges, no modal on launch.

| From | Moment | Offers |
|---|---|---|
| No account | Connect an agent (Settings ▸ Agents, the Get started step) | A free account (`noAccount.upsells.local_agent`) |
| No account | Add another device: Settings ▸ Devices, "Use on another device", or a sign-in on a second device | A free account (`local_device`) |
| No account | Open the web app from a native app | A free account (`local_device`); the web session is a device |
| No account | Share a project | A free account, then Plus (`local_share`) |
| Free account | A third device signs in | Plus (`second_device`, `devices_full`) |
| Free account | The memory edge | Plus (`history_edge`, unchanged) |

A no-account moment opens the account step, not the paywall: the answer is a
free account, not a plan. That is why these moments live in
`noAccount.upsells` and not in `upsells`, whose every entry names a plan.

### 5. Defaults the agent chose (mz may overrule)

- **A web app session counts as one of the 2 devices**, like any other
  device. The server already counts every app session (`sid`) that syncs.
  The watch rides on the phone and does not count (companion device, as
  today). The orb does not count either.
- **The device limit keeps the enforcement state of every other limit.**
  Limits log only today (`ENTITLEMENT_ENFORCE` is false): a third device
  logs `entitlement_would_block` and syncs. Switching enforcement on stays
  mz's call.
- **Local mode has no memory window**, because no server applies one.
- **Local mode on the web lives in the browser's own storage** (IndexedDB),
  like the signed-in web store. Clearing site data removes it. The welcome
  does not warn about this; Export is in Settings as on every plan.

## Consequences

- The first-run gate on every platform gets a third way in. Web ships first;
  Apple, Android and Windows follow after mz approves the web version
  (#1227 Apple, #1228 Android, #1229 Windows). Linux has no client yet.
- Until a platform implements `startLocal`, the registry limits the welcome
  link to the platforms that run it (`platforms` on the link). Android drops
  actions it does not support; the Swift generator leaves the link out.
- The pricing page and the help guide say "Free on two devices", and
  describe the no-account start. The site reads `plans.json` and rebuilds.
- Backend tests that assumed one free device change to two. No server code
  changes: gates read limits, never the plan name.
- The starter project and the account step stop promising a Plus trial: the
  trial is Pro since ADR 0075.

## Links

`registry/plans.json` (`limits`, `noAccount`, `upsells`),
`registry/surfaces.json` (`firstRun`), `web/src/lib/sync/accountSwitch.ts`,
`backend/src/store/TaskStore.ts` (`deviceAccess`), ADR 0010, ADR 0021,
ADR 0023, ADR 0047, ADR 0075.
