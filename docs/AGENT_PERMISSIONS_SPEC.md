---
verified: 2027-01-01
owns:
  - registry/agent-access.json
  - backend/src/store/agentAccess.ts
  - backend/src/store/levelOffers.ts
  - backend/src/shadow/scopedStore.ts
  - backend/src/shadow/writes.ts
---

# Agent access — spec

**Status:** building. Rests on [ADR 0096](adr/0096-agent-access-per-connection.md),
ADR 0008 (agent rules live in the store), ADR 0089 (the person accepts), ADR 0095
(lean settings). Issues: #510, #78, #316.

## 1. What the person gets

On each agent's page (Settings ▸ Agents ▸ the agent):

- **Pause / Resume:** pause this agent alone while keeping its level and lists.
- **Access:** a level (Observer, Suggester, Assistant, Full access), or Custom.
- **Lists:** All lists, or the areas the person picks, plus "Inbox and tasks
  with no area".
- **Activity:** every change the agent made and every change Septena refused,
  newest first.

The words, the primitives and the levels are in `registry/agent-access.json`.
No platform writes them by hand.

## 2. Data

`connections` (one row per token family, in the account's `TaskStore`) gets
one column, `access TEXT` (JSON):

```json
{ "states": { "comment": "allow", "create": "ask", "...": "..." }, "areas": null }
```

- `states` names a state for every primitive. A missing or unknown primitive
  reads as `off` (fail closed).
- `areas`: `null` = all lists. Else a list of area ids; `"none"` stands for
  the Inbox and every task with no area.
- **Migration.** The column is added once. Every row that exists then gets
  `legacy` from the registry, `areas: null`.
- **New row.** `recordConnection` writes `levels[defaultLevel]` (Assistant, ADR 0097; Suggester before).
- **A push with no connection** comes from a token minted before token
  families. It keeps `legacy`. A named connection with no row reads as the
  default level.
- **Pairing again.** When a new family replaces the families of the same
  client (`otherFamiliesOfClient`), it takes the newest one's `access` and
  `pausedAt` before they end, so re-pairing does not unpause a paused agent.
- **Pause one agent (#1916).** `connections` also holds nullable `pausedAt
  INTEGER` (ms epoch; `NULL` = not paused). Current rows stay not paused.
  Pausing one agent releases its active claims so other agents can take those
  tasks, and hides any level offer until it resumes. Reading stays as with
  Pause all agents; disconnect stops all access.

`changes` gets `agent TEXT` (the family id), set for every row an agent push
writes. `agent_refusals` (familyId, at, entity, entityId, code, primitive)
keeps each refused agent op, at most 500 per agent and 90 days.

## 3. The map: op to primitive

The store checks each op of an agent push (`TaskStore.agentAccessRefusal`),
after the rules of ADR 0008 (stop, pause, human-only fields) and before the
write.

| Op | Primitive |
|---|---|
| `appendTurn` | comment |
| area or project upsert that sets only its notes (`context`, `notes`) | comment |
| task upsert, new row | create |
| checklist item, reference or attachment of a task made in the same push | create |
| task upsert, `status` to `done` or `checklistChecked`, or back to `open` | complete |
| task upsert, `status` to `cancelled` | cancel |
| task upsert, `today`, `todaySetOn`, `scheduled`, `startTime`, `durationMinutes`, `timeZone`, `deadline`, `deferredDeadline`, `reminder*`, `recurrence*`, `waitingOn`, `waitingSince`, `fadedAt`, `deferCount` | schedule |
| task upsert, `area`, `project`, `heading`, `position`, `todayPosition` | organize |
| any other task field, tag upsert, checklist item (title, add, delete), reference, attachment | edit |
| checklist item `checked` | complete |
| task delete | delete |
| area, project or heading upsert (other fields) | structure |
| area, project or heading delete | structure and delete |
| convo upsert, `tasks_claim` | work |

An op that needs several primitives needs each of them. The worst state wins:
`off` before `ask` before `allow`.

**Refusals** (one envelope, ADR 0050):

| Code | When | Retry |
|---|---|---|
| `not_allowed` | the primitive is Off | no |
| `ask_first` | the primitive is Ask me, and the op has no task to ask on (an area, a project, a heading) | no: propose it in the task's conversation |
| `out_of_scope` | the row, or where it moves, is outside the agent's lists | no |
| `agent_paused` | the person paused this agent (checked by the shared `pauseRefusal`, after Pause all agents `paused`) | no |

The result's `rule` is the hint with the primitive in brackets, so an agent
can name it. The Activity page reads the primitive from `agent_refusals`.

**Ask me on a new task.** The store keeps the row and makes it a proposal:
it drops `acknowledgedAt`, `today`, `todaySetOn` and `todayPosition`. The
connector also sends it with `origin: agent_suggestion`, so its result says
`inbox_proposal` or `filed`.

**Ask me on a task that exists (#1817).** The store holds the op in
`pending_changes` and returns `status: "held"` with the task id and `seq`.
It appends a provider question turn on the task: header `pending.header`,
the question `pending.question` with the agent's name, the options Apply and
Dismiss, and a note with one line per changed field (`pending.fields`). So
the change shows in Review (Questions) on every device, with no new screen.
More held ops on the same task in one push join that question. Asking ends
the agent's claim, as any question does. A step, a link or a file is held on
its task the same way.

When the person answers, the store reads the stored `chosen`. Apply runs the
held ops as the agent's change, with the agent rules already checked at hold
time: the change log credits the agent, so Activity lists it and Undo can
take it back. Any other answer dismisses it. A newer turn on the task makes
the question stale (the turn rule), so a late answer is refused and the
change stays unapplied (`expired` in Activity).

The daily purge deletes a held change with its task. An answered or expired
one goes after `changeLogTtlDays`, as the change log does. One that still
waits for an answer stays.

## 4. Lists (area scope)

A task is in scope when its area is in `areas`. Its area is `task.area`, else
the area of `task.project`. A task with neither, and a project with no area,
are in scope when `areas` holds `"none"`. An area is in scope when its id is
in `areas`. A heading follows its project.

- **Writes:** the store checks the row before and after the op. A move out
  of scope is refused. So is a create outside it.
- **Reads:** the connector wraps the account's store for a scoped agent
  (`backend/src/shadow/scopedStore.ts`). Each read method it allows filters
  its result. A method it does not know is refused with `out_of_scope`
  (fail closed). An agent with `areas: null` gets the store unwrapped.
- Events (`tasks_agent_events`), the wake stream (`GET /v1/agent/events/stream`,
  SSE and WebSocket, live and replayed), webhooks bound to a connection
  (`agent_webhooks.connectionId`), the activity feed and search pass through
  the same filter (`agentEventVisible` in `backend/src/store/agentAccess.ts`).
  The wake stream and webhooks read connection access at send/delivery time so
  an access change takes effect at once, never filter task-less events
  (`paused`, `unpaused`) or all-lists connections, and advance cursors past
  filtered events so reconnects do not replay them. Removing a connection
  deletes its webhooks and queued outbox rows. Webhooks created without a
  `connectionId` keep receiving all events for backwards compatibility.

## 5. API

Only an app session reaches these (`/v1/access/*`, `requireUser`). An agent
token cannot.

- `GET /v1/access`: each `connections[]` row gains `access` (§2), `level`
  (the level id, or `custom`) and `paused` (boolean).
- `PATCH /v1/access/connections/:id` accepts `{ "level": "<id>" }`,
  `{ "states": {...} }`, `{ "areas": null | [ids] }`, `{ "paused": true | false }`
  and `name`, alone or together. Unknown areas are dropped. Returns 204.
- `GET /v1/access/connections/:id/activity?limit=100`: `{ entries: [...] }`,
  newest first. An entry is a change (`kind: "change"`, `rev`, `at`,
  `entity`, `id`, `op`, `fields`, `title`, `undoable`) or a refusal
  (`kind: "refused"`, `at`, `entity`, `id`, `code`, `primitive`, `title`).
  With `held=1`, the list also has held changes (`kind: "held"`, `at`,
  `id`, `seq`, `fields`, `title`, `state`: `pending`, `expired`, `applied`
  or `dismissed`). A client that predates the kind does not send `held=1`,
  so it never sees one.
- `POST /v1/access/connections/:id/activity/:rev/undo` (ADR 0097): undoes
  one change of this agent, as the person. The store writes each changed
  field back to its value before the change; a row the agent added goes to
  Recently Deleted; a task it deleted comes back. 200 `{ rev }`. 409
  `changed` when a field no longer holds what the agent wrote (a later change
  by anyone wins), 409 `not_undoable` for a conversation turn or a row gone
  for good, 404 for a rev that is not this agent's. `undoable` on an entry is
  true exactly when this call would succeed. Stamps (`touchedAt`,
  `acknowledgedAt`, `todayPosition`) are neither checked nor put back. An
  agent's change keeps whole values in the log, so the undo restores text of
  any length; a change logged before ADR 0097 with clipped text is not
  undoable.
- `POST /v1/access/connections/:id/offer` (ADR 0098, §10): the person's answer
  to a level offer. Body `{ "offer": "<id>", "answer": "allow" | "not_now" }`.
  200 `{ level }`; a repeat of an answer that landed returns the same. 409
  `offer_ended` when the offer no longer holds, 409 `paused` while Pause all
  agents is on, 404 for a connection that is gone.

## 6. MCP

- `tasks_orientation` returns `access`: `{ level, paused, states, lists }`, where
  `lists` is `"all"` or the area titles. The brief says: work within it; on
  `ask_first`, propose the change in the task's conversation.
- A write tool whose change is held returns its normal result plus
  `held: { taskId, seq, message }`. The agent does not send it again; a
  `user_turn` event brings the answer.
- `tasks_delete(id)`: deletes a task. The task goes to Recently Deleted for
  30 days. Needs delete. `human_accepts` still holds.
- A pairing without `tasks:write` stays read-only (`read_only`), whatever its
  states.

## 7. Surfaces

The agent's page (`SeptenaAgentDetailPane` on Apple, the agent sheet on
Android, desktop and web) gets:

1. **Pause / Resume** section (#1916): pauses or resumes this agent alone,
   keeping its level and lists. The agent's row in the Agents list shows
   **Paused**. When Pause all agents is on, that state shows first; Resume all
   does not resume an agent the person paused alone.
2. **Access** section: a picker of the levels, each with its detail line; the
   current set shows Custom when it matches no level. Under it, the states of
   the current set as read-only rows (primitive title, state title). Footer:
   `accessFooter`.
3. **Lists** row: opens a checklist of the areas plus "Inbox and tasks with no
   area", with "All lists" on top. Turning "All lists" off starts from every
   list ticked, so the agent loses nothing until the person unticks one. An
   area made later is not included. Each change saves at once.
4. **Activity** row: opens the activity list (§5). Each row: the task or list
   title and the time, and **Undo** while `undoable` (ADR 0097). After an
   Undo the list reloads and one line says `undone` or `changed`. A refused entry shows `Refused` and the primitive. A
   held change shows its state (`waiting`, `expired`, `applied`,
   `dismissed`). A
   line for what a change did (added, moved, completed) needs registry words
   first and comes with P4 (#1819).

Every platform the Agents page ships on (`agents.list` in
`registry/capabilities.json`), the desktop app included. Watch has no agent
settings (`agents.access` is `not_applicable`).

## 8. What stays the person's

Stop, Pause all agents, Pause one agent, `human_accepts`, ending a wait, restoring a deleted
task, the Personal Brief setting, and every setting: no level lifts them.

## 9. Phases

| Phase | What | Issue |
|---|---|---|
| P0 | Registry, store columns, enforcement, scoped reads, API, `tasks_orientation`, `tasks_delete` | this PR |
| P1 | Access, Lists and Activity on every platform | this PR |
| P2 | Ask me on an edit makes a pending change in Review with Apply and Dismiss | #1817 (shipped) |
| P3 | Trust for a session: Ask me stops asking for 8 hours, ends on Pause | #1818 |
| P4 | Per-primitive editor (Custom by hand) and activity export | #1819 |
| P5 | The wake stream and webhooks cut to the agent's lists | #1820 (shipped) |
| P6 | Trust follows the record: Septena offers one level up or down from the agent's record (ADR 0098), §10 | #1826 (shipped) |

## 10. Level offers (ADR 0098)

Septena reads an agent's record and offers to move it one level. The person
answers in Review (`REVIEW_SPEC.md` §2.3). No other path changes a level by
itself. The numbers are `offer.bar` in `registry/agent-access.json`; the rules
are in `backend/src/store/levelOffers.ts`.

- **Up:** at least 20 changes in 30 days, and in those days no undo, no
  finished work sent back, and every held change applied. A held change that
  waits, was dismissed or ran out blocks the offer.
- **Down:** 3 undos of its changes in 7 days. Down wins when both hold.
- **At most one offer per agent in 30 days,** counted from the offer and from
  the answer. A level the person sets by hand ends an open offer and keeps the
  next "up" away for 30 days.
- **No offer** for an agent on Custom, past the first or the last level, or up
  for a pairing without write access.
- **The record belongs to one connection.** A new pairing starts empty: what it
  inherits (`inheritAccess`) is left out of the count. The 30 quiet days carry
  over.
- **Allow** checks again: the offer is the open one, the level is the one it
  was made for, the connection lives and the record still meets the bar. Then
  it moves one level. The same answer twice changes nothing.
- **Stop, Pause all agents and Pause one agent win.** While all agents are
  paused or this agent is paused alone, no offer shows for it and Allow is
  refused. The offer comes back with Resume.
- **Only the signed-in person** sees or answers an offer. It is not in the
  change log, in Review over MCP, in the agent's counts or events, or in
  `tasks_orientation`.
- **Counts only** (ADR 0063). `agent_level_offers` holds the connection, the
  levels, the direction, a count and the times. A disconnect deletes its row;
  deleting the account deletes all.
- **Sync:** a pull with `levelOffers=1` carries `levelOffers`, the whole list,
  on every page. Without the flag the key is never sent, so an older app sees
  nothing new.

## Open questions

| Question | Default |
|---|---|
| Global default for all agents (#510) | *(default)* None. ADR 0095: the person sets each agent. New agents start as Assistant (ADR 0097, decided 2026-12-19): reversible work without a prompt, undo after. |
| Area scope in v1 (#510 said later) | *(default)* In v1: mz asked for it on 2026-12-19, and it is the control that keeps an agent out of a part of life. mz can overrule. |
| Reminders and repeats | *(default)* Part of Schedule: they change when a task asks for attention. mz can overrule. |
| Waiting | *(default)* Part of Schedule. mz can overrule. |
| Agents connected before ADR 0096 | *(default)* Keep `legacy` (all they did before, delete off), so no running agent breaks. mz can overrule. |
| Delete of areas and projects over MCP | *(default)* Not in `tasks_delete` v1: a task only. An area or project delete cascades; it waits for P2's Review flow. mz can overrule. |
