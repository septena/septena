# 0097. Agents act on what can be undone; they ask only for what cannot, and for taste

- Status: accepted (2026-12-19)
- Date: 2026-12-19
- Deciders: mz (agent proposed the defaults, marked *(default)*)
- Amends: [ADR 0096](0096-agent-access-per-connection.md) (default level),
  [ADR 0071](0071-agent-questions-like-claude.md) (the Recommended mark),
  [ADR 0014](0014-today-rollover-review-or-clean-slate.md) (rollover default)

## Context

Septena puts what waits on the person in one place: Review, its badge and the
"Needs your call" band (ADR 0044, ADR 0094). The more an agent can do, the
more it can ask. The research on prompts that people answer many times says
the same thing in every field:

- **Defaults win.** People keep the pre-set option (organ donation, Johnson and
  Goldstein 2003; pension enrolment, Madrian and Shea 2001). A Recommended mark
  is a default.
- **Volume and sameness make people dismiss.** Clinicians override 49 to 96 %
  of drug alerts (van der Sijs 2006), and more so as alerts repeat (Ancker
  2017). Security warnings stop registering after a few exposures (Anderson
  2015).
- **Approvals become a ritual.** People approve machine proposals more than
  the proposals deserve (automation bias, Parasuraman and Manzey 2010).
- **Ask only when a wrong guess costs more than the interruption** (Horvitz
  1999, mixed-initiative principles).

Builders who tried a "decision inbox" for agents report the same: it turns
into a mass of decisions, and the better design approves almost everything
and makes the few bad actions easy to roll back (public thread, 2026-12-18).

Three defaults in Septena worked against this:

1. A new agent started as **Suggester** (ADR 0096): every change became a
   proposal or an `ask_first` refusal.
2. Agents were told to put a Recommended option first on every question,
   also when the answer is a matter of taste.
3. Today rollover defaulted to **Ask** (ADR 0014): one "carry over?" row for
   each unfinished pin, every morning.

## Decision

mz decided (2026-12-19):

1. **A new agent starts as Assistant.** It adds, edits, schedules and moves
   tasks itself and asks before it completes, cancels or changes areas and
   projects. Outward actions, money and deletion keep their own rules
   (`TASK_FACTORY_SPEC.md` §6, ADR 0096 §4). Agents connected before this ADR
   keep their access. The Assistant level itself does not change
   *(default)*.
2. **Recommended only when a fact makes an option better** (a cost, a date, a
   rule in the notes), and the description names the fact. A question of
   taste carries no mark, so the person decides fresh.
3. **Clean slate is the rollover default** for new and existing accounts.
   Today pins clear at the day change; nothing is lost. Ask stays a setting.
4. **A kind of question that always gets the recommended answer stops being
   asked.** The agent does it, says so in a turn, and the person can undo it.
   The details are in `AGENT_QUESTIONS_SPEC.md` §8; the defaults there are the
   agent's and mz can overrule them.

The rule behind all four: an agent does what the person can undo, and asks
only for what they cannot undo (outward, money, deletion) and for what only
they can know (taste, priorities). Undo, not a prompt, is the safety net.

## Consequences

- Fewer Questions and fewer proposals in Review; the badge means more.
- Undo of an agent's change must be easy to find. The Activity page of each
  agent (ADR 0096 §7) gets an Undo on every change (build issue filed).
- People will see agent changes they did not approve one by one. Activity
  and the conversation turn are where they check.
- Question kinds need a stable key from the agent, and the store keeps counts
  only (ADR 0063).
- Rollover is not built yet (#139, #185, #186). It ships with the new default.

## Links

`docs/AGENT_PERMISSIONS_SPEC.md`, `docs/AGENT_QUESTIONS_SPEC.md` §8,
`docs/TASK_FADE_SPEC.md` §6, `docs/REVIEW_SPEC.md`; ADR 0014, 0044, 0063,
0071, 0094, 0096; #510, #1037, #139.
