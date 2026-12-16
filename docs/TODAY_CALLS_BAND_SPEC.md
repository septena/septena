---
verified: 2026-12-15
owns:
  - registry/surfaces.json
  - registry/destinations.json
---

# Today: "Needs your call" band — spec

**Status:** Accepted direction 2026-12-15 ([ADR 0094](adr/0094-personal-brief-and-turn-based-review.md)). Tracks #1747.

## 1. Purpose

In AI-assisted work, clearing live agent questions and accepting or sending back finished work happens *before* Today's work. `Today` stays `#0` so the app opens on a universal surface, while a compact **"Needs your call"** band at the top of `Today` ensures live decisions are never buried behind the sidebar.

## 2. Membership and visibility

- **Includes:** Open tasks in `Review` Zone 1 (`Questions` and `Finished work` — the exact `waitsOnUser` set that drives the `Review` badge).
- **Excludes:** `Waiting`, `Working`, `Queued`, `Stopped`, `Tracked`, `Faded`. Those stay in `Review` only.
- **Hidden when empty:** When `waitsOnUser == 0`, the band renders nothing at all — zero chrome, zero empty card.

## 3. Placement on Today

Top-to-bottom order on `Today`:
1. Notices (action-needed / weekly sweep / rolled-in, governed by `registry/surfaces.json`)
2. **Needs your call** band (when `waitsOnUser > 0`)
3. **Inbox** band (when triage items > 0)
4. Calendar Agenda (when enabled and events exist)
5. Today tasks

## 4. Compact layout and actions

- Header: **`Needs your call`** with count pill, plus a trailing **`Open Review`** button/chevron.
- Cap: Show up to **3 rows** (`Questions` first, then `Finished work`, matching `REVIEW_SPEC.md` sort order). When more than 3 items wait, show a quiet footer row: **`Show all N in Review`**.
- Row behavior: Reuses the canonical `Review` decision-first row (`REVIEW_SPEC.md` §2.1) — tap an option pill to answer, or tap `Accept` / `Send back` inline. Tapping the row opens the task at `review` depth.
- Answering or accepting a row settles it cleanly out of the band; when the last row clears, the band collapses smoothly.

## 5. Registry & platforms

- Add band copy to `registry/surfaces.json` (`todayCallsBand`) so Apple (Mac, iPhone, iPad), Android, and Web share exact titles and empty/overflow labels.
- No separate setting needed initially; disabling or hiding `Review` does not suppress active agent questions unless agents are paused.
