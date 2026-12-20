# ADR 0096 — Each connected agent has its own access: a level, its lists and an activity log

- **Status:** Accepted; amended by [ADR 0097](0097-act-on-the-reversible-ask-for-the-rest.md) (default level); [ADR 0098](0098-trust-follows-the-record.md) (proposed: Septena offers level changes from the record)
- **Date:** 2026-12-19
- **Owner:** mz ("spec and build", 2026-12-19)
- **Issues:** #510 (agent permissions), #78 (access levels, delete), #316 (agent identity)
- **Spec:** [AGENT_PERMISSIONS_SPEC.md](../AGENT_PERMISSIONS_SPEC.md)

## Context

A connected agent can read and change every task, area and project in the
account. The only controls are all-or-nothing: disconnect, Pause all agents,
Stop on one task, and the rule that only the person accepts finished work
(ADR 0008, ADR 0089). The OAuth scope is `tasks:read tasks:write` for every
pairing.

People who run several agents want to stay in control of each one: what it
may change, which part of their life it may see, and what it did. Without
that, they do not connect the accounts that matter. mz decided the shape
across #510 (2026-11-22, 2026-11-25) and #78 (2026-12-12). On 2026-12-19 mz
asked for the whole set, area scoping included.

## Decision

1. **Primitives with three states.** Ten kinds of change (comment, add tasks,
   edit, schedule, move, complete, cancel, areas and projects, work on tasks,
   delete). Each is **Allowed**, **Ask me** or **Off** per agent. Reading is
   not a primitive: what an agent may read is set by its lists (§3).
   The list lives once, in `registry/agent-access.json`.
2. **Levels.** Observer, Suggester, Assistant, Full access. A level is a named
   set of states. A new agent starts as **Suggester** (ADR 0097 changed this to **Assistant**). Full access may delete
   (#78). A set that matches no level shows as Custom.
3. **Lists.** Each agent sees and changes all lists, or only the areas the
   person picks. "Inbox and tasks with no area" is one more choice. A project
   follows its area. Outside its lists an agent reads nothing and writes
   nothing, and the server says only `not_found` or `out_of_scope`.
4. **Above every level.** Stop, Pause all agents, accepting finished work
   (`human_accepts`), ending a wait and restoring a deleted task stay the
   person's. Full access does not lift them.
5. **Ask me.** A new task becomes a proposal in the Inbox. Any other change is
   refused with `ask_first`, and the agent proposes the change in the task's
   conversation. A pending change the person accepts from Review is a later
   phase (spec §9).
6. **Enforced in the task store** (ADR 0008), keyed by the connection (the
   token family). No tool, REST route or connector can skip it. Only an app
   session can change an agent's access: an agent cannot raise its own.
7. **Activity.** The store records which connection made every change, and
   every write it refused. The person reads it per agent on the agent's page.
8. **No running agent changes behavior.** Every agent connected before this
   ADR keeps the `legacy` set (everything it could do before, delete off,
   all lists). A client that pairs again keeps the access of the connection
   it replaces.
9. **No global default setting** (ADR 0095). #510 proposed one default for all
   agents with overrides. Two groups that want opposite defaults do not
   exist: the person sets each agent on its page. The default level is a
   registry constant.

## Consequences

- An agent sees its own access in `tasks_orientation`, and every refusal
  names the primitive it hit, so it can explain or ask.
- Area scoping filters every read the connector serves. A read tool with no
  filter is refused for a scoped agent (fail closed).
- A new tool, `tasks_delete`, exists. It works only at a state that allows
  delete. The task goes to Recently Deleted.
- The Agents page on every platform gains an Access section and an Activity
  page per agent.
- The OAuth `tasks:write` scope stays as it is. A pairing without
  `tasks:write` writes nothing, whatever its level.

## Links

ADR 0008, ADR 0046, ADR 0050, ADR 0089, ADR 0095; #510, #78, #316, #1688.
