# Platform Differences

Status: **current**. Canonical status per capability lives in
[`registry/capabilities.json`](../registry/capabilities.json) (rendered into
[`FEATURES.md`](../FEATURES.md)). This document explains every deliberate `no`
(`not_applicable`) cell and intentional OS adaptation across Septena's eight
surfaces: **iPhone** (`ios`), **iPad** (`ipad`), **Mac** (`mac`), **Web**
(`web`), **Android** (`android`), **Windows** (`windows`), **Linux**
(`linux`), and **Watch** (`watch`).

> A `planned` or `partial` cell is a build gap tracked by an open issue in
> `refs` (`AGENTS.md`, "A temporary gap is not a product fact"). Only `no`
> (`not_applicable`) cells and native OS idioms listed here are deliberate
> platform differences.

---

## 1. Deliberate `no` (`not_applicable`) cells

### Apple Watch (`watchos` / `watch`)

Watch's surface job is: *"Look at Today and check off a task from the wrist.
Nothing else."* (`docs/WATCH.md`). `SeptenaWatch` is a thin REST client backed
by `backend/src/api/tasksRest.ts` and `WatchConnectivity` from the paired
iPhone; it compiles no local task database.

- **`watch.app` is `ships` only on `watchos` and `no` on all seven other
  surfaces** because it is the watchOS companion binary.
- **Watch Review** shows questions and finished work. Monitoring groups stay on larger screens.
- **Full-app workflows are `no` on `watchos`** by design, to keep the wrist UI
  glanceable and battery-safe:
  - **Lists & structure:** `review.waiting`, `review.tracked`,
    `lists.agent`, `lists.upcoming`, `lists.anytime`, `lists.sort`,
    `lists.repeating`, `lists.logbook`, `lists.faded`, `lists.starred`,
    `lists.recently-deleted`, `places.areas`, `places.projects`,
    `places.sections`, `places.checklists`.
  - **Rich task editing & lifecycle:** `task.when-deadline`, `task.repeat`,
    `task.notes`, `task.attachments`, `task.references`, `task.history`,
    `task.provenance`, `task.aging`, `task.checklists`, `task.tags`,
    `task.share`, `task.alerts`, `task.times`, `fade.sweep`.
  - **Capture, sharing & editing:** `capture.quick-add`, `sharing.projects`,
    `capture.share-target`, `capture.quick-entry`, `edit.filing-suggestion`,
    `edit.undo`, `edit.multi-select`, `find.quick-find`.
  - **Desktop, AI, agents & onboarding:** `mac.keyboard`, `mac.updates`,
    `ai.discuss`, `ai.reach-dial`, `agents.connector`, `agents.context`,
    `agents.sources`, `agents.stop-pause`, `agents.list`,
    `onboarding.first-run`.
  - **Account & sign-in:** `account.local-mode`, `account.delete`,
    `account.avatar`, `account.devices`, `account.plans`, `account.sign-in-apple`, `account.sign-in-google`,
    `account.sign-in-microsoft`, `account.sign-in-email`,
    `account.sign-in-device` (the Watch receives a rotated device session from
    the paired iPhone via `Septena/App/WatchBridge.swift`).
  - **Calendar, import/export, system & appearance:** `calendar.events`,
    `calendar.feed`, `import.reminders`, `sync.reminders`, `import.things`,
    `import.todoist`, `data.import-export`, `data.open-formats`,
    `system.shortcuts`, `system.spotlight`, `widgets.tasks`, `widgets.do`,
    `settings.display`, `support.contact`, `appearance.accents`,
    `appearance.textures`, `appearance.mode`, `appearance.text-size`.

### Capture surfaces

| Capability | Ships / Planned | `no` (`not_applicable`) | Why |
|---|---|---|---|
| `capture.quick-add` (Quick Add sheet) | `ios`, `ipad`, `web`, `android` | `mac`, `windows`, `linux`, `watch` | Phone, tablet, and browser screens use a modal Quick Add sheet. Desktop OSes capture inline inside the open list or via the global Quick Entry panel; Watch uses a single-tap dictation/Scribble `TextFieldLink`. |
| `capture.quick-entry` (Quick Entry global panel) | `mac` (ships), `windows`, `linux` (planned) | `ios`, `ipad`, `web`, `android`, `watch` | Global hotkey-triggered floating panel requires desktop windowing and OS-wide shortcut registration, which mobile OSes and browsers do not allow. |
| `capture.share-target` (Share into Inbox) | `ios`, `ipad`, `web`, `android` (ships), `windows`, `linux` (planned) | `mac`, `watch` | Mobile (`ShareExtension`, Android `ACTION_SEND`) and Web Share Target expose an OS share-sheet destination. On Mac, Quick Entry and drag-and-drop fill this role; Watch has no system share sheet. |

### Task rows

| Capability | Ships / Planned | `no` (`not_applicable`) | Why |
|---|---|---|---|
| `edit.swipe-actions` (Swipe a task to select or delete it) | `ios`, `ipad`, `mac`, `android`, `watch` (ships), `windows`, `linux` (planned) | `web` | ADR 0083 bans hand-built swipes, and a browser has no native swipe container. On the web, Select and Delete are in the row menu and on the keyboard (decided 2026-12-09, #1382 closed). |

### Keyboard & desktop updates

| Capability | Ships / Planned | `no` (`not_applicable`) | Why |
|---|---|---|---|
| `mac.keyboard` (Keyboard-first shortcuts) | `ipad`, `mac`, `web`, `android`, `windows`, `linux` (ships) | `ios`, `watch` | iPhone uses a touch-first single navigation stack with no hardware-keyboard focus model; Watch has no keyboard. |
| `mac.updates` (In-app updates / Sparkle) | `mac` (ships on Developer ID), `windows`, `linux` (planned) | `ios`, `ipad`, `web`, `android`, `watch` | Web updates on reload; iOS, iPadOS, watchOS, Android, and Mac App Store builds update through their OS stores. Only direct desktop downloads self-update in-app (`Septena/App/SeptenaUpdater.swift`). |

### Widgets & system search

| Capability | Ships / Planned | `no` (`not_applicable`) | Why |
|---|---|---|---|
| `widgets.tasks`, `widgets.do` | `ios`, `ipad`, `mac`, `android` (ships), `windows`, `linux` (planned) | `web`, `watch` | Browsers have no OS widget host. Watch renders Today via its complication (`SeptenaWatchComplication`), not list/Do home-screen widgets. |
| `widgets.controls`, `widgets.quickAdd` | `ios`, `ipad`, `mac`, `android` (ships), `windows`, `linux`, `watch` (planned) | `web` | Browsers lack OS control-center / home-screen widget surfaces. |
| `system.spotlight` (System search) | `ios`, `ipad`, `mac`, `android` (ships), `windows`, `linux` (planned) | `web`, `watch` | Web apps cannot index into a local OS launcher database (`SeptenaCore/SeptenaSpotlight.swift`, `android/app/src/main/kotlin/app/septena/android/search/`); Watch relies on the paired iPhone's index. |
| `sharing.app-links` (Invite links open the app) | `ios`, `ipad`, `mac`, `android` (ships), `windows`, `linux` (planned) | `web`, `watch` | On the web the invite link already opens the join page in the browser, so there is no app to hand it to. The watch has no Join. |
| `system.secure-sign-in` (Sign-in in the system's secure store) | `ios`, `ipad`, `mac`, `watch`, `android`, `windows`, `linux` (ships) | `web` | A browser has no app-owned secure store; the web app's session is the browser's own. |
| `system.freedesktop` (Freedesktop desktop entry) | `linux` (ships) | `ios`, `ipad`, `mac`, `web`, `android`, `windows`, `watch` | The desktop entry, `xdg-mime`, `xdg-open` and the XDG base folders are freedesktop.org standards that only Linux desktops use. The other OSes register an app, its links and its folders through their own bundle or manifest. |

### Apple-ecosystem-only integrations

| Capability | Ships / Partial | `no` (`not_applicable`) | Why |
|---|---|---|---|
| `import.reminders` (Apple Reminders into Inbox) | `ios`, `ipad`, `mac` (ships) | `web`, `android`, `windows`, `linux`, `watch` | Reads the local `EventKit` Reminders database (`SeptenaCore/RemindersBridge.swift`), which only exists on Apple OSes. |
| `sync.reminders` (Two-way sync with Apple Reminders) | `ios`, `ipad`, `mac` (partial) | `web`, `android`, `windows`, `linux`, `watch` | Built on Apple `EventKit` (`SeptenaCore/RemindersSync.swift`); non-Apple platforms have no local EventKit store. |
| `import.things` (One-time Things import) | `ios`, `ipad`, `mac` (ships) | `web`, `android`, `windows`, `linux`, `watch` | Reads the local Things SQLite store / `.things` package (`SeptenaCore/ThingsImport/`), which exists only on Apple devices. |
| `system.shortcuts` (Siri and Shortcuts actions) | `ios`, `ipad`, `mac` (ships) | `web`, `android`, `windows`, `linux`, `watch` | Implemented with Apple `AppIntents` (`SeptenaCore/SeptenaAppIntents.swift`), an Apple-OS framework. |

---

## 2. Intentional OS adaptations

Capabilities marked `ships` across platforms still adapt their presentation and
OS plumbing to match native platform conventions:

### Keyboard modifiers (`primary` = Command vs Ctrl)

`registry/actions.json` specifies shortcuts with the platform-neutral
`"primary"` modifier:

- **Apple (`mac`, `ipad`):** `"primary"` binds to Command (`⌘`).
- **Windows, Linux, Android:** `"primary"` binds to `Ctrl`.
- **Web:** `"primary"` resolves to `⌘` on Apple hosts and `Ctrl` on Windows and
  Linux hosts.

### Windowing and navigation

- **iPhone (`ios`):** Single navigation stack with no tab bar (ADR 0024); modal
  sheets for Quick Add and task detail.
- **iPad (`ipad`):** `NavigationSplitView` sidebar + detail; row-level
  keyboard shortcuts use gated hidden buttons to avoid UIKit split-view
  `focusedSceneValue` crashes (`AGENTS.md`, "Known traps").
- **Mac (`mac`):** Native AppKit shell (`NSSplitViewController`, `NSTableView`,
  `KitHostingWindow`, inspector pane, popovers, menu bar commands, and global
  Quick Entry panel in `Septena/App/SeptenaKitQuickEntry.swift`).
- **Web, Windows, Linux:** Persistent sidebar + detail workspace (`web/src/`,
  `desktop/src/`). Linux sets WM class and XDG directories (`LinuxWindowClass`,
  `XdgDesktopPaths`).
- **Android (`android`):** Material 3 navigation adapting between compact phone
  stack and tablet panes.

### Secret and session vaults

Each platform stores rotating refresh tokens and device secrets in the OS's
native credential store rather than inventing a custom file encryption format:

- **Apple (`ios`, `ipad`, `mac`, `watch`):** Data Protection Keychain
  (`SeptenaCore/KeychainStore.swift`; `synchronizable: false` for rotating
  refresh tokens, `accessGroup` for widgets).
- **Android (`android`):** `AndroidKeyStore` (`KeystoreSealer.kt`,
  `SupportKeyStore.kt`).
- **Windows (`windows`):** Windows DPAPI (`DpapiSecretVault` in
  `desktop/src/main/kotlin/app/septena/desktop/platform/windows/WindowsDesktopHost.kt`).
- **Linux (`linux`):** freedesktop Secret Service / `libsecret` (`LibsecretVault`
  in `desktop/src/main/kotlin/app/septena/desktop/platform/linux/LinuxDesktopHost.kt`).
- **Web (`web`):** Origin-scoped browser storage (HttpOnly session cookie +
  IndexedDB).

### Task-row swipes vs pointer and context menus (ADR 0083)

- **Touch list containers (`ios`, `ipad`, `android`, `watch`):** Use the
  platform's native swipe container (`SwiftUI .swipeActions` on Apple, Material 3
  `SwipeToDismissBox` on Android) driven by `registry/actions.json`
  `swipeActions` (leading = Select, trailing = Delete; Watch maps swipe to
  Complete / Tomorrow / Untoday). Hand-rolled pan/drag swipes are banned.
- **Desktop pointer surfaces (`mac`, `web`, `windows`, `linux`):** Rely on
  hover/selection states, right-click context menus (`RegistryMenuResolver`),
  and keyboard shortcuts rather than touch-drag swipes.

### Sign-in method presentation and ordering

`registry/sign-in.json` defines one canonical sign-in list with intentional
per-OS differences:

- **Method order:** Android places Google first (`google, apple, microsoft,
  email, device`); all other platforms place Apple first.
- **Apple Sign-In flow:** Native on `ios`, `ipad`, and the Mac App Store build;
  web OAuth redirect in the system browser sheet on `web`, `android`, `windows`,
  `linux`, and the Developer ID Mac build (which lacks the Sign in with Apple
  entitlement).

### Haptics

`docs/HAPTICS_SPEC.md` defines one semantic vocabulary (`press`, `selection`,
`commit`, `threshold`, `success`, `warning`):

- **iPhone & Watch:** CoreHaptics / UIKit / WatchKit feedback (`SeptenaCore/Haptics.swift`).
- **Android:** Platform haptic feedback (`android/ui/src/commonMain/kotlin/app/septena/ui/TaskHaptics.kt`).
- **Mac:** Trackpad haptics (`Septena/App/SeptenaKitHaptics.swift`) only at pointer
  gestures (drag snap, drop, checkbox click).
- **Web, Windows, Linux:** No haptic actuator; verbs are no-ops.
