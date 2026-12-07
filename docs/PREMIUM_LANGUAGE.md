---
verified: 2026-12-07
owns:
  - Septena/Shell/UI/PlanLanguage.swift
  - android/app/src/main/kotlin/app/septena/android/ui/PlanLanguage.kt
  - android/app/src/main/kotlin/app/septena/android/ui/HeaderWash.kt
  - web/src/components/PlanLanguage.tsx
  - web/src/lib/plans.ts
---

# The premium language

Status: current (2026-11-27). Owner: mz. Applies to every surface that names a
paid plan: the plan page, the plan sheet, onboarding (the trial step), upsell
lines, the account card, and the website's plan cards.

One visual and verbal language for Plus and Pro, built from platform
primitives. When a surface talks about a plan, it uses these pieces and no
others.

## The pieces

| Piece | What it is | Apple | Android | Data |
|---|---|---|---|---|
| **Plan mark** | A rounded-square tile (corner 27% of the side, continuous). Plus: brand fill, ink glyph `plans.plus`. Pro: label-color fill, brand glyph `plans.pro` (infinity). Free has no mark. | `PlanMark` | `PlanMark` | `icons.json` |
| **Wordmark** | "Septena" in the text color, the plan name in the brand color, same weight. | `PlanWordmark` | `PlanWordmark` | `plans.json` `cards[].title`, `shortName`, `proName` |
| **Plan head** | Mark, wordmark, one line under it (the plan's card line, or its date: "Pro through …"). | `PlanHead` | `PlanHead` | `cards[].detail`, `status` |
| **Benefit row** | A 30 pt rounded tile in a soft brand tint (12% light, 16% dark) with a brand-colored glyph, a semibold title, one line of detail. Text wraps; it never truncates. | `PlanBenefitRow`, `BenefitTile` | `PlanBenefitRow` | `plans.json` `benefits` |
| **Plan wash** | Procedural `topography` Header Wash (`seed: 7`) behind destination paid surfaces. | `PlanWash` | `PlanWashBackdrop` | `tokens.json` `fruitAccents` |

Code: `Septena/Shell/UI/PlanLanguage.swift`,
`android/app/src/main/kotlin/app/septena/android/ui/PlanLanguage.kt`,
`android/app/src/main/kotlin/app/septena/android/ui/HeaderWash.kt`,
`web/src/components/PlanLanguage.tsx` (with `web/src/lib/plans.ts`; colors as
CSS variables `--brand`, `--brand-ink`, `--brand-tint`). The web reads the words from the
generated `PLAN_UI`.

## Color

- **Brand** is the Magic Plus color: Persimmon under Colorful (the default),
  the chosen fruit under any other accent (`magicPlusSwiftUIColor`,
  `LocalMagicPlusColors`). Never system blue for a plan.
- **Benefit tiles** use a soft brand tint (`12%` alpha in light mode, `16%`
  alpha in dark mode) with a brand-colored glyph (Persimmon under Colorful, the
  chosen fruit under any other accent), keeping the solid `PlanMark` and
  primary CTA buttons as the strong anchors.

## Wash

Destination paid surfaces (the plan sheet and Settings ▸ Septena Plus) wear
the procedural `topography` wash (`seed: 7`) in the brand color. Plus uses a
warm brand wash (intensity 62); Pro shifts to a deeper ink top tint with brand
contours (intensity 48). Inline upsell lines, banners, and slot cards stay
untextured so contextual notices remain quiet.

## Words

- A benefit is an outcome, not a feature name: "Every device, always
  current", "A year of memory", "Share with one person". One short title,
  one line of detail that says what the reader gets.
- A benefit with a limit states that plan's value; the generator checks it
  against `limits` (a number, its word, or "no limit" for null).
- Pro lists only what it adds, then "Everything in Plus".
- Every word lives in `registry/plans.json` and goes through the humanizer
  skill. No em dashes.

## Layout rules

- **No comparison grid in the app.** A phone cannot fit four columns. The
  app shows the account's benefits ("Your plan includes") and each plan
  above it as head, benefits, price, one button. "Compare every plan" links
  to the website's table (`plans.json` `compareURL`).
- **Why first, price last** in the sheet: the moment, the plan picker, the
  benefits, then StoreKit's price (spec §7.1).
- A plan page shows only plans above the account's plan. Pro shows its own
  benefits and Manage, nothing to buy.

## Never

- Sparkles, crowns, diamonds, stars or gradients that are not the brand tile.
- A lock or a badge on a feature (banned in the plans strategy: a limit
  shows as a quiet line where it is, never as a badge).
- A plan-only "not yet" line, or copy that asks the reader to write in
  (ADR 0059).
- A custom store UI on the App Store builds. StoreKit draws prices and the
  purchase button there. Where StoreKit cannot sell (web, the Mac download,
  Android), each registry price is one button under the benefits, in the
  registry label, and the store or the hosted checkout page draws the rest
  (#43, #176). Terms of Use and Privacy Policy links sit under the buttons.

## Onboarding

The first run's trial step uses the same pieces: `PlanHead(.plus)` and the
Plus benefit rows, so the trial reads as the plan the reader will see in
Settings and in the sheet.
