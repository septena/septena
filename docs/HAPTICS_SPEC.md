---
verified: 2026-12-01
owns:
  - SeptenaCore/Haptics.swift
  - registry/tokens.json
  - Septena/App/SeptenaKitHaptics.swift
  - SeptenaWatch/WatchStore.swift
  - scripts/lint-design.sh
---

# Haptics

Status: **building** (H1–H4 landed 2026-11-23; H5 open). Rests on no ADR.

How Septena uses haptics on iPhone, iPad, Mac and Apple Watch: one
vocabulary of meanings, one place that maps a meaning to a feel, and the
current Apple API for each platform.

## 1. Why this spec exists

An audit on 2026-11-23 found:

- 140 imperative call sites through `SeptenaCore/Haptics.swift`. 96 of them
  played `tick()`, a medium impact, for every kind of event: menu picks,
  navigation, renames, saves. A completion, a selection and a write felt the
  same.
- Generators were built with the view-less initializers, which the iOS SDK
  marks "to be deprecated" in favour of `init(view:)` (iOS 17.5).
- No use of SwiftUI's `.sensoryFeedback`, which has been the declarative API
  since iOS 17 and gained `.selection(.on/.off)`, `.press(_:)` and
  `.release(_:)` in iOS 26.
- The CoreHaptics engine ran with audio support and never shut down. Its
  reset handler restarted a dead engine instead of rebuilding it.
- `Haptics.aiGeneration()` had no caller.

**What the iOS 27.2 SDK adds.** Checked against the headers of Xcode's
iPhoneOS27.2 SDK: nothing new for haptics since iOS 26. The newest API is the
iOS 26 `SensoryFeedback` additions above, and the iOS 17.5 view-anchored
UIKit generators (`init(view:)`, `impactOccurred(at:)`,
`UICanvasFeedbackGenerator`). The deployment target is 26.0, so all of it is
available with no `#available` checks.

## 2. The vocabulary

Pick the verb by what the gesture **means**. The feel is decided once, in
`Haptics.swift`.

| Verb | Meaning | Examples | iOS feel |
|---|---|---|---|
| `press()` | A touch that starts something | Lift a drag, open the composer, open a When or Move sheet, Magic Plus | soft impact |
| `selection()` | Choose among options; move between targets | Picker row, calendar day, fold or unfold a section, drag over a new drop target, touch-select a row, navigation | selection |
| `commit()` | A write landed | Rename, schedule, move, reorder, star, add, copy, duplicate, restore, reply | light impact |
| `threshold()` | A gesture crossed its commit point | Pull-to-add armed, spring-load fired | medium impact |
| `success()` | Something finished | Project done, review accepted, task completed from a menu, the planned length of a Do | success notification |
| `warning()` | A destructive or cancelling write | Delete, delete permanently, cancel, let faded tasks go, clear the logbook | warning notification |
| `play(_:)` | A composed pattern | Task completion (`taskDone`, `taskDoneToday`), clearing Today (`dayCleared`), emptying the Inbox (`inboxCleared`), the two live moments (`proposalArrived`, `ghostCheck`, §3.1) | CoreHaptics |

`Haptics.projectStatusChanged(to:)` maps a project status to `success`,
`warning` or `commit`, so the sidebar and the project page cannot disagree.

Rules:

1. **Meaning, not strength.** Never choose a verb because it "feels right
   here". If no verb fits, the gesture probably needs no haptic.
2. **Clearing a value is a `commit`, not a `warning`.** Clearing a date or a
   reminder destroys nothing.
3. **Accepting an agent proposal is a `commit`** (it files the task on
   Today). Accepting a *review* completes the task, so it is a `success`.
4. **Draft edits are a `selection`.** Starring a draft, picking a duration
   preset or applying a parsed token changes the composer, not the store.
5. **Opening a sheet is a `press`.** Its write plays its own `commit` later.

## 3. Declarative or imperative

- **Local view state** (a filter chip, a toolbar toggle) uses SwiftUI's
  `.sensoryFeedback(_:trigger:)` on the view, with the same meaning table.
  Binary toggles use the iOS 26 `.selection(.on)` / `.selection(.off)`.
  Implemented: the tag/star filter bar in `TaskListView` and
  `StarFilterToolbarButton`.
- **Task data never drives `.sensoryFeedback`.** Sync, undo and the watch
  change task data too. The phone must not buzz for a write the user did not
  make. Writes play an imperative verb at the user gesture, the same rule as
  undo (`AGENTS.md`, "Undo is ONE shared stack").
- **Everything else** calls a `Haptics` verb at the gesture.

### 3.1 The exception: live moments

mz, 2026-12-01: the app feels alive when it answers what happens
elsewhere. Four moments that the user did not make play a haptic on phones
and tablets. Every other write the user did not make stays silent.

| Moment | When | Pattern |
|---|---|---|
| A proposal drops in | An agent proposal lands in the Inbox band on Today | `proposalArrived`: a soft double tap, lighter than `taskDone` |
| A ghost check | A row on screen was checked off on another device and checks itself | `ghostCheck`: a faint echo of `taskDone` |
| An agent replies | A new provider turn lands in the conversation of a row on screen that draws the unread corner dot. The dot pops in: it grows from `dotFromScale` through `dotPeakScale` to rest in `dotPopMs` (`tokens.json` `motion.remoteMoment`) | `agentReplied`: one soft tick |
| An agent hands work back | A row enters Review's Finished work group (`endState = needs_verify`) while the Review list is on screen. The row slides in from the leading edge by `handBackDistance` over `handBackMs` | `handedBack`: one gentle beat |

Rules that keep them light:

1. **Only where the visual plays.** The app is in the foreground, the list
   is on screen, and the row is on screen (a folded Inbox band shows no
   proposal). It is the condition that plays the leave motion
   (`TASK_LEAVE_MOTION_SPEC.md` §5.3).
2. **One haptic per sync batch per kind.** Five proposals in one sync play
   one `proposalArrived`. Five ghost checks play one `ghostCheck`.
   The two agent moments share one haptic per batch: a hand-back usually
   carries a reply, so `handedBack` wins over `agentReplied`.
3. **Never on a list's first read** (cold launch, a list switch, a return
   from the background).
4. **A cancel is not a ghost check.** A row cancelled elsewhere settles
   silently.
5. **Settings.** Septena has no in-app haptics setting (§7). The system
   setting applies: iOS System Haptics, Android touch feedback. Reduce
   Motion does not silence them; a haptic is not motion, the same as
   `inboxCleared`.
6. **Reduce Motion stills the motion, not the haptic.** Under Reduce Motion
   the corner dot and the handed-back row appear at rest, with no pop and
   no slide. The Mac and the web play the same motion with no haptic.

Both moments are still not `.sensoryFeedback`: the list plays them through
`Haptics.play` (iOS, `TaskListView.playLiveMomentHaptics`) and
`SeptenaHaptics.play` (Android, the view model's live cues, played only
while the screen is resumed). The Mac, Windows and the web have no phone
haptics, so nothing plays there.

## 4. Platforms

**One registry for every phone and tablet (2026-11-29).** `registry/tokens.json`
`haptics` holds the vocabulary and the composed patterns. `haptics.events`
names the six verbs and the feel each plays on iOS, Android and the Mac
trackpad.
`haptics.patterns` holds the beats of the four completion moments and the two
live moments (§3.1), and the verb a device without composed haptics plays
instead. The generator emits
`RegistryTokens.HapticPatterns` (Swift, played through
`Haptics.play(RegistryHapticPattern)`) and `RegistryHaptics` (Kotlin). A
platform never types a beat itself. Change a pattern there and both apps
follow.


- **iOS / iPadOS.** UIKit generators built with `init(view:)` on the key
  window of the foreground-active scene. The bank moves when another window
  becomes key and detaches from the old one. With no foreground window (an
  App Intent in the background) a verb does nothing. iPads without a Taptic
  Engine ignore every call.
- **CoreHaptics** (`play`). `playsHapticsOnly = true` (no audio session
  work), `isAutoShutdownEnabled = true` (the engine powers down when idle).
  A reset or stop drops the cached engine; the next `play` builds a new one.
  Auto-shutdown can delay the first beat after idle; see §6.
- **macOS (2026-12-01).** Trackpad haptics during a pointer gesture only.
  macOS has one haptic API, `NSHapticFeedbackManager`, with three patterns
  (`generic`, `alignment`, `levelChange`). A Force Touch trackpad plays them
  only while a finger touches it. A Magic Mouse, a plain mouse and the
  System Settings ▸ Trackpad switch "Force Click and haptic feedback"
  silence every call. There is no app setting.
  - `haptics.events.*.mac` gives each verb its trackpad feel:
    `selection` → `alignment`, `commit` / `success` / `warning` → `generic`,
    `threshold` → `levelChange`, `press` → none (the trackpad already clicks
    at touch-down). The generator emits `RegistryTokens.MacHapticFeels`.
  - `KitHaptics` (`Septena/App/SeptenaKitHaptics.swift`) is the player: the six
    verbs, each played with `performanceTime: .now`. `KitDropTargetFeel`
    plays one `selection` each time a drag snaps to a new target, never while
    it stays on the same one.
  - The shared `Haptics` verbs stay no-ops on the Mac. They also run from
    menu commands, keyboard shortcuts and App Intents, where no finger is on
    the trackpad. Call `KitHaptics` only at a pointer gesture.
  - Gestures that play today:

    | Gesture | Verb |
    |---|---|
    | Task drag snaps to a new gap in the list (reorder, heading reorder, file into a group or an Upcoming day) | `selection` |
    | File drag snaps onto a task row | `selection` |
    | Task drag highlights a sidebar row (Today, Upcoming, Anytime, an area, a project) | `selection` |
    | Area, project or smart-list drag snaps to a new place in the sidebar | `selection` |
    | Magic Plus drag snaps to a new place in the sidebar | `selection` |
    | File drag enters the attachments well of an open task | `selection` |
    | Any of the drops above lands | `commit` |
    | Pointer click on a task's box completes it | `commit` |

  - Not covered: the Mac shell has no swipe actions on rows and no
    force-click actions. Unchecking a box plays nothing (a correction, as on
    iOS). `.sensoryFeedback` sites are left to SwiftUI's own platform
    mapping.
- **Android.** `SeptenaHaptics` plays the six verbs through
  `View.performHapticFeedback` with the constant `RegistryHaptics.EVENT_FEEDBACK`
  names (a nearer constant on older API levels) and the patterns as
  `VibrationEffect.Composition` primitives, with the pattern's fallback verb
  when the device lacks them. It respects the system touch-feedback setting.
  The view model emits a haptic at the user gesture, never from sync or undo,
  with the two live moments of §3.1 as the one exception.
  Not wired yet: area and project page writes, checklist edits, the Undo tap,
  dialog opens, navigation.
- **watchOS.** `SeptenaWatch/WatchStore.swift` calls
  `WKInterfaceDevice.current().play(_:)`. That is the current watch API, and
  its mapping (`success` for complete and add, `click` for moves and cancel,
  `retry` for undo) matches the table above. No change.

## 5. Enforcement

`scripts/lint-design.sh` rule `haptics-direct-generator` fails the build on
any `UI…FeedbackGenerator` or `CHHapticEngine(` outside
`SeptenaCore/Haptics.swift`, and on any `NSHapticFeedbackManager` outside
`Septena/App/SeptenaKitHaptics.swift`.

## 6. Plan

| Phase | Work | State |
|---|---|---|
| H1 | Rewrite `Haptics.swift`: verbs, window-anchored generators, `@MainActor`, CoreHaptics engine settings, delete `aiGeneration` | done |
| H2 | Remap every call site by meaning (§2) | done |
| H3 | `.sensoryFeedback` for local filter state (§3) | done |
| H4 | Lint rule, this spec, DesignSpec pointer | done |
| H5 | mz tests on iPhone: completion stamp timing after idle (auto-shutdown), the filter on/off feel, commit vs. press vs. threshold. Tune feels in `Haptics.swift` only | open |
| H6 | Mac trackpad haptics: `haptics.events.*.mac`, `KitHaptics`, drag snaps, drops and the box click (§4). mz tests on a Force Touch trackpad | building |

## 7. Open questions

| Question | Default if silent |
|---|---|
| Should navigation (`NavigationState.go`) play anything? System apps do not. | `selection()`, the lightest feel |
| A user setting to turn haptics off in the app? | No. iOS Settings ▸ Sounds & Haptics ▸ System Haptics silences the UIKit verbs; unverified for `play` patterns |
