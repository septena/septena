# Septena cross-platform registries

Canonical, language-neutral contracts for **Septena (the task app)** across
iOS, iPadOS, macOS, Backend/MCP, Web, Android, and Windows. See
[ADR 0015](../docs/adr/0015-shared-registries-for-cross-platform-clients.md).

## Layout

| Path | Owns | Issue |
|---|---|---|
| `registry/entities.json` | Sync wire schema: entity columns, required/updatable fields, regexes, size limits, canonical enums | R0 (`#141`) |
| `registry/rules.json` | Domain thresholds and retention/timing constants | R0 (`#141`) |
| `registry/conformance/*.json` | Language-neutral golden test vectors run by Swift, TypeScript, Kotlin and the Rust core (`sync-engine.json` is run by the Rust core first, ADR 0025) | R0 (`#141`) |
| `registry/shell-conformance/*.json` | Golden vectors for shell state the core does not own (navigation history, #849), run by the Swift and Kotlin unit tests | — |
| `registry/settings.json` | Synced + device-local task settings schema, defaults, and flattened Settings taxonomy | R1 (`#142`) |
| `registry/actions.json` | Actions, context menus, menu bar, platform-neutral shortcuts, shortcuts sheet | R2 (`#143`) |
| `registry/destinations.json` | Smart lists, aliases, sidebar order, visibility, digit shortcuts (⌘1, ⌘2, … count the `always` lists the user has enabled, in sidebar order), drop rules, empty states | R3 (`#144`) |
| `registry/surfaces.json` | Notices, destructive/fork prompts, toasts, task composer attributes | R3 (`#144`) |
| `registry/icons.json` | Semantic icon ID → SF Symbol / Material / Lucide map | R4 (`#145`) |
| `registry/tokens.json` | Semantic design tokens, selection washes, 16-color palette, 5-step text scale | R4 (`#145`) |
| `registry/plans.json` | Plans and pricing: prices, plan limits (the server plan table), pricing-page cards and comparison rows, promises, upsell copy (ADR 0010, ADR 0023). The site's /pricing page and the app's Septena Plus page render it | — |
| `registry/analytics.json` | Every event the septena.app site sends to Plausible: name, at most 5 properties, no free text. Generates the admin goal list (`CTA_GOALS`) and `docs/analytics-events.md`; the site copies it for its `/api/event` allowlist | Factory telemetry standard §3 (`#1191`) |
| `registry/mails.json` | The lifecycle mails of a new account (welcome, trial ends in three days, on Free now), the warnings before a deletion, and the unsubscribe page copy. English; the backend renders them (`backend/src/api/lifecycleMails.ts`) | ADR 0076 (`#1232`) |
| `registry/beta-mails.json` | The beta mails (welcome, install link, check-in, day-7 question, day-14 questions, launch), the install steps per store and the beta unsubscribe page copy. English; the backend renders them (`backend/src/api/beta.ts`) | ADR 0064 (`#1569`) |
| `registry/import-sources.json` | Every app Septena imports from or plans to, with its status. The app's move-in rows and the site read it; no copy names importers by hand | ADR 0021 |
| `registry/interop.json` | The open task model: each task concept with its home in JSCalendar, VTODO and todo.txt, plus the round-trip rules. The CalDAV server, exports, importers and the open MCP profile read it; the site renders it on the open-source page. `gen-registries.mjs` checks every column it names | ADR 0081 |
| `registry/clients.json` | Septena clients that run inside another tool (the terminal, an agent, a launcher, a desk display), with their status (ADR 0051). The site's download page lists the ones that ship; no copy names clients by hand. No bindings | ADR 0051 |
| `registry/code-map.json` | The code map: each public claim and the file that keeps it. The site's `llms.txt` and open-source section render it; `gen-registries --check` and the site build fail on a missing path. No bindings | AS9 (ADR 0050) |
| `registry/sign-in.json` | Sign-in methods (Apple, Google, Microsoft, email code, device approval), their flow and order per platform, and the sign-in screen's copy (ADR 0047). The backend's `GET /v1/auth/methods` says which are on | SI0 (`#635`) |
| `registry/widgets.json` | Widgets, controls and their options: kinds, option list, list choices, density, relevance rules, push timing and widget copy (docs/WIDGETS_V2_SPEC.md, ADR 0073). Swift, TypeScript and Kotlin read the generated constants; the Rust core does not | WV0 (`#1105`) |
| `registry/capabilities.json` | Capability parity ledger keyed by Feature ID (ADR 0013). Each `partial` or `planned` cell names its open issues in `gaps` (see "Capability gaps" below) | R4 (`#145`) |
| `registry/device-frames.json` | Canonical device shapes for marketing visuals (website scenes, App Store panels), and the OS each screen must look like (docs/PLATFORM_CHROME.md) | — |
| `registry/cast/*.json` | The people whose lists marketing screens show (ADR 0030): content only, checked by `scripts/registries/cast.mjs`. No bindings of its own; the shape tour (`firstRun.tour`, ADR 0087) resolves its samples from it into `FIRST_RUN_TOUR` | — |
| `registry/l10n/en.json` | Generated: every user-facing registry string, its placeholders and source paths | L1 (`#214`) |
| `registry/l10n/<lang>.json` | Translations of registry copy, keyed by the English text | L1 (`#214`) |

## Workflow

Edit the JSON source files here, then regenerate the typed native bindings:

```bash
node scripts/gen-registries.mjs
```

Verify that all 11 registries pass cross-file referential integrity checks and
generated files are up to date (also run automatically by `scripts/lint-design.sh`):

```bash
node scripts/gen-registries.mjs --check
```

Generator layout (#1210): `scripts/gen-registries.mjs` is a shim for
`scripts/registries/index.mjs`, which holds the CLI (`--check`,
`--seed-l10n <lang>`). Each registry has one module in `scripts/registries/`
with its validator and its Swift section (`plans.mjs`, `stats.mjs`,
`widgets.mjs`, `beta.mjs`, `sign-in.mjs`, `tokens.mjs`, and so on).
`scripts/registries/emit/` holds the emitters that cut across registries:
`swift.mjs` (runs the Swift sections in order), `kotlin.mjs`, `rust.mjs`,
`ts.mjs` and `assets.mjs` (the feature map, the ink CSS and the logo sets).
`scripts/registries/lib/` holds the shared helpers. `l10n.mjs`, `readers.mjs`
and `cast.mjs` sit next to the registry modules. To change one registry, edit
its module and its `<registry>.test.mjs`. Run the tests with
`node --test scripts/registries/*.test.mjs` (`scripts/verify --only lint`
runs them too). CI path filters for the Android, web, core, backend and
desktop workflows list `scripts/registries/**`.

Generated outputs (checked in, never hand-edited):

- `SeptenaCore/Generated/RegistryConstants.swift`
- `backend/src/generated/registries.ts`
- `android/core/src/main/kotlin/app/septena/core/generated/RegistryConstants.kt`
- `core/crates/septena-core/src/generated/registry.rs` (the shared Rust core, ADR 0025)
- `features.json` (the capability ledger in the factory feature-map format). `node vendor/factory/features.mjs --write` renders `FEATURES.md` from it.
- `registry/l10n/en.json`
- the registry entries in `Septena/Localizable.xcstrings` (their comment
  starts "Generated from registry")

## Capability gaps

Each capability in `capabilities.json` holds one status per platform
(`ships`, `partial`, `planned`, `not_applicable`). A `partial` or `planned`
cell names the open issues that build it in `gaps`, keyed by the platform
key from `platforms`:

```json
"task.alerts": {
  "windows": "partial",
  "linux": "partial",
  "gaps": { "windows": ["septena#1512"], "linux": ["septena#1512"] },
  "refs": ["septena#1512"]
}
```

- `gaps` has an entry for every `partial` or `planned` cell and none for a
  `ships` or `not_applicable` cell. Each value is a non-empty list of
  `repo#n` issue refs.
- `refs` lists exactly the issues `gaps` names, once each. `features.json`
  and `FEATURES.md` carry `refs`; renderers that show one platform (the
  site's parity page) read `gaps[<platform>]`.
- `gen-registries --check` (`validateGaps` in
  `scripts/registries/capabilities.mjs`) fails on a missing, extra or
  mismatched entry. It does not call GitHub: keep each issue open until its
  cell ships, then set the cell to `ships` and remove the `gaps` entry.
- A `not_applicable` cell is an OS fact, explained in
  `docs/PLATFORM_DIFFERENCES.md`.

## Enforcement (ADR 0020 P3)

- **Capability gating (ADR 0015).** A surface shows on a platform only when
  its `featureId` is `ships` or `partial` there in `capabilities.json`
  (`RegistryCapabilities.isAvailable`). The generated `applies(to:)` on
  settings tabs, pages and items, destinations and task attributes includes
  that check; menus check it in `RegistryActions.isAvailableOnPlatform`;
  notices filter in `TaskNotices.today`. Flip a feature to `planned`, run the
  generator, and its settings, menu items, smart list, pill and notice go away
  on that platform. A settings item without its own `featureId` takes its
  setting key's, then the page it opens, then the page it sits on.
- **Readers.** `--check` fails when a generated Swift member, TS export or
  Kotlin member has no reader (`scripts/registries/readers.mjs`). Kotlin
  allowlist entries may be `Object.*`: Android reads ID catalogs member by
  member as features ship, and the wildcard fails once every member is read. Read it, stop generating it (the
  server-only rules in `SERVER_ONLY` are left out of Swift), or list it in
  `registry/readers-allowlist.json` with a reason and an issue. An allowlist
  entry that gains a reader fails too.
- **Literals.** `scripts/lint-design.sh` runs `scripts/lint-registry-literals.py`
  (`registry-owned-literal`): a Swift string literal in `Septena/Shell/` or
  `Septena/App/` that equals a registry string fails the build. Read the
  generated value instead (`RegistryActions.title(id, .add)`,
  `TaskFilter.today.title`, `RegistryPrompts.textPrompt(id).title`, ...). Known
  leftovers are in `scripts/registry-literal-allowlist.json`, each with the
  issue that removes it.
- **Kotlin (ADR 0028, #283).** The same rule scans the Android UI
  (`android/app/src/main`, `android/ui/src`). A second rule,
  `registry-id-literal`, fails on a Kotlin literal that equals an action,
  destination or surface ID (IDs with a capital letter or a dot).
  `RegistryCatalog` looks entries up at run time, so pass the generated
  constant (`RegistryActionIds`, `RegistryDestinationIds`,
  `RegistryPromptIds`, `RegistryPlacesScreenIds`, `RegistryNoticeIds`,
  `RegistryFirstRunStepIds`, `RegistryTaskAttributeIds`,
  `RegistryTaskDetail.Fields` / `.Controls`). A removed ID then fails the
  Kotlin compile instead of showing an empty string. The generator fails when
  one of these IDs is not unique in `surfaces.json`.

## Localized copy (ADR 0020)

- English stays inline in the registry files. The key of a string is its
  English text, so the catalog's existing translations apply. When one
  English text needs two translations, add `"l10nKeys": { "<field>": "<key>" }`
  to the object that holds it.
- Placeholders are named: `{count}`, `{name}`, `{date}`. `{count}` is an
  integer (`%lld` on Apple); every other name is text (`%@`).
- A plural string is an object: `{ "one": "1 task", "other": "{count} tasks" }`.
- Translate in `registry/l10n/<lang>.json` (key → text, or plural forms), then
  run the generator. It writes the translations into the Xcode catalog and the
  TS tables (`REGISTRY_L10N`, `registryText()`). Never edit registry entries in
  Xcode: the next generation overwrites them.
- `--check` fails on empty English, a placeholder mismatch, or two keys that
  collapse to one catalog key. It reports missing translations without failing.
- Swift reads localized copy through the generated values (`RegistryL10n`);
  templates are functions (`RegistryNotices.rolledInTitle(count:)`,
  `RegistryToasts.movedBulk(count:destination:)`, `RegistryPrompts.deleteArea(…)`).
- `node scripts/gen-registries.mjs --seed-l10n <lang>` copies catalog
  translations for registry keys into `registry/l10n/<lang>.json` (existing
  entries win).
