# 0075. Plans sell memory and people, not agents

- Status: accepted (2026-12-02); free device count amended by [ADR 0077](0077-start-without-an-account.md) (1 to 2); Plus price amended by [ADR 0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) (2026-12-06); superseded by [ADR 0091](0091-free-for-individuals-paid-for-files-and-teams.md) (2026-12-13); the "no caps" promise replaced by the ceilings of [ADR 0092](0092-free-has-no-files-and-every-plan-has-ceilings.md)
- Date: 2026-12-02
- Deciders: mz
- Supersedes: the agent rows, the Logbook rule and the trial plan of
  [ADR 0036](0036-plan-ladder-one-agent-then-three.md)
- Amends: [ADR 0010](0010-free-server-tier-with-limits.md) (the reverse trial
  gives Pro), [ADR 0045](0045-pro-is-a-real-plan-that-is-only-given.md) and
  [ADR 0052](0052-the-site-shows-pro-as-a-real-plan.md) (what Pro adds)

## Context

ADR 0036 sold agents: Free 1, Plus 3, Pro no limit. A tester found the
workaround on the first day: one orchestrating agent with one connection
does the work of many, because the server sees one client. The people who
need more agents are the people who know the workaround. The count also
works against the product: agents are the integrations (ADR 0038), and the
user pays the AI provider, so one more agent costs us traffic only.

Removing agents from Free is worse. Free then demos a plain task list, and
plain task lists are free everywhere.

Two things grow with use and do not yield to a workaround: how far back the
list remembers, and how many people work in it. The server holds both.

## Decision

**Every plan has unlimited agents. The plans differ in devices, memory and
people.**

| | Free | Plus | Pro |
|---|---|---|---|
| Devices | 1 | All | All |
| Agents | No limit | No limit | No limit |
| Memory | 30 days | 1 year | Everything |
| People you share with | Join only | 1 | 10 |
| Synced files | On the device | 10 GB | 50 GB |
| Price | €0 | €35 a year, €7 a month | €140 a year, €14 a month |

### Memory

- **Memory is how far back the list goes for you and your agents.** It covers
  the past: completed and cancelled tasks and projects (by their completion
  date), change history, task conversation turns and note revisions.
- **Never behind the window:** open tasks of any age, areas, active projects,
  the current text of every note and brief, export, and Recently Deleted (its
  own 30 days on every plan).
- **Hidden, never deleted.** An upgrade shows everything again at once. A
  downgrade hides; it removes nothing.
- **The server applies the window to every agent read** (MCP and /v1): list,
  search, get, thread, projects, notes history and change history. A read
  that hid something says how many items it hid, with the upsell line, so the
  agent can tell the person. A get of a hidden task answers `memory_window`.
- **The apps apply the same window to what they show** (Logbook, change
  history, conversation). Every device keeps its full local copy; in the apps
  the window is a display rule. Same window everywhere, so an agent and the
  app never disagree about what the list remembers.
- The store keeps change history for 365 days on every plan
  (`changeLogTtlDays`), so Pro's "everything" means every finished task,
  project, conversation turn and note revision, and a year of changes.
- `memoryDays` in `registry/plans.json` replaces `changeLogDays`.

### People

- **People is the number of different people you share your projects with,**
  across all projects you own. A person in three of your projects counts once.
  An open invite holds a place until someone uses it, it expires or you revoke
  it.
- **Joining is free on every plan.** The limit is on the owner, never on the
  people who join.
- **One shared project holds at most 10 members** on every plan
  (`MAX_MEMBERS`, server only). It stops a project from growing through
  people who joined it.
- **After a downgrade** every member stays. The owner cannot invite anyone
  new until under the limit.
- **Memory in a shared project** follows the owner's plan.
- `sharePeople` (0, 1, 10) replaces `createShares`. 0 means the account can
  join but not share.

### Trial

- **The reverse trial gives Pro for 14 days.** A new account tries full
  memory and sharing before it chooses. When the trial ends the account picks
  Plus or Pro, or becomes a free account. People invited during the trial
  stay, under the downgrade rule.

### Agent caps

- **A daily cap on agent changes on every plan, to protect the server.** Free
  500, Plus 5,000, Pro 20,000 *(working values; measure, then set)*. Normal
  use never comes close.
- **Not on the pricing page.** A number there makes agent use look metered
  again. **Published everywhere else:** the refusal names the cap, the number
  and when it resets (00:00 UTC); the agent spec and the help guide list the
  numbers for each plan.

All limits stay in log-only mode (`ENTITLEMENT_ENFORCE` is false). In
log-only mode the memory window logs `entitlement_would_block` and hides
nothing. Switching enforcement on is mz's call.

## Consequences

- `connectedAgents`, `agentLimitBreach`, the `agent_limit_reached` refusal
  and the `agents_full` / `agents_full_plus` upsells go. Issue #445 (enforce
  the agent limit) closes as superseded.
- ADR 0036's rule "the Logbook is never on the ladder" no longer holds: the
  Logbook is the main thing memory hides. Tasks, projects, areas and export
  stay off the ladder.
- Pro stops being "for people who hand a lot of work to agents". It is the
  team plan with full memory.
- The apps on every platform drop the agent count, show the memory edge in
  the Logbook and history, and show the people count in sharing. Web ships
  first; the other platforms follow after mz approves web.
- The pricing page, the help guide, the agent spec, the store copy and the
  subscription descriptions change in the same session.

## Links

`registry/plans.json`, `backend/src/entitlement/entitlement.ts`,
`docs/SYNC_SUBSCRIPTION_SPEC.md` §3, `docs/PROJECT_SHARING_SPEC.md`.
