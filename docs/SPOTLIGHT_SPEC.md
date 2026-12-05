---
verified: 2026-11-30
owns:
  - registry/rules.json
  - SeptenaCore/SeptenaSpotlight.swift
---

# Spotlight and Siri for Septena

Status: building (2026-11-30). Supersedes
[SPOTLIGHT_READABILITY_PLAN.md](SPOTLIGHT_READABILITY_PLAN.md), which was
written for Septena Life.

## 1. Goal

Find a task, project or area in system search and open it. Run the common
task actions from Spotlight, Siri and Shortcuts. Use every public Apple API
that fits a task app.

## 2. Decisions (mz, 2026-11-30)

| Question | Decision |
|---|---|
| What text enters the index | Title, notes, checklist steps, tags, project and area names. Never task conversations or project and area briefs. |
| Completed and cancelled items | Only those finished in the last `spotlightCompletedDays` days (`registry/rules.json`). |
| Default | On. One switch in Settings ▸ Siri & Shortcuts turns it off and empties the index. |

*(default)* The switch is per device (`spotlightEnabled`), because each
system keeps its own index.

## 3. Index

- Code: `SeptenaCore/SeptenaSpotlight.swift`.
- Entities conform to `IndexedEntity`. The named index is `septena.tasks`.
- The indexer observes the change notifications and writes the difference.
  No mutator calls it. A change from sync indexes like a local change.
- A manifest in Application Support holds one fingerprint per entry. A
  delete made while the app was closed leaves the index at the next launch.
- A failed store read changes nothing.
- Sign-out, account switch and account deletion empty the index.
- macOS 27 and iOS 27 can ask for a rebuild (`IndexedEntityQuery`). The code
  compiles only with Xcode 27 (`#if compiler(>=6.4)`): CI and the release
  machine run an older Xcode. Every other OS 27 API in §6 needs the same.

The index updates only while the app runs.

## 4. Actions

Code: `SeptenaAppIntents.swift` and `SeptenaItemIntents.swift`.

| Action | Note |
|---|---|
| Open Task, Open Project, Open Area | `OpenIntent`. A search result runs these. |
| Add Task, Complete Task, Show Today | |
| Open Task Conversation, Assign Task to Claude | |
| Move Task to Today, Schedule Task | `TaskMutator.apply(TaskDateAction)` |
| Move Task to Project, Add Checklist Step | |
| Do Task, Stop Doing | `DoStore` |

## 5. Platforms

iPhone, iPad and Mac share this code. Android, Windows and Linux are #1014.

## 6. Not built yet (#1015)

- `AppSchema.reminders` (OS 27): reminder = task, list = project, section =
  heading, group = area. Check each required property against the model.
- On-screen awareness: `NSUserActivity.appEntityIdentifier`,
  `NSTableViewAppIntentsDataSource`, notification identifiers,
  `Transferable`.
- `system.searchInApp`, `IntentValueQuery`.
- `SetFocusFilterIntent`, Control Center controls, Services menu.
- `SnippetIntent`, `UndoableIntent`, `PredictableIntent`, donations.
- A Core Spotlight index extension, to rebuild while the app is closed.
- Review accept and send back, create project.

## 7. Test by hand

Siri and Spotlight work only on a signed, installed build.
