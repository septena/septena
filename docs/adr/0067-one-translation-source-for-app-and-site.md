# 0067. One translation source for the app and septena.app

- Status: accepted (2026-11-29)
- Date: 2026-11-29
- Deciders: mz (D1 to D6, 2026-11-28), agent (the write-up)
- Spec: [SITE_LOCALIZATION_SPEC.md](../SITE_LOCALIZATION_SPEC.md) §3, §4
- Issues: #927 (umbrella), #928 (audit)

## Context

The app ships in seven languages (en, de, es, fr, it, nl, pt-BR). The
shared product copy lives in `registry/l10n/<lang>.json` (ADR 0020), and
Apple keeps a second catalog, `Septena/Localizable.xcstrings`, for its own
literals. septena.app is English only: its prose is hand-written in
`app/`, `components/` and `content/*.json`, and it syncs the registry in
English without `registry/l10n`. A person who reads the site in a language
cannot get the app in that language from the same words, and nothing checks
that the two stay together.

## Decision

- **One source per string.** Shared product copy lives in
  `registry/l10n`, and every shell and the site read it from there. Site
  prose lives in a site-owned catalog with the same key and file
  conventions. No string is translated in two places.
- **The same languages everywhere** (D1): the seven the app has. A new
  language is a new issue that goes through the pt-BR checklist.
- **URLs** (D2): English at the root, the other languages under `/br`,
  `/de`, `/es`, `/fr`, `/it` and `/nl`. `hreflang` uses the full tag
  (`pt-BR`) with `x-default` to English.
- **Every page is translated** (D3), legal pages too (D4), with one line
  at the top of a legal page that says the English text governs.
- **Machine translation only** (D5). There is no review step (D6). The
  English source goes through the humanizer skill. The per-locale guards
  (no em dashes, curly quotes, platform names or email address, claims tied
  to feature IDs, no hardcoded lists) are the check on every other language.
- **The cast is never translated** (ADR 0030). A language gets its own
  person, written natively.
- **A language is complete on every surface, or allowlisted with an
  issue** (#931), the same pattern as `registry/readers-allowlist.json`.

## Status of the answers

mz answered all six questions (D1 to D6) on 2026-11-28. None is open.

## Consequences

- The site reads `registry/l10n` (Phase 1, septena/site#98), so scenes and
  app strings render in the page's language.
- Apple literals that another shell also shows move into the registry
  (#946). Web and Windows literals move too (#947).
- The parity gate (#931) counts missing strings per language from the
  Phase 0 table and fails on a new gap.
