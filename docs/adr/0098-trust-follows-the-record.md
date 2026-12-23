# 0098. Trust follows the record: Septena offers a new level when an agent's work earns it

- Status: accepted (2026-12-22)
- Date: 2026-12-20
- Deciders: mz (agent proposed the defaults, marked *(default)*)
- Amends: [ADR 0096](0096-agent-access-per-connection.md) (levels change only
  by hand)
- Builds on: [ADR 0097](0097-act-on-the-reversible-ask-for-the-rest.md)
  (act on the reversible, Undo on Activity)

## Context

ADR 0096 gives each agent a level (Observer, Suggester, Assistant, Full
access). ADR 0097 starts a new agent at Assistant and puts Undo on every
change in its Activity. After that, the level never moves unless the person
opens the agent's settings. Most people never do. So a good agent keeps
asking for what the person would let it do, and an agent that keeps making
bad changes keeps its level.

The research on trust in automation says the right trust is calibrated:
it follows the system's record (Lee and See 2004). People who trust too
little do the work twice; people who trust too much stop checking
(Parasuraman and Manzey 2010). Builders of agent "decision inboxes" say the
same in public: the gates should open as the work proves itself (public
thread, December 2026).

Since ADR 0097, Septena holds the record that calibration needs, per agent:

- the changes it made (`changes`, by agent family);
- the changes the person undid from Activity (`access_activity_undone`);
- its finished work in Review: accepted, or sent back (`REVIEW_SPEC.md` §4);
- its pending changes (ADR 0096 P2): applied, or dismissed.

## Decision

1. **Septena offers, it never raises by itself.** When an agent's record
   meets the bar, Review shows one row: the record in one line, and the next
   level in one line. **Allow** moves the agent up one level. **Not now**
   hides the offer for 30 days *(default)*. A level never changes without
   the person's tap.
2. **The bar** *(default)*, over the last 30 days for one connection:
   at least 20 changes, none undone, no finished work sent back, and every
   pending change applied. One undo or one send-back resets the count.
3. **One step at a time,** up to Full access. An agent on Custom gets no
   offer: the person chose its access by hand.
4. **The record also lowers.** Three undos of one agent's changes in 7 days
   *(default)* bring an offer to move it down one level, with the same row
   shape. This offer is also a tap, never automatic.
5. **What no level lifts stays the person's** (ADR 0096 §8): Stop, Pause all
   agents, `human_accepts`, outward actions, money and deletion.
6. **Counts only** (ADR 0063). The offer reads counts per connection. It
   stores no task content.
7. **The agent sees its level, not its record.** `tasks_orientation`
   already returns the level. The agent gets no score it could aim at.

## Consequences

- An agent that works well asks less over time. The person decides once
  per level, not once per change.
- Review gets an occasional row from Septena itself, not from an agent. It
  is rare: at most one offer per agent per 30 days.
- Undo matters more: it is now a signal, not only a repair. Activity must
  show which agent did a change (it does, per connection).
- The question learning in `AGENT_QUESTIONS_SPEC.md` §8 (#1037) is the same
  idea for one kind of question. Both read the same record and ship together.

## Links

`docs/AGENT_PERMISSIONS_SPEC.md` §9, `docs/AGENT_QUESTIONS_SPEC.md` §8,
`docs/REVIEW_SPEC.md` §4; ADR 0063, 0096, 0097; #1037; build: #1826.
