---
verified: 2026-12-06
owns:
  - registry/analytics.json
  - backend/src/admin/plausible.ts
---

# Analytics data sheet

What Septena measures about use, where the data goes, how long it stays and
who reads it. Rests on the factory telemetry standard
(`michellzappa/factory`, `standards/telemetry.md`), [ADR 0043](adr/0043-plus-links-and-a-counts-only-admin-page.md)
and [ADR 0058](adr/0058-admin-growth-from-daily-snapshots-then-an-event-stream.md).
The site privacy page, `Septena/App/PrivacyInfo.xcprivacy` and the store privacy
label say the same thing as this sheet. A change here changes them in the same PR.

## What is sent

| Source | What | Where it goes |
|---|---|---|
| The apps | No usage data and no event stream. Since 0.9.0 the apps send nothing but what sync and Contact Support need. | Nowhere extra |
| The backend (server events) | Counts from data it already holds: one summary per account a day (plan, client versions, counts), sign-ups, active accounts, funnel steps. No title, note, file name or name a person typed. | `AccountStore` in the API Worker, read on `/admin` |
| The site `septena.app` | Page views and the events in [analytics-events.md](analytics-events.md), through Plausible (cookieless, no banner). | Plausible, read on `/admin` through the Stats API |
| Contact Support | A message, its screenshot, the diagnostics the sender switches on, and the request id of the last failed request. See [SUPPORT_SPEC.md](SUPPORT_SPEC.md). | `SupportStore`, then Starlings |

## What is never sent

- Task, project, area, note, tag or file content, or any name a person typed.
- An email address, an account id, a device id or a stable install id in any
  event. The site sends a page name, not a URL, and no query parameter.
- Crash or hang reports from a device: the apps do not send MetricKit data
  yet (open, #1191).

## The event registry

`registry/analytics.json` is the one list of site events. Each event has a name,
at most 5 properties, and a kind for each property (`page`, `label`, `labels`):
never free text. The generator writes the admin page's goals (`CTA_GOALS`) and
[analytics-events.md](analytics-events.md) from it. The site copies the file and
its Worker refuses a name that is not in it. A goal must also exist in the
Plausible site settings before Plausible counts it; the admin page lists the
goals that have no events in the window.

## Retention

| Data | Kept |
|---|---|
| Site analytics (Plausible) | 13 months |
| Daily account snapshots | Kept as the long-term record (ADR 0058) |
| Support messages and their files | 365 days |

## Consent

The site is cookieless and honours Do Not Track. The apps send no usage data,
so they have no usage switch.

## Who reads it

mz, on `/admin` behind Cloudflare Access. The Plausible Stats API key is a
Worker secret (`PLAUSIBLE_API_KEY`). No agent has a write path to any of it.
