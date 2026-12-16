# 0043. Plus is given by link, and the admin page sees counts only

- Status: accepted (2026-11-25), amended 2026-12-09 and 2026-12-14 (a verified sign-in
  address is kept for the lifecycle mails, and the admin accounts table shows it)
- Date: 2026-11-25
- Deciders: mz (product), agent (mechanism)
- Amended by: [ADR 0045](0045-pro-is-a-real-plan-that-is-only-given.md) (a link
  carries a plan, and the page can give one account a plan),
  [ADR 0058](0058-admin-growth-from-daily-snapshots-then-an-event-stream.md)
  (daily history and third-party aggregates)
- Amends: [ADR 0016](0016-sign-in-beyond-apple.md) (how a sign-in subject is
  stored). Implements #198, with one change: the page stores a summary per
  account.

## Context

mz wants to give Plus to people and to see accounts, counts and client
status. An account has no email and no name, so a list of accounts cannot say
who is who, and the grant route needs an account id that no app shows. Sign-in
will have more providers than Apple. Each account is its own Durable Object, so
a page cannot read them all on each load. The privacy page says tasks are
stored for the user alone.

## Decision

- **Plus is given by link** (`https://api.septena.app/plus/<token>`). mz names
  the link, sets how long Plus lasts from the claim (default 12 months, or no
  end) and how many accounts may claim it. Two controls, as in the list links
  of Microsoft To Do: *close* stops new people, *take back* ends Plus for one
  account or for everyone. The label is how mz knows who an account is.
- **The claim runs on the web, with the approval code of ADR 0016.** It works
  for every sign-in provider and every app already installed. A "plus" code
  mints no session. No app gets a code field or a link handler: App Review
  forbids unlocking features in the app by anything but an in-app purchase
  (3.1.1).
- **The admin page shows counts, dates, plans and client versions.** It never
  shows a title, a note, a file name or a name the user typed, and it has no
  "view as user". `TaskStore.accountSummary` is the only source; a new field
  there must pass this rule.
- **Its only writes are Plus links.** Deleting data and refunds stay separate.
- **Cloudflare Access protects it and the Worker checks the Access token.**
  Anything missing answers 404.
- **A sign-in subject is stored hashed for every provider, except an email
  address.** A provider's id is opaque, so a hash finds the account as well.
  An email stays readable because codes and recovery mail go to it. The page
  shows the provider, never the subject.
- **One admin page.** The community worker's `/admin/telemetry` is gone.

## Consequences

- `AccountStore` holds an index: one summary per account, at most a day old,
  written by an hourly cron. Account deletion removes it with the account's
  link claims. A link keeps its count, so deleting an account frees no use.
- A lost link cannot be shown again: only its hash is stored. Make a new one.
- mz cannot find an Apple account from an email address. Until the apps show
  an account id, a person deletes their own account in the app.
- Adding a sign-in provider needs no change to links or to the page. It needs
  a change to the privacy page before it opens.

## Amendment (2026-12-09): a verified sign-in address for the lifecycle mails

mz decided 2026-12-09. Until then only an email-code account got the
lifecycle mails of ADR 0076 decision 6 (welcome, trial ends in three days,
moved to Free): Apple, Google and Microsoft sign-in stored only hashes.

- **The account keeps the verified email of the provider's ID token.** The
  identity stays hashed. The address goes in the account's own `TaskStore`
  (`mail_address`), not in the identity index.
- **Only a verified address.** Google and Microsoft: only when the token marks
  the email verified. Apple's token always counts as verified, relay addresses
  (Hide My Email) included.
- **Stored at sign-in.** A new account stores it at creation. An older account
  stores it at its next provider sign-in. The newest sign-in replaces it.
- **Used for the lifecycle mails and, since 2026-12-14, the admin accounts
  table** (see the next amendment). No other mail. The welcome goes once on account creation through any provider, with
  the same sent-once guard as email sign-in.
- **Deleted with the account.** Account deletion empties the `TaskStore`.
- **The warnings before a deletion use it too** (#734): the service mails
  `lapseWarning` and `inactiveWarning`.
- The privacy page says so (septena/site).

## Amendment (2026-12-14): the accounts table shows the email

mz decided 2026-12-14: in the beta, mz needs to know who uses Septena. The
admin accounts table shows each account's verified address.

- **The same address as the lifecycle mails.** The email-code identity
  first, else the `mail_address` of the last provider sign-in, else none
  (`accountEmail` in `backend/src/admin/accounts.ts`).
- **Kept in the account index.** The hourly sweep writes it into the
  summary with the counts. Account deletion removes the index row.
- **Search finds it.** A search matches any part of the address.
- **Only behind Cloudflare Access.** The page stays the only view. The
  identity index still stores provider subjects hashed.
- The privacy page says so (septena/site).
