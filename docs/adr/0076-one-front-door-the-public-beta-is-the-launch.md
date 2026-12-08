# 0076. One front door: the public beta is the launch

- Status: accepted (2026-12-04), decisions 1 and 4 amended by [ADR 0078](0078-every-new-account-is-in-the-beta.md) (a new account gets the beta project, not the starter project), decision 3 amended 2026-12-06 (the launch list closes without a mail)
- Date: 2026-12-04
- Deciders: mz (product), agent (mechanism)
- Amends: [ADR 0064](0064-beta-by-invite-code-tied-to-email.md) (decision 1:
  the public links come back), [ADR 0023](0023-sync-across-devices-is-plus.md)
  (no "Free, no account" level for a new user)
- Keeps: [ADR 0047](0047-every-way-in-creates-an-account.md),
  [ADR 0075](0075-plans-sell-memory-not-agents.md) (the 14-day trial gives Pro)
- Tracking issue: the "Launch: one front door" issue in the Launch milestone

## Context

On 2026-12-04 mz wants to start promoting Septena. An audit of the site and
the four first-run renderers found that a visitor gets a different story on
each road in:

- The site says "start" and "wait" on the same card: "Create free account"
  sits above "Hear when it's out". The phone hero says "Notify me at launch".
- A phone visitor cannot install anything. TestFlight is by invite code only
  (ADR 0064), the App Store 1.0 is not submitted, and Android is a Play
  internal track behind a Google Group.
- The launch list stores emails in D1 and nothing ever mails them.
- The pricing buttons say "Notify me at launch", but every new account
  already gets 14 days of Pro, and checkout is closed.
- Ordinary accounts get no mail: no welcome, no trial end.
- The first run says "14 days of Plus", the backend gives Pro.
- A web sign-up has no road to the phone app, and nothing measures a visit
  past the click.

## Decision

1. **The public beta is the launch.** We promote now. We do not wait for the
   App Store 1.0. Every platform with a build is open to everyone:
   - iPhone and iPad: the TestFlight public link is on again.
   - Android: a Play open testing track (no Google Group).
   - Mac: the Developer ID download.
   - Every other device: the web app.
   The invite code, its year of Pro and its seeded beta project stay for the
   people who join with a code (ADR 0064). A public-link tester is an
   ordinary new account: 14 days of Pro, then Free.
2. **One primary action, device-aware, on every page.** One component picks it:
   - iPhone, iPad: TestFlight.
   - Android: the Play opt-in.
   - Mac: the download.
   - Windows, Linux, unknown: "Create free account" in the web app.
   "Open in your browser" is the second action everywhere. This ships now,
   not at the store release (it replaces the timing in site#145).
   `septena.app/get` is the same choice as a short link and a QR code.
3. **The launch list closes.** The form stays only on the Windows and Linux
   pages, where no app installs. Every row on the `launch`, `beta` and `pro`
   lists gets one plain "it's open" mail, once, after mz approves the text.

   Amendment (2026-12-06): The launch list closes without a mail; mz,
   2026-12-06: everyone on it already has the beta. The site removed the mail
   route (septena-site#254, closed as not planned). The `mailed_at` column
   stays unused.
4. **One first run, wherever the person starts.** Store, TestFlight, Play,
   Mac download, web, share invite and agent signup all end in the same
   registry flow (`registry/surfaces.json` `firstRun`):
   account → the trial line → connect your agent → your other devices →
   Today with the starter project. A new person needs an account: there is
   no local-only start (this amends ADR 0023 for new users; local mode stays
   in the engine for existing installs). The "other devices" step shows the
   `septena.app/get` QR code on a large screen and the link on a phone.
5. **Launch on the trial, sell later.** Checkout stays closed and the free
   limits stay log-only. The paid buttons on /pricing say "Start 14 days of
   Pro" and open the web app sign-up, with the checkout notice under them.
   Checkout opens with the App Store 1.0 under issue #727.
6. **Three lifecycle mails for every new account**, from
   `notify@septena.app`, text in the registry, through the humanizer:
   - day 0: welcome, with three links (other devices, connect your agent,
     help);
   - day 11: the trial ends in three days, and what Free keeps;
   - day 14: you are on Free, and what changed.
   Beta-code members keep their own beta mails and get none of these.
7. **The funnel is measured past the click.** The site passes a `ref` (page
   and placement) into the web app and the store links. The backend records
   account created, agent connected, second device and trial end, as counts
   on /admin (ADR 0043), never per person.

## Consequences

- Anyone can install a build that changes twice a week. The first-run, the
  help pages and the "what to expect" page carry the beta framing; the home
  page does not.
- The TestFlight public link has a 10,000-tester limit. Above that, the
  App Store 1.0 is the road.
- Play open testing needs a Play review of each release that goes to the
  track. mz sets up the track by hand.
- The Mac download must carry the current first run before promotion. v0.9.0
  (2026-11-25) predates it, so a Mac release goes first.
- The Claude choice in the first run opens the Claude directory listing. If
  the listing is not live, the step gives the custom connector URL instead.
- A person who joins the public beta and later gets a code keeps their
  account; the code adds the year of Pro to it (ADR 0064 decision 4).
- New copy on the site and in the mails goes through the humanizer skill.

## Links

- Audit: Starlings doc /strategy/website-review-from-visit-to-sign-up-to-upsell
  (2026-11-28) and the 2026-12-04 launch audit in the tracking issue.
- Site: #145, #132, #79, #78, #80, #82, #131.
- App: #810 (onboarding v2), #943 (starter project), #727 (checkout), #493
  (App Store 1.0), #638 (sign-in providers).
