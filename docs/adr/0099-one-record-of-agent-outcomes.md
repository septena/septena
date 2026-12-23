# 0099. One content-free record of agent outcomes teaches agents and earns trust

- Status: proposed (2026-12-23)
- Date: 2026-12-23
- Deciders: mz (agent proposed the defaults, marked *(default)*)
- Extends: [ADR 0063](0063-user-stats-are-content-free-daily-counts.md)
  (counts only), [ADR 0082](0082-connectors-are-allowed.md) (the store rules
  that make a proposal safe to repeat)
- Builds: [ADR 0097](0097-act-on-the-reversible-ask-for-the-rest.md) §4 and
  [ADR 0098](0098-trust-follows-the-record.md) (both need this record)

## Context

A turned-down proposal blocks only its own key (`dismissed_refs`, 365 days).
The next item from the same sender is judged as if nothing happened. Three
features need to know how the person answered an agent: proposals that learn,
questions that stop (ADR 0097) and level offers (ADR 0098).

The store does not hold that record in a usable form today:

- An undo writes a change as the person. No counter names the connection, and
  the log event `access_activity_undone` does not name it either.
- An accept or a send-back in Review does not name the agent that handed over.
- A question has no `kind`: the schema refuses the field.
- A reference key does not say who sent the item. A Message-ID is not a sender
  domain, and a meeting link is not a series.

## Decision

1. **One record, in the account's TaskStore.** A row holds a holder, a UTC day,
   a scope, a key, an outcome and a count. The scopes are `work` (ADR 0098),
   `question` (ADR 0097) and `proposal` (this ADR). A second small table holds
   the current run per key, because day counts have no order. It is not
   `stat_days`: devices sync and show that table; they never see this one.
2. **Work and questions belong to a connection. Proposals belong to the
   account** *(default)*, because taste is the person's, not one agent's. A
   client that pairs again keeps its rows. A disconnect deletes them.
3. **Counts only, own agents only.** No title, no text and no task id in the
   record. A working table links each proposal to its group for the same 90
   days. Admin, logs, devices and export never read either.
4. **A sender domain, a series, a channel or a repository is personal text.**
   It can name a doctor, a bank or an employer. The Worker turns it into a
   keyed hash before the store sees it. The store never holds, lists or
   returns the plain value; an agent must already know it to ask. A question
   `kind` stays plain, because the store returns it. It names a type of
   decision, never a person or a company.
5. **90 days** *(default)*. Counts, runs and hashes older than that go in the
   daily housekeeping. Taste changes faster than "never this item".
6. **Agents read outcomes where they already look.** `tasks_find_by_ref`
   returns `outcomes`; `tasks_orientation` and `tasks_claim` return
   `askStreaks`. No new tool. An agent never reads its `work` rows (ADR 0098
   §7).
7. **The skill rule** *(default)*: after 3 dismissals in a row from one group,
   the agent proposes nothing more from that group and says so in its report.

The shapes and the counting rules are in
[AGENT_SURFACE_SPEC.md](../AGENT_SURFACE_SPEC.md), "Outcomes".

## Consequences

- Every agent host calibrates the same way, with no rules screen.
- The agent must name the group. An agent that does not gets source totals
  only.
- A hash of a domain is a pseudonym, not anonymity: who holds both the store
  and the Worker's key can test a guess. A backup holds only the hash.
- A new signing key makes the old group hashes unreadable. The agent then
  starts from zero for each group.
- A muted group opens again when its run expires, so a wrong mute ends.
- Agents do not learn how the person rewrites a title, only how often.

## Links

`docs/AGENT_SURFACE_SPEC.md`, `docs/AGENT_QUESTIONS_SPEC.md` §8,
`docs/AGENT_PERMISSIONS_SPEC.md` §9, `docs/TASK_REFERENCES_SPEC.md` §6.2;
ADR 0039, 0063, 0082, 0096, 0097, 0098; #1037, #1826, #501.
