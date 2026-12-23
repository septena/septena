---
verified: 2026-12-23
owns:
  - web/src/lib/taskPage.ts
---

# Task disclosure

Status: ships on every platform (web 2026-12-04, #1287; Apple, Android and
Windows #1286 after mz approved web). Decided with mz on 2026-12-04.

This spec sets what the task surfaces show at once and what they hide. It
changes two specs: the attribute row of `docs/TASK_PAGE_SPEC.md` and the flat
menu rule of `docs/TASK_ROW_MENU_SPEC.md`.

## The rule

- **The quick editor (row tap) is for quick edits.** It shows only the
  attributes that have a value. A short row of add icons and a ⋯ menu give
  the rest.
- **The page is for finding things.** It lists every attribute as a row, also
  the empty ones. This is how a person finds what the quick editor hides.
- **The row menu is for triage.** Its first level holds the actions used on
  many tasks. Attribute setters and rare actions go in submenus.

The registry holds the tiers. The shells draw them.

## 1. Inline tiers (`surfaces.json` `taskAttributes[].inline`)

| Tier | Meaning | Attributes |
|---|---|---|
| `field` | Always drawn as its own field | Notes |
| `icon` | An add icon in the quick editor (at most four) | When, Tags, Checklist, Discuss |
| `folded` | A row inside the picker named by `foldsInto` | Deadline, Remind, Repeat (into When) |
| `more` | An item of the quick editor's ⋯ menu | Paste, Star, List, Attachments |
| `page` | On the page only | History |

Rules:

1. A set attribute shows as a value pill, whatever its tier. A pill with no
   value never shows. One exception: on the page of an area or project, the
   list pill hides while it names that page (#1859). It shows again when the
   task goes to another list, and Move… in ⋯ changes the list.
2. The When pill sums up the time group: the When day (or Today) and time,
   the deadline flag and date (red when due), a bell for a reminder and the
   repeat mark. A tap opens the When picker.
3. The icons stay in the same place, set or not.
4. The ⋯ menu groups like the row menu (§4), from `actions.json`
   `contextMenus["task.editorMore"]`: Move… and Waiting On…, Assign To ▸,
   Set ▸ (the row menu's Set ▸), then Open and More ▸ (the attributes no
   action opens, such as Attachments, then the row menu's More ▸), then
   Cancel and Delete. `gen-registries.mjs` checks that Set ▸ matches the row
   menu, that More ▸ holds the row menu's More ▸, and that every folded and
   `more` attribute is reachable.
5. Star moves out of the quick editor's header. A starred task shows a filled
   star pill.

`gen-registries.mjs` checks: every attribute has a tier, `foldsInto` exists
exactly on `folded` attributes and names an `icon` attribute, and there are
at most four `icon` attributes.

## 2. Blocks (`taskPage.blocks[].inlineWhenSet`)

Checklist, attachments and references carry `inlineWhenSet`. At the inline
depth such a block shows only when it has content, or when the person opened
it (the Checklist icon, Attachments in ⋯, Add Reference in the row menu). The
page always shows it. The conversation keeps `inlineWhenStarted`; the Discuss
icon opens it too.

## 3. The When picker

Deadline and Remind fold into When. The picker gets one row for each folded
attribute that has no `taskDateBoard` row of its own (Repeat already has
one). The rows close the refine group, before Clear.

- Deadline: the row shows the deadline. Activating it turns the picker into
  the Deadline picker.
- Remind: the row shows the reminder. Activating it opens the reminder
  control under the quick editor's bar.

The shortcuts (⇧⌘D for Deadline, ⌥⌘R for Reminder) keep their own pickers.

## 4. The row menu (`actions.json` `contextMenus["task.row"]`)

| Group | Rows |
|---|---|
| Review (conditional) | Accept, Send Back…, Got It Back, the filing suggestion |
| Triage | Do, When…, Move ▸, Assign To ▸ (shared projects only), Set ▸ |
| Set ▸ | Deadline…, Reminder…, Repeat…, Tags…, Star |
| Open | Open |
| More ▸ | Add Reference…, Duplicate, Share…, Select |
| Close | Complete (two or more tasks only) |
| Destructive | Delete |

Assign To stays a top item: it lists people, and it shows only in shared
projects. A shell shows an action only where it has a handler, and hides a
submenu that resolves empty.

Web shipped this tree first as `task.rowGrouped`. With #1286 every platform
renders it, so it is `task.row` and the flat tree is gone.

## 5. Web (2026-12-04)

- `web/src/lib/taskPage.ts`: `inlineTier`, `inlineAttributes`,
  `foldedAttributes`, and the `shownKinds` argument of `taskPageBlocks`.
- `TaskRowItem.tsx`: the inline bar, the ⋯ menu, the When picker with folded
  rows, page attribute rows. The quick editor's footer keeps Got It Back and
  Done; the rest moved into ⋯.
- `DateBoard.tsx`: `folded` rows.
- `SeptenaApp.tsx`: the row menu resolves `task.row`. Set ▸ Reminder,
  Repeat and Tags, and More ▸ Add Reference open the quick editor at that
  control.
- Web has no Do and no Select yet, so the web menu leaves them out.

## 6. Apple, Android and Windows (#1286)

The generated Swift (`RegistrySurfaces.inlineAttributes`, `foldedAttributes`,
`taskPageBlocks(shownKinds:)`) and the Kotlin catalog
(`RegistryCatalog.inlineAttributes`, `foldedAttributes`,
`taskPageBlocks(shownKinds =)`) carry the same rules as web. Each shell draws
the quick editor, the folded When picker rows, the page rows and the grouped
row menu from them.

## 7. Sidebar menus (`sidebar.area`, `sidebar.project`)

The list menus follow the same shape as the task menu: create, then edit,
then arrange, then state, then delete. Move Up, Move Down and Move… sit
under one Move ▸, so the top level has no three "Move" items.

- Area: New Project in Area · — · Rename · Change Emoji… · Move ▸ (Move Up,
  Move Down) · — · Delete Area
- Project: Rename · Move ▸ (Move Up, Move Down, —, Move…) · Share Project… ·
  Use as Checklist · — · Mark Done · Cancel Project · — · Delete Project

Every platform renders the tree from the registry, including Move Up and
Move Down: dragging is not the only way to reorder (keyboard and
VoiceOver, `docs/DRAG_AND_DROP.md` item 7). Move Up and Move Down are
disabled or hidden at either end of the list.
