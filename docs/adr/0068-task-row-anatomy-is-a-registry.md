# 0068. The task row anatomy is a registry

- Status: accepted (2026-11-29)
- Date: 2026-11-29
- Deciders: mz
- Amends: [TASK_ROW_LANGUAGE_SPEC.md](../TASK_ROW_LANGUAGE_SPEC.md) §1
  (principles 1 and 3), [DesignSpec.md](../DesignSpec.md) §2 (mono rule)
- Follows: [ADR 0028](0028-registry-owns-vocabulary-platforms-own-interaction.md) pattern,
  [ADR 0029](0029-one-task-page-two-depths.md) (`taskPage` blocks)

## Context

- Every shell drew the task row by hand: web `TaskRowItem.tsx`, Apple
  `SeptaskKitRowViews.swift` / `SeptaskKitTaskList.swift`, Android and
  Windows `TaskRowChrome.kt` / `TaskRowMetadata.kt`. Each copy held its own
  trailing order, font face, icon and color. The copies drifted.
- The face rule was unclear in the row. `Tomorrow` showed in mono with a
  flag. A red deadline (`Overdue`, `Today`) showed in sans with no flag.
- The `Today` pill took a whole capsule of the trailing slot on every list
  except Today. mz asked for less text on the row.

## Decision

1. **`surfaces.json` `taskRow` holds the row anatomy.** It lists the marks
   inside the checkbox (`box.marks`) and the trailing items in order
   (`trailing`). Each item names its `form` (plain, pill, glyph, button,
   tag), its `face` (mono, sans), its icon and its color tokens. The
   registry holds order, face, form, icon and color, never geometry
   (ADR 0028). Each shell writes one renderer per item and draws them in
   registry order. `gen-registries.mjs --check` validates the icons, the
   colors and the closed sets.
2. **The face rule.** A date, a time or a count is mono. A word that names a
   state (Faded, Waiting on, Accept) is sans. A red deadline is still a
   date: mono, with its flag icon. Only the color changes to `overdueRed`.
3. **Today is a sun in the box.** On every list except Today, a task that is
   on Today shows a small sun inside its empty checkbox, in `todayAccent`.
   The `Today` pill is gone. The box tap still completes the task. This
   overrides TASK_ROW_LANGUAGE_SPEC §1 principles 1 and 3 for this one mark:
   the box carries readiness by form and Today by one glyph. A done,
   cancelled or proposal (dashed) box shows no sun.
4. **One copy per concept.** A shell may not add a trailing item that is not
   in the registry. A new item starts as a registry entry.

5. **The box is a closed list too (amended 2026-12-01).** `box.forms`
   (open, proposal, done) and `box.dot` (unread) join `box.marks`. A row,
   its checkbox or an orb tile draws only these parts: no extra ring, dot,
   word, pill, tint, fill or looping animation. A cancelled task keeps the
   open box. The amendment followed a Mac-only amber ring for fresh agent
   tasks that no other platform drew and no entry named.
   `scripts/lint-row-anatomy.mjs` (run from `lint-design.sh`) checks that
   each renderer tags every part it draws (`row-mark: <id>`), that no tag
   names an unknown part, that removed marks stay removed, and that
   renderer files use token colors. Parts a platform does not draw yet are
   gaps in `scripts/row-anatomy.json`, each with its issue. The site and
   the orb run the same script with their own config.

## Consequences

- A new row item, a changed order or a changed face is one registry edit
  plus one renderer per shell.
- The `when` of each item stays in the shells for now. Most conditions
  already come from core membership (`isOnToday`, `deadlineRed`). Moving
  the visibility rules into `septena-core` with a conformance file is the
  next step (#981).
