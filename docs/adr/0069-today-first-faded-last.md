# 0069. Lists put Today first and Faded last

- Status: accepted (2026-11-29)
- Date: 2026-11-29
- Deciders: mz
- Amends: [LIST_SORT_SPEC.md](../LIST_SORT_SPEC.md) (§7 Bands),
  [ADR 0068](0068-task-row-anatomy-is-a-registry.md) (the sun and the faded
  mark explain the order)

## Context

- ADR 0068 put Today and Faded into the checkbox: a sun for a task on Today,
  a dashed circle for a faded task.
- On an area or project page those tasks sat wherever the manual order put
  them. To bring Today work up and push faded work down, the user had to
  drag rows by hand. mz wants the order to follow from the state, with no
  sorting by hand.

## Decision

1. **Three bands, in this order:** tasks on Today, the rest, faded tasks.
   A faded task is in the Faded band, also when it is on Today.
2. **Where:** every list that shows such tasks: area pages, project pages,
   Anytime and Starred. Today, Upcoming, Repeating, Review and the Logbook
   keep their own order.
3. **Bands always win.** The manual order, or the Sort By choice, applies
   inside each band. A drag reorders a task only inside its band; it never
   adds a task to Today or takes it off.
4. **Inside each group.** On a project page the bands apply inside each
   section and inside the tasks above the first section. Sections keep
   their order. The same holds for every other grouped list.
5. **Order only.** No headers, lines or gaps between bands. The sun and the
   faded mark in the box say why a task sits where it does.
6. **One rule, in the core.** `band_tasks` in `septena-core` (`sort.rs`,
   `invoke_json("bandTasks")`), with vectors in
   `registry/conformance/list-sort.json` `bands`. The host passes one group
   in its shown order with `onToday` (the core's `isOnToday`) and `faded`
   (`fadedAt` set). Shells never re-implement it.

## Consequences

- A task that goes on Today rises to the top of its group at once; a task
  that fades sinks to the bottom. The stored positions do not change, so
  the manual order comes back when the state goes away.
- The shells need the core release that has `bandTasks` (1.5.0).
