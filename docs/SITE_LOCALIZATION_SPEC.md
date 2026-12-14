---
verified: 2026-12-14
owns:
  - Septena/Localizable.xcstrings
  - registry/l10n
  - registry/readers-allowlist.json
  - scripts/catalog-sources.mjs
  - scripts/apple-only-strings.json
  - scripts/registries/cast.mjs
  - android/app
---

# Site localization spec: language parity between the app and septena.app

**Status:** accepted (2026-11-28). mz answered §4 on 2026-11-28.
[ADR 0067](adr/0067-one-translation-source-for-app-and-site.md) records the
answers. Phase 0 (audit) done 2026-11-29: §7.
Umbrella issue: #927. Label: `track:launch`.

## 1. Goal

Septena speaks the same languages everywhere. The app and septena.app ship
in the same set of languages, about ten, and a person who reads the site in
a language gets the app in that language too. Each string has one source of
truth. No surface lags behind another without an issue that says why.

## 2. Today (checked 2026-11-28)

| Surface | Languages | Source | Coverage |
|---|---|---|---|
| Registry (shared product copy) | en + de, es, fr, it, nl, pt-BR | `registry/l10n/<lang>.json` (ADR 0020, `docs/REGISTRY_PLAN.md`) | ~800 of 912 strings per language |
| iPhone, iPad, Mac | same 7 | `Septena/Localizable.xcstrings` | ~1,084 of 1,308 keys (it: 907) |
| Android | same 7 | `android/app/src/main/res/values-<lang>/strings.xml` | not counted |
| Web app | same 7 | reads `REGISTRY_L10N` | follows the registry |
| septena.app | **English only** | hand-written copy in `app/`, `components/`, `content/*.json`; app strings through `scripts/sync-registry.mjs` into `design/` | `<html lang="en-GB">`, no locale routing, no hreflang, no page reads `registry/l10n` |

The app history is in `docs/LOCALIZATION_PLAN.md` (pt-BR pilot done).

The site also generates: the sitemap, `llms.txt`, Markdown twins
(`scripts/md-twins.mjs`), share cards (`scripts/og-cards.mjs`), the press
kit and the scene captures (`scripts/capture-scenes.mjs`). Its build guards
are check-copy (roadmap words, platform names), claims tied to feature IDs,
no em dashes, no email address and no hardcoded instance lists.

## 3. Rules

1. **One source per string.** Shared product copy lives in
   `registry/l10n`. Site prose lives in a site-owned catalog with the same
   key and file conventions. Nothing is translated in two places.
2. **The cast is never translated** (ADR 0030, #385). A language gets its
   own person, written natively with native tasks. The site's
   `lib/task-ui/casting.ts` picks the person for the page's language.
3. **Never translate user data or cast content.**
4. **Scenes render in the page's language.** A localized scene needs the
   registry strings in that language and a cast person for that language.
5. **Every guard runs per locale.** No em dashes, curly quotes, no platform
   names, no email address, claims tied to feature IDs, no hardcoded lists.
6. **Every translation is machine translation** (mz, D5). There is no
   human review step and no "unreviewed" label. The humanizer pass covers
   the English source. The per-locale guards (rule 5) are the check on
   every other language.
7. **Platforms ship together** (One PR, Three Shells). No new hard-coded
   copy on any shell.
8. **A language is complete on every surface, or allowlisted with an
   issue.** Same pattern as `registry/readers-allowlist.json`.

## 4. Decisions (mz, 2026-11-28)

| # | Decision | Answer |
|---|---|---|
| D1 | Which languages | The 7 the app has: en, de, es, fr, it, nl, pt-BR. Default taken because mz's first ask was "the same languages the app has". A new language is a new issue that goes through the Phase 2 checklist. |
| D2 | Site URL scheme | English at the root. Each other language under a short prefix: `/br` for pt-BR (mz), and `/de`, `/es`, `/fr`, `/it`, `/nl`. `hreflang` on every page uses the full tag (`pt-BR`), with `x-default` to English. |
| D3 | Which pages are translated | All marketing pages and all help: every page a person needs for a complete experience in their language. |
| D4 | Legal pages (privacy, terms) | Translated in full, like every other page, with one line at the top that says the English text governs. Agent's call, delegated by mz. |
| D5 | Reviewers | None. Machine translation only (mz). |
| D6 | A language not yet reviewed | Not applicable: no review step (D5). A language goes live when it passes the per-locale guards on every surface. |

## 5. Phases

Each phase goes to closure: PR, green CI, merge, deploy, report.

1. **ADR.** One translation source for app and site (§3), with mz's
   answers to §4. Lands with Phase 0.
2. **Phase 0: audit** (#928). Count the missing strings per language on
   every shell (registry, xcstrings, Android, web). List every site string
   source. Find hard-coded English that bypasses the registry on each shell.
   Output: a table in this spec and one issue per gap that is too big for
   the phase.
3. **Phase 1: site infrastructure, English only** (septena/site#98).
   - Locale routing and `hreflang`, per D2.
   - Sitemap, `llms.txt`, Markdown twins and share cards per locale.
   - Every guard (check-copy, claims, nav, structured data) runs per locale.
   - The site reads `registry/l10n`, so scenes render in the page's language.
   - The site prose moves into the site catalog.
   - Ships with English as the only locale and no visible change.
4. **Phase 2: pt-BR pilot, end to end** (#929).
   - App gaps closed on every shell.
   - Site pages translated (D3), machine only (D5).
   - A pt-BR cast person written natively that passes
     `scripts/registries/cast.mjs` (#385).
   - Scenes captured for the pt-BR person. The share cards follow.
5. **Phase 3: the other languages** (#930): de, es, fr, it and nl. One PR
   per language, with the Phase 2 checklist each time.
6. **Parity gate in CI** (#931). A language is complete on every
   surface, or allowlisted with an issue (§3 rule 8). Lands with Phase 1
   for the site and covers the app shells from Phase 0's counts.

## 6. Defaults taken

- The language switcher follows an explicit pick only. On a first visit
  whose browser language is available, a one-line banner suggests it.
- The App Store and Play Store listings (in `michellzappa/studio`) join the
  same gate in Phase 3, as a separate issue there.

## 7. Phase 0 audit (2026-11-29)

Counted on `main` at `b97cad14`. Registry counts come from
`node scripts/gen-registries.mjs --check`. Catalog counts count a key as
translated when its state is `translated` or `needs_review`, or it has plural
variations. Literal counts are a rough scan (sentence-shaped string
literals, logs and comments left out), so they show the size, not a list.

### Missing strings per language

| Surface | Total | de | es | fr | it | nl | pt-BR |
|---|---|---|---|---|---|---|---|
| Registry (`registry/l10n`) | 947 | 138 | 138 | 138 | 139 | 138 | 138 |
| Apple catalog (`Localizable.xcstrings`, translatable keys) | 1,325 | 214 | 214 | 214 | 391 | 214 | 192 |
| Android `strings.xml` (`android/app`) | 9 | 0 | 0 | 0 | 0 | 3 | 0 |
| Web app | follows the registry | 138 | 138 | 138 | 139 | 138 | 138 |
| septena.app | English only | all | all | all | all | all | all |

Android reads almost all of its copy from the registry, so its gap is the
registry gap. Italian lags on Apple by about 180 keys more than the other
languages.

### Hard-coded English that bypasses the registry

| Shell | What | Size | Issue |
|---|---|---|---|
| Apple | catalog keys that are not registry strings (Swift literals) | 452 keys; about 240 sentence literals in `Septena/App/` and `Septena/Shell/`; 88 known entries in `scripts/registry-literal-allowlist.json` | #946 |
| Web | sentence literals in `web/src/components` | about 30 | #947 (the sign-in screen: #925) |
| Windows and Linux | sentence literals in `desktop/src` | about 19 | #947 |
| Android | sentence literals in `android/app` | about 11, most of them log or test text | none: the lint covers it |

### Apple catalog keys by source (2026-12-14, #946)

Rule: every key in `Septena/Localizable.xcstrings` is `registry` (the
generator wrote it, or the registry owns its text), or it is in one of two
lists. `node scripts/catalog-sources.mjs --check` fails on any other key, and
`scripts/verify --only lint` runs it. `node scripts/catalog-sources.mjs`
prints each key with its source and the Swift files that use it.

| Source | Keys | Where |
|---|---|---|
| Registry | 1,326 | `registry/*.json`, `registry/l10n` |
| Apple-only | 22 | `scripts/apple-only-strings.json`, `entries`, each with a reason |
| Waiting, the English copy lint cannot see them | 12 | `scripts/apple-only-strings.json`, `waiting`, each with its issue |
| Waiting, in the English copy baseline | 35 | `scripts/english-copy-baseline.json` (#1604 to #1608) |
| Total | 1,395 | |

septena/site#139 reads `entries` as the Apple-only list. #946 also removed
209 keys that no lookup reads: leftovers of Septena Life and of rewritten
screens, and words that Swift uses only as data.

### Site string sources (septena/site)

| Source | Size | Catalog in Phase 1 |
|---|---|---|
| `app/**/page.tsx` (prose in JSX) | 46 pages | site catalog |
| `components/` (UI, scenes, minis) | 78 files | site catalog; scene text from `registry/l10n` |
| `content/*.json` (compare, help questions, roadmap, updates, accessibility, signup options, and more) | 18 files | site catalog, per locale |
| `content/journal/*.md` | 1 post | one file per locale |
| `design/registry`, `design/plans`, `design/help`, `design/status` (synced from the app by `scripts/sync-registry.mjs`) | English only | sync `registry/l10n` too |
| `design/cast/*.json` | 10 people | never translated (§3 rule 2); a person per language |
| Generated: sitemap, `llms.txt`, Markdown twins, share cards, press kit, scene captures (`public/scenes`, 877 files) | per build | one output per locale |
| `/changelog` (`changelog/updates` in this repo) | 64 updates | English only; not decided yet whether updates get translations |

### Gaps too big for Phase 0

- #946: Apple's hand-written catalog strings into the registry.
- #947: web and Windows literals into the registry.
- The registry and catalog gaps per language close in Phase 2 (pt-BR,
  #929) and Phase 3 (#930).

