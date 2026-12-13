---
verified: 2026-12-10
owns:
  - Septena/Shell/UI/PlanLanguage.swift
  - android/app/src/main/kotlin/app/septena/android/ui/PlanLanguage.kt
  - android/app/src/main/kotlin/app/septena/android/ui/HeaderWash.kt
  - android/ui/src/commonMain/kotlin/app/septena/ui/HeaderWashEngine.kt
  - desktop/src/main/kotlin/app/septena/desktop/DesktopPlanLanguage.kt
  - web/src/components/PlanLanguage.tsx
  - web/src/lib/plans.ts
---

# The premium language

Status: current (2026-11-27). Owner: mz. Applies to every surface that names a
paid plan: the plan page, the plan sheet, onboarding, upsell
lines, the account card, and the website's plan cards.

One visual and verbal language for Plus and Pro, built from platform
primitives. When a surface talks about a plan, it uses these pieces and no
others.

## The pieces

| Piece | What it is | Apple | Android, desktop | Data |
|---|---|---|---|---|
| **Plan mark** | A rounded-square tile (corner 27% of the side, continuous). Plus: brand fill, ink glyph `plans.plus`. Pro: label-color fill, brand glyph `plans.pro` (infinity). Free has no mark. | `PlanMark` | `PlanMark` | `icons.json` |
| **Wordmark** | "Septena" in the text color, the plan name in the brand color, same weight. | `PlanWordmark` | `PlanWordmark` | `plans.json` `cards[].title`, `shortName`, `proName` |
| **Plan head** | Mark, wordmark, one line under it (the plan's card line, or its date: "Pro through …"). | `PlanHead` | `PlanHead` | `cards[].detail`, `status` |
| **Benefit row** | A 30 pt rounded tile in a soft brand tint (12% light, 16% dark) with a brand-colored glyph, a semibold title, one line of detail. Text wraps; it never truncates. | `PlanBenefitRow`, `BenefitTile` | `PlanBenefitRow` | `plans.json` `benefits` |
| **Plan wash** | Procedural `topography` Header Wash (`seed: 7`) behind destination paid surfaces. | `PlanWash` | `PlanWashBackdrop` | `tokens.json` `fruitAccents` |

Code: `Septena/Shell/UI/PlanLanguage.swift`,
`android/app/src/main/kotlin/app/septena/android/ui/PlanLanguage.kt`,
`android/app/src/main/kotlin/app/septena/android/ui/HeaderWash.kt` (the
wash engine itself is shared with desktop in
`android/ui/src/commonMain/kotlin/app/septena/ui/HeaderWashEngine.kt`),
`desktop/src/main/kotlin/app/septena/desktop/DesktopPlanLanguage.kt` (Windows
and Linux),
`web/src/components/PlanLanguage.tsx` (with `web/src/lib/plans.ts`; colors as
CSS variables `--brand`, `--brand-ink`, `--brand-tint`). The web reads the words from the
generated `PLAN_UI`.

## Color

- **Brand** is the Magic Plus color: Persimmon under Colorful (the default),
  the chosen fruit under any other accent (`magicPlusSwiftUIColor`,
  `LocalMagicPlusColors`). Never system blue for a plan.
- **Buttons that sell or manage a plan** (the StoreKit button, See Plus,
  See Pro, a price button, Manage, Restore, the button on a plan notice) are
  brand-filled with brand-ink text, or brand text when plain. Never the app
  accent: under Colorful the accent is system blue.
- **Benefit tiles** use a soft brand tint (`12%` alpha in light mode, `16%`
  alpha in dark mode) with a brand-colored glyph (Persimmon under Colorful, the
  chosen fruit under any other accent), keeping the solid `PlanMark` and
  primary CTA buttons as the strong anchors.

## Inline moments

Every upsell moment in `plans.json` `upsells` that shows where the limit is
(Today's second-device notice, the Logbook memory edge, the
task history edge, the file line, the sharing and devices limits) leads with
a small `PlanMark` in the tier the moment names (`upsells[].plan`), never a
stock symbol. Its button opens the plan sheet with that moment, and the sheet
shows the moment first. Text wraps; it never truncates.
Code: Apple `PlanUpsellLine`, web `InlinePlanUpsell`, Android
`planUpsellTier` and `planUpsellAction`, desktop `DesktopPlanLanguage.kt`.

The Settings row that opens the plan page shows the Plus mark and "Septena
Plus" on Free and Plus, and the Pro mark and "Septena Pro" on Pro.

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

There is no trial step and no reverse trial (ADR 0091 §4). A new account is
a free account. The stores run a free week on the yearly plans; the plan
sheet shows it on the yearly option to a person the store says is eligible
(`plans.json` `introOffer`, in the plan's own wash and ink).

## The website

septena.app draws the same pieces on `/pricing` and the home plan cards
(septena/site `components/plan-identity.tsx`): the mark and wordmark head the
Plus and Pro cards over the wash, the pay-once band carries the Plus mark, and
a panel per paid plan shows its head and benefit rows from `plans.json`.
Free has no mark there either.
