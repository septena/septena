# ADR 0095 — Lean settings: a switch needs two real groups who want opposite things

- **Status:** Accepted
- **Date:** 2026-12-16
- **Owner:** mz ("go lean")
- **Issues:** #1790 (drop the retired synced keys)

## Context

Settings had grown to 49 keys and 18 pages. About 35 of them were things a
person could change. Restrained task apps carry about 10 to 15. Each switch
costs a choice before trust, a code path on every platform, and drift: four
switches had already stopped matching across platforms (title lines on 4
platforms, sidebar counts on 4, the overdue badge on the Mac only).

Septena's power layer is the agent and the notes (Personal Brief, area and
project notes, smart lists, MCP), not global toggles (ADR 0094).

## Decision

1. **The rule.** A setting ships only when two real groups of people want
   opposite behavior. Otherwise pick the default and ship it.
2. **Cut to fixed behavior (2026-12-16):**

   | Setting | Now |
   |---|---|
   | Show completed tasks (Today) | Always shown |
   | Show faded tasks (projects, areas) | Always shown |
   | Fade inactive tasks (`tasksShowAging`, synced) | Always on: the fade is part of the product (ADR 0070) |
   | Show weekly reflection (`showReflectionStats`, synced) | Always shown |
   | Sidebar counts and View ▸ Show Sidebar Counts | Always shown |
   | Title lines | Two lines on every platform |
   | Completion animations | Always on; the system Reduce Motion is the one switch |
   | Inbox zero animation | Always on; the system Reduce Motion is the one switch |
   | Overdue Dock badge (Mac only) | Removed; no app icon badge on any platform |

3. **Wire compatibility.** The two synced keys stay in `registry/settings.json`
   (`ui: false`) and in the backend's `SETTING_VALUES`: the push validator
   refuses unknown keys, so an older client that still pushes them would lose
   its whole push. No client reads them. #1790 removes them later.

## Consequences

- A person who had turned fading off now sees inactive tasks fade and move to
  Review. That is the intended product.
- Settings ▸ General keeps grouping, filing suggestions and the Lists page;
  Appearance keeps accent, mode, texture and text size.
- New settings PRs cite this ADR's rule in the description.
