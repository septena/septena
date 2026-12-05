# Changelog updates

Septena follows the house changelog standard:
[standards/changelog.md](https://github.com/michellzappa/factory/blob/main/standards/changelog.md)
in `michellzappa/factory`. Read it before you write an update. The shared
tool is vendored in `vendor/factory/` (never edit it here; run
`node ~/Dev/factory/tools/sync.mjs .` to update it). This repo's rules are in
`changelog/config.json`.

What is Septena's own:

- The updates are for the task app on every platform. A change to the
  factory, the backend's internals or the docs needs no update.
- `feature` (optional) is a feature ID from the task app's feature map.
- `"version": "stamped"`. An update has no `version` when a session writes it.
  The release cut (`scripts/cut-release.sh`, `docs/VERSIONING.md`) writes the
  release version into every waiting update. Sessions never write it. The
  release notes are `node vendor/factory/changelog.mjs --notes X.Y.Z`. The
  Play "What's new" text is the Android updates since the previous `v*` tag
  (`tools/changelog.mjs --notes-since`). The cut stops when no update waits.
- `septena.app/changelog` renders `--json` and `--activity`
  (`../site/scripts/sync-changelog.mjs`). A push to `main` that changes
  `changelog/**` rebuilds the site.
- In the app: Settings › About › Version history. Every platform shows the list inside
  the app from `septena.app/changelog.json` (same updates as the page).
- CI (`.github/workflows/changelog.yml`) runs `--check` on every push and
  `--require` on every pull request. `Changelog: none` in the PR description
  opts out for a change nobody sees.

## Commands

```sh
node tools/changelog.mjs              # the updates, newest first
node tools/changelog.mjs --check      # the format gate
node tools/changelog.mjs --behind     # app commits after the newest update
node tools/changelog.mjs --json       # what septena.app/changelog renders
node tools/changelog.mjs --activity   # commits per day for the Development panel
node tools/changelog.mjs --notes-since 2026-11-25 --platform mac [--plain] [--max 500]
```

`tools/changelog.mjs` adds `--activity` and `--notes-since` and passes every
other mode to `vendor/factory/changelog.mjs`.
