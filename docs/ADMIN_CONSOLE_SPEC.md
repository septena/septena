---
verified: 2027-01-01
owns:
  - backend/src/admin
  - registry/tokens.json
  - registry/settings.json
  - backend/src/admin/metrics.ts
  - backend/src/admin/accounts.ts
---

# Admin console spec

- Status: building (ADR 0043, ADR 0058). Phase 1 shipped 2026-11-26.
- Page: `https://api.septena.app/admin` (Cloudflare Access, `ADMIN_EMAILS`).
- Code: `backend/src/admin/` (`page.ts`, `metrics.ts`, `plausible.ts`,
  `releases.ts`, `signups.ts`, `accounts.ts`, `agentIndex.ts`).

## 1. Goal

One page answers, every morning: is Septena growing, where do people come
from, where do they drop out, and do they stay. It must still answer with
millions of accounts. It never shows what a user wrote (ADR 0043).

## 2. Sections and their sources

| Section | Shows | Source |
|---|---|---|
| Growth | Accounts, new accounts (7 d), WAU, MAU, activated, paying, signups, each with the change against 7 days before and a 30-day line. DAU, DAU/MAU, activation %, bought Plus %, trial to paid. | Account index + `metric_days` |
| Closing the loop | Closers and regular finishers (7 d, with change and a 30-day line), tasks created by people and by agents (today, 7 d with change against the 7 days before, per day for 30 d), accounts that finished a task per day, devices connected (and seen in 30 d), agents connected (and used in 7 d). Kept in the daily snapshot as `agentClosersWeek`, `regularsWeek`, `closersToday`, `created7d`, `createdAgent7d`, `devices`, `devicesSeen30d`, `agents`, `agentsUsed7d`. | Account index (`loopDays` in `accountSummary`: the last 37 days of `stat_days` `done`, `done_agent`, `created`, `created_agent`, ADR 0063) + `metric_days` |
| Funnels | Website: visitors → left an email → clicked a download (30 d). Product: accounts → activated → agent → reached a Free limit (more devices than Free syncs, or a free account older than the memory window with finished work; ADR 0075) → trial → paying. | Plausible, account index |
| Website | Visitors (7 d with change, 30 d), bounce, visit length, visitors and signups per day, CTA goals with conversion, sources, pages, countries, download clicks by platform, entry pages, entries by page family (septena.app/page-families.json), web app clicks by page. Lists site events with no Plausible goal. "Sign-ups by source" counts, per sign-up ref, accounts, first agent, second device, trial ended, active on day 7 and upgraded (first production purchase, `isCustomerRow`; sandbox and admin grants excluded). | Plausible Stats API v2 (`PLAUSIBLE_API_KEY`; the site is in the Envisioning Plausible account, ADR 0058). Without a key: a shared dashboard, embedded (`PLAUSIBLE_SHARED_LINK`). |
| Retention by week | Per start week: size, activated, active this week, more devices than Free syncs, paying. | Account index |
| Clients and agents | Devices and versions seen in 30 d, agents per client, sign-in providers, accounts per country, Mac downloads per release. | Account index, GitHub releases |
| Agent index | Trailing 30-day opt-in, content-free counts of agent work: total assigned (`agent_client = "any"`), plus per-client claims, hand-offs to Review, accepted, sent back, acceptance rate, and 5-bucket answer-time distribution (`<5m`, `5m–1h`, `1h–24h`, `1d–7d`, `7d+`). Clients below `minClientCount` (100) roll into `Other` on read. | D1 `septena-agent-index` (`AGENT_INDEX`, gated by `AGENT_INDEX_COLLECT = "true"`, ADR 0091 §6) |
| Appearance | Accent color, texture, and (for accounts with a texture) texture intensity and motion, as the share of active signed-in accounts (30 d). Kept in the daily snapshot as `appearance.<setting>.<value>`. Accounts without sign-in keep their settings on the device and are not counted (#859). | Account index (synced settings in `accountSummary`) + `metric_days` |
| Plans and usage | Paid (year/month), granted, Pro, trial, lapsed, tasks, files. | Account index |
| Plan links, Accounts, Signups | As in ADR 0043 and 0045. Signups add counts by page and people vs rows. | AccountStore, D1 `septena-signups` |

## 3. Layout (UX)

The console is six pages under one top bar: the Septena icon, the admin's
email, Refresh counts, and a tab per page. The icon is the app icon, loaded from septena.app/icon.svg. The tab of the open page carries
the brand accent (Persimmon, `registry/tokens.json`). Each page loads only the
data it shows, so a page with the account table is the only one that reads
every account row.

| Page | Path | Shows |
|---|---|---|
| Overview | `/admin` | The morning read: growth cards (number, change against 7 days before, 30-day line), the ratio row, closing the loop, the website and product funnels. |
| Website | `/admin/website` | Traffic cards, visitors and signups per day, calls to action with conversion, where visitors come from. |
| Product | `/admin/product` | Retention by start week, devices and versions, agents, agent index, sign-in methods, Mac downloads, appearance mix, usage counts. |
| Plans | `/admin/plans` | Plan counts, then plan links: make, close, take back. |
| Beta | `/admin/beta` | Beta codes, the testers' activation and checklist, repeat use, the day-7 answers, one tester's lookup, the day-14 quotes (ADR 0064). |
| Accounts | `/admin/accounts` | Search and the account table: give or take back a plan. Each account shows its country. |
| Signups | `/admin/signups` | Signup counts by list, screen, task app, week and page; the latest 50; CSV. |
| Feedback | `/admin/feedback` | The one support queue: every message from Contact Support, beta feedback and TestFlight, with screenshot, diagnostics and status (SUPPORT_SPEC §11.5). |

Rules for the layout: every block is a titled card with one line that says
what it counts. A number has its label and its window ("7 days", "30 days",
"every account"). The accent marks the open tab, the primary button of a
form, links, chart marks and a rise (▲). A drop (▼) is
gray. Red is only for a fault: a lapsed plan, a failing webhook, a source
that does not answer. An empty state says what is missing and the one step that fixes
it. The pages work at phone width.

## 4. Definitions

- **Active**: a device or agent of the account reached the server in the
  window (`lastSeen`). DAU 1 d, WAU 7 d, MAU 30 d.
- **Activated**: completed at least one task (`closedTasks >= 1`).
- **Paying**: an active App Store, Stripe or Play purchase in Production.
- **Bought Plus**: paying accounts active in 30 days, divided by all accounts
  active in 30 days. An account whose plan is a gift (a beta grant, a plan
  link, an admin grant) is in neither number: it has no reason to buy. Code:
  `buyers` and `buyerBase` in `overview` (`backend/src/admin/accounts.ts`).
- **Week**: Monday 00:00 UTC.
- **Version**: what a device sends in `X-Septena-Version`, `<marketing> (<build>)`,
  read from the build on every client (#764). The client name in
  `X-Septena-Client` is fixed per platform (`septena-ios`, `septena-mac`,
  `septena-watch`, `septena-android`, `septena-web`; Apple builds before #1448
  sent `septask-ios`, `septask-mac`, `septask-watch`); older Android and web
  builds put the version in the name, and the server still reads that. A
  device with no version runs a build from before the header ("older
  build"). The server keeps every version a device ran for 90 days
  (`device_versions`), which gives release adoption.
- **Appearance**: the synced value of `accentColor`, `canvasTexture`,
  `textureIntensity` and `textureMotion` (`registry/settings.json`) of a
  signed-in account. A setting with no row counts as its registry default. A
  value outside the registry enum or range counts as "other". Intensity is
  counted as the default, below it, or above it.
- **Closer** (the main number): an account whose person, in the last 7 days,
  created a task (`created`, agents' tasks left out) and accepted agent work
  in Review (`done_agent`). Code: `isCloser` in
  `backend/src/admin/metrics.ts`. A day is the account's own local day
  (`stat_days`); each account's counts are up to a day old.
- **Regular finisher** (the second number): an account that finished tasks
  (`done`) on 3 or more distinct days of the last 7, with or without an
  agent. Code: `isRegular`. Until 2026-12-22 one number, `closersWeek`,
  counted both groups; the snapshots keep that key for those days only.
- **Excluded accounts**: the account ids in the `ADMIN_EXCLUDED_ACCOUNTS`
  secret (mz's own account), the directory reviewer demo account
  (`REVIEWER_ACCOUNT_ID`, ADR 0055), the deploy smoke check account
  (`SMOKE_ACCOUNT_ID`, #1926) and the store reviewer demo account
  (the fixed id `u_store-reviewer-demo-account`, ADR 0055) are out of every count, series, cohort,
  mix and daily snapshot. One filter does it: `splitAccounts` in
  `backend/src/admin/accounts.ts`, called by the page and by the snapshot
  cron. The accounts table still lists them, marked "Excluded from counts",
  so a plan can still be given. Snapshots taken before 2026-12-04 still
  count the account; series rebuilt from the rows (accounts, the loop
  series) do not.
- **Change**: today's value against the snapshot 7 days before; for daily
  counts, the last 7 days against the 7 before.
- **Agent index** (ADR 0091 §6, `docs/AGENT_INDEX_SPEC.md`): daily,
  content-free counts in D1 `agent_index_days (day, metric, agent_client, count)`
  for signed-in accounts that opted in via Settings ▸ Privacy & Data
  (`agentIndexOptIn`), excluding admin/reviewer/smoke accounts, when
  `AGENT_INDEX_COLLECT = "true"`. Shown for the trailing 30 UTC days on
  `/admin/product`. `agent_assigned` uses sentinel `agent_client = "any"` and
  is shown only in the summary total (never as a per-client row or rolled into
  `other`). Per-client rows track `agent_claimed`, `agent_handed_off`,
  `agent_accepted`, `agent_sent_back`, acceptance rate
  (`accepted / (accepted + sent_back)`), and the five answer-time buckets
  (`agent_answer_under_5m`, `agent_answer_5m_to_1h`, `agent_answer_1h_to_24h`,
  `agent_answer_1d_to_7d`, `agent_answer_over_7d`). Any client whose 30-day
  event total (`claimed + handed_off + accepted + sent_back`) is below
  `minClientCount` (`100` in `registry/stats.json`) is rolled into `other` on
  read. Code: `backend/src/admin/agentIndex.ts`.

## 5. Phases

Each phase is a GitHub issue in the milestone "Admin console".

1. **Growth, funnel, website, retention, clients** (shipped). Daily
   snapshots, Plausible, Mac downloads.
2. **Store numbers.** App Store Connect API: installs, trials, conversions,
   proceeds, renewals, refunds, per country. Google Play when Android ships.
   Needs an ASC API key with Sales and Reports access as a Worker secret.
3. **Revenue.** MRR, ARR, net new MRR, churn, ARPU, LTV by plan, from store
   and Stripe data. Prices come from the store, never typed into the page.
4. **Event stream.** Workers Analytics Engine data points from the API
   (session, task change, agent call), hashed account id, no content. Real
   DAU/WAU/MAU history, the N-day retention curve (D1, D7, D30), feature use
   (Today, Review, agents, shares, imports) per day.
5. **Scale the page.** Server-side paging and search of accounts, aggregates
   from Analytics Engine only, no full index read on load. Target: page under
   1 s at 1,000,000 accounts.
6. **Health.** Worker error rate and latency, sync failures, failing
   webhooks, save failures reported by apps (`StoreHealth`), from Workers
   Observability.
7. **Digest and alerts.** A daily email to mz with the growth tiles and
   anything that crossed a limit (signups drop, error spike, a release with
   low adoption).

## 6. Rules

- A new metric passes the ADR 0043 privacy rule, or it does not ship.
- A third-party source has a read-only key, a timeout, a KV cache and a
  failure line. One failing source never blanks the page.
- The page stays one HTML document with no script (CSP `default-src 'none'`).
  Charts are inline SVG; hover text is the SVG `title`.
- Every count has a definition in §4. A new count adds its definition here.

### 6.1 Country

mz decided 2026-12-14. Each device row keeps the country Cloudflare saw on
its last sync (`request.cf.country`, ISO 3166-1 alpha-2; `XX` and `T1`
stay empty). The backend stores no IP address and no city. An account's
country is the one of its most recently seen device. The privacy page says
so (septena/site).

### 6.2 Email

mz decided 2026-12-14 (ADR 0043, amendment 2026-12-14). The Account cell
shows the account's verified address above its id: the email-code sign-in,
else the address the last Apple, Google or Microsoft sign-in gave. The
account index keeps it in the summary; the search matches any part of it.
The list hides the excluded accounts (mz's own, the reviewer demo) by
default; "Show excluded accounts" (`?mine=show`) or a search shows them.

## 7. Operator routes

The page is not the only admin surface. The `/v1/admin/*` routes take the
`X-Admin-Token` header (the `ADMIN_TOKEN` Worker secret; unset, they answer
404). They are not behind Cloudflare Access, so an agent can call them with
the token. On mz's laptop the token is in the keychain as
`septena-cf/ADMIN_TOKEN`. The grant, backup, copy and reviewer routes are in
`docs/SYNC_SUBSCRIPTION_SPEC.md` §6, `docs/backups.md` and ADR 0055.

`GET /v1/admin/users` answers who uses the app now: new and active counts,
and per account the address, plan, devices, agents, last seen and task counts
(counts and dates, never content). It reads the accounts again before it
answers, so it does not wait for the sweep. Above 300 accounts it reads the 300
most recently active; `readAt` shows the age of each row. Run
`node backend/scripts/users.mjs` (`--json` for the full answer, `--all` to
include the excluded accounts).

### 7.1 Lifecycle mail test hook (#1570): removed

The hook (`POST /v1/admin/lifecycle/:userId`) moved a test account's trial
end to test the day-11 and day-14 mails. ADR 0091 §4 removed the reverse
trial and those mails (2026-12-13), so the hook went with them.

