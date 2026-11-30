# 0070. The week is a chapter: a review day, a Someday horizon and a weekly journal

- Status: accepted (2026-11-30)
- Date: 2026-11-30
- Deciders: mz (agent proposed the details, marked *(default)* in the spec)
- Amends: [ADR 0006](0006-tasks-fade-by-default.md) (what fades),
  [ADR 0069](0069-today-first-faded-last.md) (the bands)
- Spec: [WEEK_CHAPTER_SPEC.md](../WEEK_CHAPTER_SPEC.md)

## Context

A task list holds a part of the user's life: what they did (past), what they
do now (present), and what they want to do one day (future). On 2026-11-30
mz asked whether Septena uses this. The answer was no:

- **Present is strong.** Today, Do, the rollover (ADR 0014), the daily
  review and Review hold the current work.
- **Past is cleanup.** The Logbook is a flat list. "Done first" (ADR 0006)
  and the user stats (ADR 0063) count the week, but nothing holds the
  user's own words about it.
- **Future is missing.** Fade (ADR 0006) treats an untouched task as an
  avoided task. A dream ("learn the piano") is untouched for months on
  purpose, so it fades like a chore. The legacy `someday` status was merged
  into Anytime, so no place holds long-range intentions.
- The weekly sweep day is a constant, Sunday
  (`registry/rules.json` `fadeSweepWeekday`). The user cannot change it.
- The name "Septena" comes from seven. The product direction doc lists
  "where the seven comes from in the product" as an open question.

mz decided (2026-11-30):

- The past, present and future layer is 100% in Septena. Septena Life is on
  hold until Septena works on the market.
- Future beats fade: long-range intentions get a place that fade does not
  touch.
- The week is the chapter. The weekly review gets optional journaling. The
  review day is a setting, Sunday by default, any day allowed.

## Decision

1. **The review day is an account setting.** `reviewDay`, synced, one of
   the seven weekdays, default Sunday. It replaces the constant
   `fadeSweepWeekday`. Every weekly rule reads it: the weekly review notice,
   the Faded sweep, the daily-review precedence and the week grouping in the
   Logbook and in the user stats.
2. **A chapter is the week that ends on the review day.** The shared core
   computes chapter bounds from a day and the review day. Shells never
   compute weeks themselves.
3. **A task or a project can have the Someday horizon.** Someday is a field
   (`horizon`), not a status. A Someday item never fades, is in no daily
   list, and shows in a Someday list and at the end of its area or project.
   A date, a deadline or a Today pin brings it back to now. This amends
   ADR 0006: an untouched Someday item is a choice, not avoidance.
4. **The weekly review closes the chapter.** Its order is: what got done and
   let go, the Faded sweep, fading projects, a monthly Someday look ahead,
   and last the journal.
5. **The journal is optional and private.** One free-text entry per
   chapter, written in the weekly review or later from the Logbook. No
   prompt nags, no streak, no reminder. Agents do not read it unless the user
   turns that on. A setting hides the journal field.
6. **The Logbook groups by chapter.** Each chapter shows its done and let-go
   work and its journal entry.

## Consequences

- The "seven" in Septena gets a product meaning: the week is the unit of the
  user's story.
- The legacy `someday` status merge stays. The new Someday is a horizon on
  an open task, so old rows need no migration. The MCP view alias
  `someday → anytime` (`registry/destinations.json`) changes to the real
  Someday view when it ships. An old agent that asks for `someday` gets the
  Someday list, not Anytime.
- A change of review day moves chapter bounds for all history, because
  chapters are computed, not stored. A journal entry keeps the day it was
  written for and attaches to the chapter that holds that day.
- Every platform gets every part in the same task (iPhone, iPad, Mac,
  Android, web, Windows, Linux).
- The journal is a new synced entity. It goes into the data export and the
  wire contract (`docs/IDENTIFIERS.md`). It never goes into admin stats
  (ADR 0063 stays content-free).
