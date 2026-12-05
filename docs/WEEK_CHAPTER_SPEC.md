---
verified: 2026-12-04
owns:
  - registry/rules.json
  - SeptenaCore/TaskFade.swift
  - web/src/lib/fade.ts
  - registry/surfaces.json
  - SeptenaCore/LaunchMigrators.swift
---

# Week chapters: spec

**Status:** accepted (ADR 0070, 2026-11-30). Details marked *(default)* are
agent defaults. They stand until mz overrules them in §10.
**Builds on:** ADR 0006 and `docs/TASK_FADE_SPEC.md` (fade, sweep, stuck
question, done first), ADR 0014 (rollover), ADR 0063 and
`docs/USER_STATS_SPEC.md` (Weekly Reflection #56, Logbook Rhythm #818),
ADR 0069 (bands), `docs/DAILY_REVIEW_SPEC.md`, `docs/REVIEW_SPEC.md`.

## 1. Goal

Septena holds the user's past, present and future, with the week as the
unit:

- **Past:** each week is a chapter in the Logbook: what got done, what the
  user let go, and an optional journal entry in the user's own words.
- **Present:** Today, Do and Review, unchanged.
- **Future:** Someday holds long-range intentions. Fade does not touch them.

The weekly review is the moment that closes a chapter. It happens on the
review day the user picks.

## 2. What exists

- The weekly sweep runs on a constant weekday: `registry/rules.json`
  `fadeSweepWeekday = 1` (Sunday, `1 = Sunday … 7 = Saturday`, as in
  `docs/RECURRENCE_V2_SPEC.md`). Readers: `SeptenaCore/TaskFade.swift`
  (`sweepWeekday`, `mostRecentSweepAnchor`), `web/src/lib/fade.ts`, Android
  `FadeSweepRules`.
- The `weeklySweep` notice (`registry/surfaces.json`, `dismissScope
  accountWeek`) opens the sweep sheet (`TaskFadeSweepSheet.swift`,
  Septena `presentWeeklySweepSheet`, Android `TaskFadeSweep.kt`).
- Weekly Reflection (#56) and Logbook Rhythm (#818) are specified, not
  built. They group weeks Monday to Sunday.
- The legacy `someday` status was merged into Anytime
  (`SeptenaCore/LaunchMigrators.swift`). `registry/destinations.json` keeps
  `someday` as a view alias for `anytime`.
- No entity holds free text about a week.

## 3. Review day

- **Setting.** `reviewDay`: synced, integer `1…7` (`1 = Sunday`), default
  `1`. In `registry/settings.json` and `backend/src/store/columns.ts`.
  Settings shows it as a weekday picker, in the section that holds the fade
  settings *(default)*.
- **It replaces `fadeSweepWeekday`.** The constant leaves
  `registry/rules.json`. Every reader takes the setting.
- **Readers:** the `weeklySweep` notice day, `mostRecentSweepAnchor`, the
  daily review rule "on the weekly day the weekly notice wins"
  (`DAILY_REVIEW_SPEC.md` §3), and every week grouping (§4).
- **Calendar weeks stay separate.** The first weekday of date pickers and
  recurrence weeks (ISO Monday, `RECURRENCE_V2_SPEC.md`) do not read
  `reviewDay`.

## 4. Chapters

- A chapter is the seven days that end on a review day, inclusive.
  With Sunday, a chapter runs Monday to Sunday.
- The core owns the math: `chapter_bounds(day, reviewDay) -> (start, end)`
  in `septena-core`, with vectors in `registry/conformance/chapters.json`.
  The day key is the account's day key (`DayClock` / `homeTimezone`).
- Chapters are computed, never stored. A change of `reviewDay` regroups all
  history.
- The current chapter is the one that holds today. The weekly review on the
  review day closes the current chapter: it is the last day of it.
- `USER_STATS_SPEC.md` week grouping uses `chapter_bounds`, not a fixed
  Monday to Sunday week.

### 4.1 The week mark

One quiet design touch shows where today sits in the chapter. It is
decoration, not a control.

- **Shape.** Seven small dots in a row. The last dot is the review day, so
  the row reads as the chapter, whatever weekday the user picked.
- **Today's dot is slightly different.** All seven dots are one neutral ink
  at low strength. Today's dot is the same size and a little stronger ink.
  Nothing else changes: no fill for past days, no accent color (the accent
  means "selected", `AGENTS.md`), no labels, no count.
- **Time only.** The mark never reads tasks. Completions, faded tasks or a
  quiet day never change it. It is a calendar, not progress (ADR 0063).
- **Where.** The Today page header only, after the title, on the title's
  baseline *(default)*. Not on rows, not in the sidebar, not in widgets.
- **No interaction.** It does not tap, hover or animate. Accessibility label:
  the weekday and "day N of 7" from the registry; it is not announced as a
  button.
- **Sizes and tokens** come from `registry/tokens.json` (one entry), so every
  platform draws the same mark.
- **Rejected: a seven-ray sun** (mz, 2026-11-30, after a preview). The
  Today sun keeps its stock eight rays on every platform. Do not put the
  week into the sun.

## 5. Someday

### 5.1 Data

- `horizon`: `String?` on tasks and projects. `nil` = now, `"someday"` =
  Someday. Unknown values read as `nil`. Wire contract: add to
  `docs/IDENTIFIERS.md` and the MCP tools in the same change.
- A task in a Someday project is Someday. Its own `horizon` does not matter
  while the project is Someday.
- Areas have no horizon.

### 5.2 Rules (in the core)

- A Someday item never fades and is never in the Faded pile. The fade rule
  (`TASK_FADE_SPEC.md` §4) adds: `horizon` is not `someday`, and the project
  is not Someday. The store enforces it, as for deadlines (§4.1).
- A Someday task is not on Today, Upcoming, Anytime, Starred, Next or in any
  count or badge.
- **What brings it back to now** (clears `horizon`, one gesture, on the undo
  stack): a When date, a deadline, a Today pin, or Do. A recurrence rule on a
  Someday task is refused by the picker *(default)*.
- **Move to Someday:** the task and project menus, the sweep (§6), and the
  stuck question (§5.4). It stamps `touchedAt` and resets `deferCount`.

### 5.3 Where it shows

- **A Someday list** in the sidebar, after Anytime *(default)*. It is a
  destination in `registry/destinations.json`. It groups by area and
  project. The `someday → anytime` alias is removed, and the MCP `view`
  value `someday` returns this list.
- **On area and project pages,** Someday tasks show in one collapsed row at
  the end: "N someday". This adds a fourth band to ADR 0069 order: Today,
  the rest, Someday (collapsed), Faded *(default)*. Tapping the row expands
  it in place.
- **A Someday project** shows in the sidebar under its area with a Someday
  mark, after the active projects *(default)*. It does not dim.

### 5.4 Stuck question

`TASK_FADE_SPEC.md` §7, **Not now**: the date picker gains a **Someday**
choice. Picking no date still fades the task, as today.

### 5.5 Monthly look ahead

On the first review day of each calendar month *(default)*, the weekly
review adds a Someday section (§6). Each row has **Now** (clears `horizon`)
and **Let go**. No answer changes nothing. Someday items never expire.

## 6. The weekly review

The weekly review is the sweep sheet, extended. The `weeklySweep` notice
shows on the review day when there are faded tasks, fading projects, a
monthly look ahead, or the journal is on. Order:

1. **Reflection.** Done and let go in this chapter (#56).
2. **Faded.** As `TASK_FADE_SPEC.md` §5. Each row gets **Someday** next to
   **Keep** *(default)*. **Let the rest go** is unchanged.
3. **Fading projects.** As §4.2 of the fade spec. **Someday** is added to
   Keep, Done, Let go *(default)*.
4. **Someday look ahead.** Monthly, §5.5.
5. **Journal.** §7.

Each section shows only when it has content. The notice title and detail
change from "N tasks faded" to a chapter line when the sheet has more than
the Faded section. All copy lives in `registry/surfaces.json` and goes
through the humanizer skill before it ships.

## 7. Journal

### 7.1 Data

New synced entity `chapterNote`, one per account per chapter:

| Field | Type | Meaning |
|---|---|---|
| `id` | `String` | Stable id (`docs/IDENTIFIERS.md`). |
| `day` | `String` (day key) | The last day of the chapter it was written for. |
| `text` | `String` | Plain text or Markdown, at most 20,000 characters *(default)*. |
| `createdAt`, `updatedAt` | stamps | As other entities. |

- A note attaches to the chapter that holds its `day`. After a change of
  `reviewDay`, two notes can fall in one chapter. The Logbook shows both,
  in day order.
- Writes merge as notes do (`mergeText.ts`, revision `base`).
- The data export includes every note. The admin stats never see it
  (ADR 0063).
- Free plan: the journal syncs like every list, on the free account's two
  devices (ADR 0023, ADR 0077). No journal limit.

### 7.2 In the review

- One text field, last in the sheet, with one short prompt line *(copy
  pending the humanizer)*. Empty is fine. It saves as the user types.
- No reminder, no streak, no "you skipped" state. A chapter with no note
  shows nothing about it.
- Setting `weeklyJournal`: synced bool, default `true`. Off hides the field
  in the review and the Logbook. It deletes nothing.

### 7.3 Agents

- Agents do not read the journal *(default)*. Setting `agentsReadJournal`,
  synced bool, default `false`.
- When on, the MCP connector gets one read tool for chapter notes, and the
  user's agent may use them for weekly work. Agents never write a note.

## 8. Logbook by chapter

- The Logbook groups by chapter, newest first. Each chapter header shows the
  chapter dates, the Reflection numbers (#56) and the journal entry, if any.
- The header has **Write** (or **Edit**) for the journal, so the user can
  write about a past week at any time.
- Logbook Rhythm (#818) uses the same chapters.

## 9. Phases

Every phase ships on every platform (iPhone, iPad, Mac AppKit, Android,
web, Windows, Linux) in the same task. Core rules first.

| Phase | Issue | What |
|---|---|---|
| WC0 | #1003 | `reviewDay` setting, `chapter_bounds` in the core, replace `fadeSweepWeekday` in every reader, Settings picker. The week mark (§4.1). |
| WC1 | #1004 | Someday: `horizon` field, core and store rules, Someday list, bands, sweep and stuck-question actions, MCP. |
| WC2 | #1005 | Journal: `chapterNote` entity, store, sync, export, the review field, `weeklyJournal` setting. |
| WC3 | #1006 | Logbook by chapter, with Reflection (#56) and the journal. |
| WC4 | #1007 | Monthly Someday look ahead in the weekly review; `agentsReadJournal` and its MCP read tool. |

WC1 and WC2 need WC0. WC3 needs WC0, WC2 and #56. WC4 needs WC1 and WC2.

## 10. Open questions for mz

| Question | Default |
|---|---|
| Review day default | Sunday (decided by mz) |
| Horizon values | `nil` (now) and `someday` only. No "this season". |
| Someday on projects | Yes. A Someday project makes its tasks Someday. |
| Someday on areas | No |
| Where Someday shows | Sidebar list after Anytime, plus a collapsed row at the end of area and project pages |
| Recurring Someday task | Refused |
| Look ahead frequency | First review day of each calendar month |
| Someday action in the sweep | Yes, next to Keep |
| Journal on by default | Yes, the field shows; writing is optional |
| Journal length limit | 20,000 characters |
| Agents read the journal | Off by default, a setting turns it on |
| Agents write the journal | Never |
| Notice on review day with no faded tasks | Shows when the journal is on |
| Week mark placement | Today page header only |
| Week mark difference | Today's dot in slightly stronger ink; no fill for past days |
