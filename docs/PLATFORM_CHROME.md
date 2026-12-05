# Platform chrome for marketing screens

Status: **draft spec**, 2026-11-23. Owner: mz. Tracking: septena/septena#227
(App Store sets) and septena/site#15 to #20 (one per plan step).

## Why

Every marketing screen of Septena (the website scenes, the press kit, the App
Store and Play Store panels) is drawn by the website's scene builder
(`septena-site/lib/task-ui/model.ts`, `components/task-ui/`), not captured
from a simulator. A drawn screen must look like the OS it claims to be: an
iPhone screen like iOS 27, an Android screen like Android, a Mac window like
macOS. Today the builder draws one iOS-like screen and changes a few details
for Android. This page lists what differs per platform, so each difference is
built once, from one source, and never improvised on a surface.

## Rules

1. **The target OS is data.** `registry/device-frames.json` gives every
   device a `system` block: `os`, `version` (the target release), `icons`
   (which column of `registry/icons.json` that OS's native app build reads;
   the scenes draw the shared registry glyphs on every device, rule 2) and
   `chrome` (the renderer's system chrome id). The renderer reads it. A new
   OS release changes the version there first, then the chrome to match.
2. **Two layers, never mixed.** *System chrome* belongs to the OS: status bar,
   home indicator or gesture bar, window title bar, caption buttons, system
   fonts. *App UI* belongs to Septena: lists, rows, checkboxes, the composer.
   **The app UI is the same on every platform (mz, 2026-12-04).** Septena
   looks the same everywhere: rows, checkboxes, the composer, the add button,
   app glyphs and the app font come from `registry/` and `docs/DesignSpec.md`,
   never from a platform's design kit. Only the system chrome changes per
   device. A marketing screen draws the one app UI inside each device's
   chrome. Where a real app drifts from that look (for example Material list
   items on Android), the app is the bug: fix it to match, or file it.
3. **Copy the OS from its official kit, never from memory.** Each OS below
   names its reference. Exact glyphs, sizes and fonts come from there. This
   page records what to check, not the pixel values.
4. **A platform that has not shipped stays out of store copy** (see
   `docs/APPSTORE-SEPTENA.md`). Its scenes may still appear on the website and
   in the press kit, labelled as planned.
5. **Licences.** SF Symbols and SF Pro may be used to show apps for Apple
   platforms; check Apple's licence before an Apple glyph appears on a
   non-Apple screen. Material Symbols (Apache 2.0) and Roboto (OFL) are free
   to use. Windows caption glyphs come from Segoe Fluent Icons, which ships
   with Windows; draw them from the Fluent System Icons repo (MIT) instead.

## Per platform

Status key: **ok** = drawn and checked against the kit; **approx** = drawn,
not checked against the target release; **missing** = not drawn.

### iPhone: iOS 27

Reference: Apple Design Resources, iOS 27 UI kit; SF Symbols app (latest).

| Element | What iOS draws | Scene builder today | Status |
|---|---|---|---|
| Status bar | Time at the left of the Dynamic Island (no AM/PM), cellular bars, Wi-Fi and battery at the right | Time in SF Pro; cellular, Wi-Fi and a battery with a level fill from `phone-status-glyphs.tsx` (site #16, 2026-12-05) | drawn, waits on kit check |
| Dynamic Island | Pill cutout at the top centre | From `device-frames.json` (`cutout.kind: island`) | ok |
| Home indicator | Thin bar at the bottom centre | 134 × 5 pt, 8 pt above the edge (site #16) | drawn, waits on kit check |
| Toolbar buttons | Liquid Glass circles and capsules floating over content (since iOS 26) | The shared app buttons: translucent, blurred fill with a thin inner edge | app UI (rule 2) |
| Large title | Bold large title under the toolbar | The shared screen title style | app UI (rule 2) |
| Font | SF Pro (Text and Display) | `-apple-system` (SF Pro) for the status bar and the app | ok |
| App glyphs | Not the platform's: registry glyphs on every platform (rule 2) | Registry glyphs | ok (rule 2) |

### iPad: iPadOS 27

Reference: Apple Design Resources, iPadOS 27 UI kit.

| Element | What iPadOS draws | Scene builder today | Status |
|---|---|---|---|
| Status bar | Time and date at the left, Wi-Fi and battery (with percentage) at the right; no island | `ipados` chrome (site #17, 2026-12-05) | drawn, waits on kit check |
| Layout | Sidebar beside the list in landscape (split view), as the real app | The `ipad` capture layout: the mac content full screen | drawn, waits on kit check |
| Window controls | Windowed apps show window buttons at the top left (since iPadOS 26); full-screen apps do not | None: the scenes show a full-screen app | ok |
| Home indicator | Thin bar at the bottom centre | Drawn (site #17) | drawn, waits on kit check |
| Frame | Landscape, 1180 × 820 pt, front camera on the long edge | `device-frames.json` `ipad` | ok |

### Mac: macOS 27

Reference: Apple Design Resources, macOS 27 UI kit.

| Element | What macOS draws | Scene builder today | Status |
|---|---|---|---|
| Window | Rounded window, traffic lights at the top left, unified toolbar | Traffic lights in a 52 px unified toolbar row, no grey bar (site #18, 2026-12-05) | drawn, waits on kit check |
| Sidebar | Translucent sidebar inset in the window (Liquid Glass since macOS 26) | Inset 8 px, 10 px radius, translucent with blur (site #18) | drawn, waits on kit check |
| Selection | System accent wash on the selected row (AGENTS.md: platform accent) | System blue in the sidebar; list rows keep the app accent (rule 2) | drawn, waits on kit check |
| Font | SF Pro at Mac sizes (13 pt body) | `-apple-system` at 13 px | ok |
| App glyphs | Not the platform's: registry glyphs on every platform (rule 2) | Registry glyphs | ok (rule 2) |
| Menu bar | Not part of a window capture | n/a | ok |

### Android phone: Android 17

Reference: Android system UI as shipped on Pixel, for the system chrome only.
The app UI inside is the shared Septena UI (rule 2).

| Element | What Android draws | Scene builder today | Status |
|---|---|---|---|
| Status bar | Time at the left, then notification icons; Wi-Fi, mobile signal and battery at the right, in Android's own glyph shapes | Time plus Lucide Signal, Wifi and BatteryFull | approx |
| Cutout | Centred punch-hole camera | From `device-frames.json` (`punchHole`) | ok |
| Gesture bar | Short, thin handle at the bottom | Drawn with an Android variant | approx |
| App UI (bars, rows, checkboxes, add button, glyphs, font) | The shared Septena UI (rule 2), not Material | The shared scene UI | ok |

### Windows: Windows 11

Reference: Windows 11 design kit (Figma) and Fluent System Icons; the
Compose Desktop client (ADR 0013) once it exists.

| Element | What Windows draws | Scene builder today | Status |
|---|---|---|---|
| Window | Title bar with minimize, maximize and close at the top right; 8 px rounded window corners; Mica backdrop | Caption buttons only on the web layout's browser bar | missing |
| App UI | The shared Septena UI (rule 2) | Nothing | missing |
| Font | Segoe UI Variable for system chrome only; the app font inside is the shared one | System font stack | missing |
| Frame | `device-frames.json` `windowsLaptop` | Shape exists | ok |

### Web

The web preview is a browser window with neutral chrome. It claims no OS.

## Plan

1. Move the system chrome out of `TaskScreen` into one component keyed by
   `system.chrome`, reading the device registry (no visual change). (site #15,
   done 2026-11-23: `components/task-ui/system-chrome.tsx`)
2. iOS 27 audit: redraw the status bar glyphs and the home indicator. App
   glyphs stay registry glyphs (rule 2). (site #16, done 2026-12-05)
3. iPad layout: an `ipad` capture layout with iPadOS chrome and the split
   view, then the App Store iPad set from it (#227). (site #17, done 2026-12-05)
4. Mac: macOS 27 window chrome and the translucent sidebar, then the App
   Store Mac set from the mac layout (#227, #266). (site #18, done 2026-12-05)
5. Android: Android status bar glyphs and gesture bar around the shared app
   UI (done for the Play screenshots on 2026-12-04, site#263). (site #19)
6. Windows: a `windows` capture layout once the Compose Desktop client has a
   UI to copy (ADR 0013, W1). (site #20)

Each step updates the status column above in the same change.
