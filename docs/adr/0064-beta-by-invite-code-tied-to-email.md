# 0064. The beta is by invite code, and the thank-you follows the email

- Status: accepted (2026-11-28), amended 2026-11-28 (seeded project, measured use; the day-14 questions and quotes); decision 7 (the checklist is a project) superseded by [ADR 0079](0079-welcome-first-the-beta-checklist-is-not-a-project.md), amended 2026-12-04 (the beta screen stays); decision 5 amended 2026-12-06 (the year starts at the App Store 1.0 release); decision 1 and the seeded-project rule amended by [ADR 0078](0078-every-new-account-is-in-the-beta.md) (every new account is in the beta, the code is a gift); amended 2026-12-22 (the gift is named Plus)
- Date: 2026-11-28
- Deciders: mz (product), agent (mechanism)
- Extends: [ADR 0043](0043-plus-links-and-a-counts-only-admin-page.md) (plan links, admin page),
  [ADR 0045](0045-pro-is-a-real-plan-that-is-only-given.md) (Pro is only given),
  [ADR 0047](0047-every-way-in-creates-an-account.md) (verified email at sign-in)
- Spec: [BETA_ONBOARDING_SPEC.md](../BETA_ONBOARDING_SPEC.md)

## Context

The TestFlight public link lets anyone in, and Codex's first `/beta` page
linked it. mz wants the beta to feel small and chosen, the way cmux runs its
beta: a person types their email and a code on a web page, and the TestFlight
invite arrives in their inbox. mz also wants the beta thank-you (a year of
Pro) to belong to that email, so the account that person makes later, on any
device and with any sign-in, gets it.

An account stores no readable email for Apple, Google or Microsoft sign-in
(ADR 0043): only an email-code identity keeps the address. Sign in with Apple
can also hand us a relay address (Hide My Email) that never matches what the
person typed on the page.

## Decision

1. **Code only.** `/beta` shows an email field and a code field. No page links
   the TestFlight public link, and mz turns that link off in App Store Connect.
2. **Named batch codes.** mz makes codes on the admin page (`/admin`) with a
   label (who it was for), a use limit (50 by default) and an end date (30 days out by default, clear it for none). mz picks
   the word (at least 8 letters, case-insensitive). A code is an invitation,
   not a credential: it is stored readable so the admin page can show it, and
   a rate limit stops guessing. Close and take back work as for plan links.
3. **The backend runs the join.** `POST api.septena.app/v1/beta/join` checks
   the code, adds the email to the TestFlight group through the App Store
   Connect API (Apple sends its own invite mail), writes the beta row, makes
   the person's plan link, and sends our welcome mail. The site page only
   posts to it.
4. **The thank-you follows the email in two ways.**
   - An email grant: at every sign-in that carries a verified email (Apple,
     Google, Microsoft, email code), the backend looks the address up in the
     beta rows and writes the grant entitlement on that account. An email
     code identity that already exists gets the grant at join time.
   - A personal plan link (ADR 0043, one use) in the welcome mail. It covers a
     relay address, an account made before the join, and a different
     address. Whichever path runs first wins, and the other then does nothing.
5. **The grant is Pro, from the join until 12 months after the public
   launch.** Until mz sets the launch date the grant has no end. Setting it
   writes the end date on every beta grant.
6. **The app has no code field and no beta screen.** App Review 3.1.1 holds,
   as for plan links: the claim and the code run on the web only.

## Consequences

- The backend stores the email of each beta tester, readable, to match it at
  sign-in. The privacy page needs a "Beta" block before the first code goes
  out.
- The backend holds an App Store Connect key that can add testers. It is a
  Worker secret, with the App Manager role at most.
- The admin page shows counts per code (joined, signed in, granted), never an
  email in a list. mz finds one tester by typing their address.
- A tester who signs in with a relay address and never opens the welcome mail
  gets no Pro. The second mail (spec §5) reminds them.
- Turning the public link off strands nobody: people who already joined keep
  TestFlight access.

## Amendment (2026-11-28): a seeded project, and measured use

mz decided on 2026-11-28:

7. **The checklist is a project.** When a tester's Pro grant first lands on
   an account, the backend writes one normal project into that account,
   "Septena beta", with the registry notes and one open task per checklist
   item (`registry/beta.json`). It is not locked: the tester can edit, move,
   tick or delete it like any other project. It is written once; a deleted
   project does not come back. It replaces the Beta screen in Settings.
8. **Did it, not only ticked it.** The backend measures, from the account's
   own rows, whether the tester used each part and when they first did. It
   is content-free: a time per item, counts per week, never task text. It
   also measures repeat use (active days in weeks 1, 2 and 4), completed
   agent loops, a normal week's adds, completions and moves to Today, and
   asks one question on day 7 (how disappointed they would be without
   Septena).
9. **mz sees it per tester and in counts.** The Beta card on the admin Plans
   page shows counts per item (did it, ticked it), the activation funnel per
   code, repeat use, medians, and the day-7 answers. A lookup by one email
   (a POST, never a URL) shows one tester. There is still no list of emails.

Consequences of the amendment: the welcome mail says that the beta notes
which parts a tester used and when, never what they wrote. The app shows a
Today card that opens the project, and nothing else. The rules for each
measurement are in the spec, §7.

## Amendment 4 (2026-12-02): Android joins through Google Play

The beta had one road in: TestFlight. Android testers need their own.

16. **The join form asks for a device:** Apple (iPhone, iPad, Mac) or Android.
    `POST /v1/beta/join` takes `platform` (`apple` or `android`, default
    `apple`). One code works for both. A tester who joined on one platform and
    asks for the other gets it added, and keeps the join date.
17. **Google Play is the Android road.** Play lists testers only as Google
    Groups, so the Play internal testing track lists one group, and a join
    adds the email to that group (Cloud Identity Groups API, a service account
    that manages the group). The tester opens the track's opt-in link with the
    Google account of the phone and installs from Play. Google sends no mail,
    so the welcome mail carries the link. The email must be the Google account
    email, which is also the email the Pro year matches.
18. **The group lives on the Centaur Labs Google account**, next to the Play
    developer account (Organization, Centaur Labs OÜ).
19. **Backend settings:** `PLAY_GROUP_NAME` (`groups/<id>`),
    `PLAY_GROUPS_SA_JSON` (service account key) and `PLAY_OPTIN_URL`. Without
    all three, an Android join answers 503 `unavailable`. `beta_testers` gains
    `platform` (`apple` | `android` | `both`). TestFlight feedback import
    stays Apple only.

## Links

- Spec: `docs/BETA_ONBOARDING_SPEC.md`
- Site page: septena/site `app/beta/page.tsx`
- TestFlight upload and group: `scripts/testflight-distribute.mjs`

## Amendment 2 (2026-11-28): the day-14 questions and the quotes

mz decided on 2026-11-28:

10. **One fixed ask for every tester.** On day 14 every tester gets the same
    four questions (spec §8). Only the last one, "what would you tell a
    friend", can be shown, and only with the tester's yes.
11. **Not a condition.** The Pro year never depends on an answer. `/beta`
    says that we will ask for a quote and that it is optional. Every quote
    on the site says the tester got a free year of Pro.
12. **mz may edit a quote down** for the site without asking again. The form
    tells the tester this before they say yes. New words from the tester go
    back to pending.
13. **Own store, not the community worker.** The quotes live with the tester
    rows in `AccountStore`. The old `community-worker` testimonial table
    (Septena Life identities) is not used for the beta. That worker was
    retired in 2026-12 (#1208).

## Amendment 3 (2026-11-29): feedback and the quote on the checklist

mz decided on 2026-11-29:

14. **Two asks join the checklist:** send feedback, and answer the day-14
    questions. They are not app parts, so they name no feature. Testers
    seeded before get them added to their project.
15. **Testers get a floating feedback button** and a top Settings row, with
    diagnostics always on (ADR 0054 amendment 1, `docs/SUPPORT_SPEC.md` §11).

## Amendment 5 (2026-12-04): the beta screen stays

Decision 6 said the app has no beta screen. The first run has one: the
registry step `firstRun` `beta` ("You're in the beta"), shown after sign-in to
an account that holds a beta grant (`GET /v1/beta`). It names the checklist
project, the feedback button and the year of Pro. It takes no code and sells
nothing, so App Review 3.1.1 does not apply to it. The code field and the
claim stay on the web only.

20. **Keep the beta screen.** It shows once, in the first run of a tester's
    account. An account that finished its first run and signs in on another
    device gets "Welcome back" instead (#1233).

## Amendment 6 (2026-12-04): every new account is in the beta

[ADR 0078](0078-every-new-account-is-in-the-beta.md) opens the tester
experience to every account made since 2026-12-04: the beta screen, the
"Septena beta" project, the Today card and the feedback button. `/beta` is a
public page with the code as one optional line. A code adds the year of
Pro, the beta mails and the day-14 questions. The beta screen no longer
names the year of Pro.

## Amendment 7 (2026-12-06): the year starts at the App Store 1.0 release

ADR 0076 calls the public beta "the launch". Decision 5 said "12 months
after the public launch", so the start of the year was not clear. mz decided
on 2026-12-06:

21. **The launch date in decision 5 is the day Septena 1.0 is released on
    the App Store**, not the start of the public beta. Until that day, a beta
    grant is Pro with no end date. mz sets that day on `/admin`, and the
    backend then writes the end date (that day plus 12 months) on every beta
    grant. The mechanism does not change: `launchAt` stays null until mz
    sets it.
22. **Copy names the App Store release.** The `/beta` page, the terms, the
    welcome mail and the launch mail say that the year starts when Septena
    1.0 comes out on the App Store, and that Pro has no end date until then.

## Amendment 8 (2026-12-22): the gift is named Plus

One paid plan is on sale, Plus ([ADR 0093](0093-one-paid-plan.md)), and Pro
has the same limits. A gift named after a plan that nobody can buy confuses
the tester. mz decided on 2026-12-22:

23. **Every surface says "a year of Plus"**: `/beta`, the terms, the mails,
    the claim page, the note under a quote, and the plan in the apps. The
    grant row keeps the code id `pro`, its limits and its dates. The words of
    a Pro grant come from `registry/plans.json`, so every platform follows.
