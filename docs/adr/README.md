# Architecture decision records

One file per decision: `NNNN-short-title.md`, numbered in order. An ADR is
short and does not change after it is accepted. To change a decision, write
a new ADR and set the old one to `superseded by NNNN`.

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-decisions.md) | Record decisions as ADRs; plan with specs, roadmap, issues | accepted |
| [0002](0002-own-backend-replaces-icloud.md) | Own backend replaces iCloud | accepted |
| [0003](0003-external-links-run-server-side.md) | External links run on the server; the remote owns mapped fields | accepted; GitHub dropped by 0033, capture feeds by 0038 |
| [0004](0004-shared-projects-own-store.md) | A shared project lives in its own store | accepted |
| [0005](0005-tasks-as-factory-intake.md) | Tasks are factory intake; agents ask in the app | accepted |
| [0006](0006-tasks-fade-by-default.md) | Tasks fade by default; the list asks why a task is stuck | accepted, amended by 0070 (Someday) |
| [0007](0007-septena-is-the-task-app.md) | Septena is the task app; the life OS becomes Septena Life | accepted |
| [0008](0008-agent-loop-rules-live-in-the-store.md) | Agent loop rules live in the store; the human holds the stop | accepted |
| [0009](0009-trustable-private-ai.md) | Run AI on tasks with checkable privacy guarantees | accepted; provider, default and pricing per feature |
| [0010](0010-free-server-tier-with-limits.md) | Offer a free server tier with limits; paid lifts them | accepted, amended by 0023 (devices) and 0036 (agents, live sync, Logbook) |
| [0011](0011-self-hostable-backend.md) | Keep the backend self-hostable on the user's own Cloudflare account | accepted |
| [0012](0012-project-notes-are-agent-context.md) | Project notes are the context agents read first | accepted |
| [0013](0013-native-windows-app-on-the-android-code.md) | Build the Windows app on the Android client's Kotlin code | accepted, W0 amended by 0025 |
| [0014](0014-today-rollover-review-or-clean-slate.md) | Today rolls over by Ask (renamed from Review) or by Clean slate; it never carries over silently | accepted |
| [0015](0015-shared-registries-for-cross-platform-clients.md) | Keep cross-platform task-app contracts in shared JSON registries | accepted, pure logic amended by 0025 |
| [0016](0016-sign-in-beyond-apple.md) | Sign in beyond Apple: approve a new device, or use an email code | accepted |
| [0017](0017-move-septena-life-out-of-repo.md) | Move Septena Life out of the Septena repo | accepted |
| [0018](0018-septena-on-its-own-cloudflare-account.md) | Run Septena on its own Cloudflare account | accepted |
| [0019](0019-generative-textures-and-fruit-accents.md) | Use procedural canvas textures and exotic-fruit accents over a Colorful default | accepted |
| [0020](0020-registry-owns-copy-and-translations.md) | The registry owns shared copy and its translations; shells render it | accepted |
| [0021](0021-one-import-engine-with-source-adapters.md) | One import engine, with source adapters behind a versioned bundle | accepted, bundle v2 amended by 0081 |
| [0022](0022-marketing-scenes-come-from-the-native-app.md) | Marketing scenes come from the native app | rejected |
| [0023](0023-sync-across-devices-is-plus.md) | Make sync across devices the paid line (amends 0010) | accepted, amended by 0036 (agents) and 0077 (device count) |
| [0024](0024-no-iphone-tab-bar.md) | No tab bar on iPhone: the list is the root of one navigation stack | accepted |
| [0025](0025-shared-rust-core.md) | Put task rules and sync decisions in one shared Rust core | accepted (amends 0013 W0, 0015), native budget amended by 0072 |
| [0026](0026-plus-on-any-store-stripe-for-web.md) | Sell Plus on any store, one account entitlement, Stripe for web | accepted, amended by 0060 |
| [0027](0027-task-date-rules-are-core-actions.md) | Task date rules are actions in the shared core | accepted |
| [0028](0028-registry-owns-vocabulary-platforms-own-interaction.md) | The registry owns vocabulary; each platform owns layout and interaction | accepted |
| [0029](0029-one-task-page-two-depths.md) | One task page with two depths; one picker per attribute | accepted |
| [0031](0031-references-are-keyed-pointers.md) | A task reference is a keyed pointer, separate from a link | accepted |
| [0032](0032-github-issues-are-followed-not-mirrored.md) | Follow GitHub issues, do not mirror them | superseded by 0033 |
| [0033](0033-no-github-integration-issue-links-are-references.md) | Drop the GitHub integration; issue links are references | accepted, integration ban lifted by 0082 |
| [0034](0034-companion-devices-get-a-limited-session.md) | Give companion devices a limited session and a small verb set | accepted |
| [0035](0035-companion-voice-is-push-to-talk-and-confirmed.md) | Make companion voice push-to-talk, unstored and confirmed | accepted |
| [0036](0036-plan-ladder-one-agent-then-three.md) | Four plan levels: an account adds the server, Plus adds more than one (amends 0010, 0023) | accepted, presentation amended by 0037; agent rows, Logbook rule and trial superseded by 0075 |
| [0037](0037-show-free-plus-and-planned-pro.md) | Show three plans: Free, Plus and a planned Pro (amends 0036) | accepted |
| [0038](0038-agents-are-the-integrations.md) | Agents are the integrations; Septena connects to no source (extends 0033, amends 0003) | superseded by 0082 |
| [0039](0039-unanswered-proposals-expire.md) | An unanswered agent proposal expires to the Faded pile | accepted |
| [0040](0040-sessions-survive-lost-replies-and-end-on-reuse.md) | Sessions survive lost replies and end on reuse | accepted |
| [0041](0041-do-is-one-task-now-on-every-screen.md) | Do is one task now, and every screen shows it (extends 0034) | accepted |
| [0042](0042-members-keep-replicas-of-a-shared-project.md) | Members keep replicas of a shared project (amends 0004) | accepted |
| [0043](0043-plus-links-and-a-counts-only-admin-page.md) | Plus is given by link, and the admin page sees counts only (amends 0016) | accepted, amended by 0077 (start without an account) |
| [0044](0044-review-is-one-place.md) | Review is the one place for everything that waits on you (amends 0006, 0008) | accepted |
| [0045](0045-pro-is-a-real-plan-that-is-only-given.md) | Pro is a real plan that is only given, never sold yet (amends 0037, 0043) | accepted |
| [0046](0046-agent-work-is-a-review-group.md) | Agent work in progress is a group of Review, not its own list (amends 0044) | accepted |
| [0047](0047-every-way-in-creates-an-account.md) | Every way into Septena creates an account and offers every sign-in method it can (amends 0016) | accepted, amended by 0077 (start without an account) |
| [0048](0048-decisions-and-questions-are-typed-log-entries.md) | Decisions and open questions are typed entries in the notes log | proposed |
| [0049](0049-templates-are-a-versioned-json-file.md) | A template is a versioned JSON file of structure and briefs, never of private data | proposed |
| [0050](0050-septena-publishes-its-agent-contract.md) | Septena publishes its agent contract: Markdown twins, a versioned spec, one error envelope, idempotency, OpenAPI, skills | accepted |
| [0051](0051-clients-in-other-apps-are-septena-surfaces.md) | A Septena client inside another app (CLI, Raycast) is a Septena surface, not a source integration | accepted |
| [0052](0052-the-site-shows-pro-as-a-real-plan.md) | The website shows Pro as a real plan (amends 0045) | accepted |
| [0053](0053-waiting-on-people-is-a-review-group.md) | Work handed to a person is a Waiting group in Review (amends 0046) | accepted |
| [0054](0054-support-lands-in-starlings.md) | Support goes to Starlings, through a native form (supersedes feedback.md) | accepted |
| [0055](0055-directory-reviewers-use-a-demo-account.md) | Directory reviewers use a demo account behind a reviewer code | accepted |
| [0056](0056-agents-create-accounts-with-email-confirmation.md) | Agents can create and connect Septena accounts with human email confirmation | accepted |
| [0057](0057-agent-responses-stay-typed-data-not-generative-ui.md) | Agent responses and hooks stay typed data, not generative UI (A2UI review) | proposed |
| [0058](0058-admin-growth-from-daily-snapshots-then-an-event-stream.md) | Admin growth comes from daily snapshots now, and from an event stream at scale (amends 0043) | accepted |
| [0059](0059-pro-sells-like-plus.md) | Pro sells like Plus, one subscription group (amends 0045, 0052) | accepted |
| [0060](0060-revenuecat-subscriptions-and-pinned-currencies.md) | Standardize on RevenueCat across stores and pin EUR, USD and GBP currencies (amends 0026) | accepted |
| [0061](0061-seven-year-plus-pass.md) | Offer a 7-year one-time Plus pass at half the annual rate (amends 0023, 0060) | superseded by 0088 |
| [0062](0062-native-linux-app-shares-the-desktop-shell.md) | Build the native Linux app on the shared Compose desktop shell (extends 0013, 0025) | accepted |
| [0063](0063-user-stats-are-content-free-daily-counts.md) | User stats are content-free daily counts, never streaks (extends 0006, 0025, 0043, 0058) | proposed |
| [0064](0064-beta-by-invite-code-tied-to-email.md) | The beta is by invite code, and the thank-you follows the email (extends 0043, 0045, 0047) | accepted, decision 1 amended by 0076, amended by 0078 (every new account in the beta), decision 5 amended 2026-12-06 (the year starts at the App Store 1.0 release) |
| [0065](0065-every-capability-names-its-help.md) | Every capability names its help, and the site build checks it (extends 0015, 0020, 0028) | accepted |
| [0066](0066-tracked-work-is-a-review-group.md) | Work that goes on elsewhere is a Review group: Tracked (amends 0044, 0046) | accepted |
| [0067](0067-one-translation-source-for-app-and-site.md) | One translation source for the app and septena.app | accepted |
| [0068](0068-task-row-anatomy-is-a-registry.md) | Task row anatomy is a registry | accepted |
| [0069](0069-today-first-faded-last.md) | Lists put Today first and Faded last | accepted, amended by 0070 |
| [0070](0070-the-week-is-a-chapter.md) | The week is a chapter: a review day, a Someday horizon and a weekly journal (amends 0006, 0069) | accepted |
| [0072](0072-native-core-budget-1-125-mib.md) | The native core budget is 1.125 MiB (amends 0025) | accepted |
| [0073](0073-widgets-write-and-refresh-on-their-own.md) | Widgets write and refresh on their own, through their own session and a widget push | accepted |
| [0074](0074-backend-scales-by-sharding-global-objects.md) | The backend scales by sharding its global objects | accepted |
| [0075](0075-plans-sell-memory-not-agents.md) | Plans sell memory and people, not agents (supersedes part of 0036; amends 0010, 0045, 0052) | accepted, free device count amended by 0077 |
| [0076](0076-one-front-door-the-public-beta-is-the-launch.md) | One front door: the public beta is the launch (amends 0064, 0023) | accepted, decision 4 (no local-only start) amended by 0077, amended by 0078 (beta for every new account), decision 3 amended 2026-12-06 (no launch-list mail) |
| [0077](0077-start-without-an-account.md) | Start without an account; a free account syncs two devices (amends 0023, 0047, 0075, 0076) | accepted |
| [0078](0078-every-new-account-is-in-the-beta.md) | Every new account is in the beta; the code is a gift (amends 0064, 0076) | accepted, amended 2026-12-04 (the agent step follows the beta screen), decision 3 (beta project) amended by 0079 |
| [0079](0079-welcome-first-the-beta-checklist-is-not-a-project.md) | Welcome first; the beta checklist is not a project (amends 0064, 0078) | accepted |
| [0080](0080-guests-follow-a-shared-project-without-an-account.md) | Guests follow a shared project without an account (amends 0047) | accepted, build after launch |
| [0081](0081-open-standards-first.md) | Open standards first: Septena works with the apps people already use (amends 0021) | accepted, work filed as issues |
| [0082](0082-connectors-are-allowed.md) | Connectors are allowed; agents stay one way in (supersedes 0038, amends 0033, 0003) | accepted |
| [0083](0083-system-list-and-swipe-on-task-rows.md) | Task lists use the system list on iPhone and iPad; task rows swipe to select or delete | accepted |
| [0084](0084-restore-revives-a-deleted-task.md) | A restore revives a deleted task on the backend | accepted |
| [0085](0085-webmcp-on-the-web-app.md) | Expose page-aware tools on the web app through WebMCP, generated from the connector schemas (extends 0050, 0082) | accepted |
| [0086](0086-plus-launch-pricing-35-annual-105-seven-year-pass.md) | Set Septena Plus launch pricing to €35 a year and €105 for the 7-Year Pass, keeping Pro at €140 a year (amends 0060, 0061, 0075) | accepted, one-time pass amended by 0088 |
| [0087](0087-onboarding-shape-tour-on-every-device.md) | Onboarding: a shape tour on every device (amends 0076, 0078, 0079) | accepted, web and Apple |
| [0088](0088-plus-pay-once-99.md) | Replace the €105 7-Year Pass with €99 Pay once for Plus (supersedes 0061, amends 0060, 0086) | accepted |
| [0089](0089-human-accepts-from-outside-the-app.md) | Accept agent work with one-tap confirmation outside the app (amends 0044, 0050) | accepted |
| [0090](0090-time-blocks-write-to-the-calendar.md) | Timed tasks can write a block to the person's calendar, opt-in (amends AGENDA_SCHEDULING_SPEC §6) | accepted, amended 2026-12-10 (one writer, choice on the act, after launch) |
| [0091](0091-free-for-individuals-paid-for-files-and-teams.md) | Septena is free for individuals; Plus sells synced files, Pro sells teamwork: sharing and agent control (supersedes 0023, 0075; amends 0010, 0045, 0052, 0059, 0077, 0086, 0088) | accepted, work filed as issues; §1 files and §7 enforcement amended by 0092 |
| [0092](0092-free-has-no-files-and-every-plan-has-ceilings.md) | The free account adds no files; every plan has hard ceilings; limits turn on at 1.0 (amends 0075, 0077, 0091) | accepted |
| [0093](0093-one-paid-plan.md) | One paid plan: Plus at €49 a year, with Pro's limits; Pro and Pay once leave sale (supersedes 0088; amends 0059, 0086, 0091, 0092) | accepted |
| [0094](0094-personal-brief-and-turn-based-review.md) | Personal Brief, turn-based Review, and schema restraint | accepted |
| [0095](0095-lean-settings.md) | Lean settings: a switch needs two real groups who want opposite things; nine settings cut to fixed behavior | accepted |
| [0096](0096-agent-access-per-connection.md) | Each connected agent has its own access: a level, its lists and an activity log | accepted |
| [0097](0097-act-on-the-reversible-ask-for-the-rest.md) | Agents act on what can be undone; they ask only for what cannot, and for taste (amends 0014, 0071, 0096) | accepted |
| [0098](0098-trust-follows-the-record.md) | Trust follows the record: Septena offers a new level when an agent's work earns it (amends 0096) | accepted |
| [0099](0099-one-record-of-agent-outcomes.md) | One content-free record of agent outcomes teaches agents and earns trust (extends 0063, 0082) | proposed |

## Template

```markdown
# NNNN. Title in the imperative

- Status: proposed | accepted | superseded by NNNN
- Date: YYYY-MM-DD
- Deciders: mz

## Context
What forces the decision. Facts, not opinions.

## Decision
What we do. One paragraph.

## Consequences
What becomes easier, what becomes harder, what we give up.

## Links
Specs, issues, earlier ADRs.
```
