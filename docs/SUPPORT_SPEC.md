---
verified: 2026-12-14
owns:
  - Septena/App/SeptenaSettingsView.swift
  - web/src/components/SettingsModal.tsx
  - registry/actions.json
  - backend/src/support
---

# Support spec

**Status:** accepted (2026-11-26). Rests on [ADR 0054](adr/0054-support-lands-in-starlings.md).
Replaces `docs/feedback.md` (deleted 2026-12-03, #1196; in the git history). Milestone: Launch Septena. Label: `track:launch`.

## 1. Goal

A person who needs help writes one message in one form, in the app or on
septena.app. mz answers it in Starlings. The reply reaches the person in the
app, or by a private link for a website sender. No public page or screen
shows an email address, except the privacy policy.

## 2. Today (2026-11-26)

| Surface | Today | After |
|---|---|---|
| Settings ▸ About ▸ Send feedback (iOS, iPadOS, macOS) | `mailto:` in `Septena/App/SeptenaSettingsView.swift` | Native Contact Support form (§4) |
| Settings ▸ About ▸ Send feedback (Android) | `mailto:` in `android/.../ui/SettingsSurfaces.kt` | Native form |
| Settings ▸ About (web client) | `web/src/components/SettingsModal.tsx` | Native form |
| Mac Help menu | Help only | Help, then **Contact Support…** |
| septena.app `/support` | `mailto:` | The website form (§6) |
| septena.app About, brand page, compare pages, help "write to us" | `mailto:` from `lib/site.ts` `CONTACT_EMAIL` | Link to `/support` |
| septena.app privacy policy | `mailto:` | mz@centaur-labs.io (the one address) |
| App Store text (`docs/APPSTORE-SEPTENA.md`, site `content/appstore-review.json`) | "write to mz@envisioning.com" | "use Contact Support in Settings" |
| `SECURITY.md` | personal email | GitHub private vulnerability reporting |

The interim fix (2026-11-26) changed every remaining address to
mz@centaur-labs.io. The phases below remove them.

## 3. Shape

```
iOS / iPadOS / macOS / Android / web client
   │  POST /v1/support/messages
   ▼
api.septena.app (backend/)  ── SupportStore (Durable Object): the conversation
   │  POST /api/support/app-intake   (signed "intake")
   ▼
septena.starlings.work  ── intake record, one private thread per sender, Inbox row
   │  POST /v1/support/replies       (signed "reply")
   ▼
api.septena.app  ── stores the reply, mails a notice, the app shows it

septena.app /support form
   │  POST /api/forms/contact   (CORS: septena.app, www.septena.app)
   ▼
septena.starlings.work  ── same intake record; Starlings mails a private link
```

Both doors end on the same Starlings intake record. mz answers both in the
same Inbox.

## 4. The app form

One entry point per client: `Support.open()`. It is called from:

- Settings ▸ About ▸ **Contact Support** (the registry surface
  `send_feedback` becomes `contact_support`).
- The Mac Help menu: **Contact Support…**, a registry action
  (`registry/actions.json`, `support.open`), after Help.
- Get help on error alerts (`StoreHealthNotice`, sync failures) on every client (SUP5, §12). It
  opens the form with **Include diagnostics** on.

The screen has two parts:

1. **Your conversation.** Earlier messages and replies, oldest first. Empty
   on first use. An unread reply shows a dot on the Contact Support row.
2. **New message.**
   - Message: multi-line, required, 1 to 4,000 characters.
   - Email: shown only when signed out, and then required. Signed in, the
     account email is used and not shown.
   - **Include diagnostics**: a toggle, off *(default)*. Below it, one line
     that lists what it adds.
   - A link to Help above the field: "Most answers are in Help."
   - Send. On success the message joins the conversation. On failure the text
     stays in the field with an error and Try Again (no state without an
     exit).

Presentation: a sheet on iPhone and iPad, a window sheet on Mac, a full
screen on Android, a modal on the web client. Same fields, same order, same
words on every client. Copy lives in the registry with its translations and
goes through the humanizer skill.

### Diagnostics

Only when the toggle is on, per message. Never task, project or area content,
titles or notes.

- platform, OS version, device model
- app version and build
- signed in or not, plan
- last sync time, last sync error code and its request id
- `StoreHealthState` failure count

## 5. The backend

New module `backend/src/support/`. Storage: one SQLite Durable Object,
`SupportStore` (`src/support/store.ts`), for every sender *(default, changed
from a D1 database while building #675: a Durable Object needs no resource
made by hand, deploys with its migration, and its single writer keeps
`message_id` idempotency simple; mz can overrule)*. A conversation that
moves to an account keeps an alias, so a Starlings reply to the old ref
lands on the account.

### Who is the sender

- **Signed in:** the bearer token. `reporter.ref` is `user:<userId>`.
- **Signed out:** the app makes a random 32-byte support key on first send
  and keeps it in the keychain (Apple) or encrypted preferences (Android) or
  `localStorage` (web). It sends `X-Septena-Support-Key`. `reporter.ref` is
  `install:<sha256(key)>`. The backend stores only the hash. Email is
  required.
- A person who signs in later keeps the signed-out conversation: the app
  sends the key once with the token, and the backend moves the rows to the
  user *(default)*.

### Routes

| Route | Caller | Does |
|---|---|---|
| `POST /v1/support/messages` | apps | Validates (Zod), stores, forwards to Starlings. Body: `message_id` (uuid, the idempotency key), `text`, `email?`, `diagnostics?`. Answers 202 with the stored message |
| `GET /v1/support/messages` | apps | The sender's conversation and the unread count |
| `POST /v1/support/read` | apps | Marks replies read |
| `POST /v1/support/replies` | Starlings | Verifies the `reply` signature, stores the reply (idempotent on `message_id`), mails a notice |

- **Rate limit:** the existing pattern, 5 messages a minute and 30 a day per
  `reporter.ref`, and per IP for signed-out senders.
- **Forwarding:** `kind: "report"` when diagnostics are on, else
  `"message"`. `report.platform` is `ios`, `ipados`, `macos`, `android` or
  `web`. The signature is HMAC-SHA256 of `intake.<timestamp>.<rawBody>` with
  `APP_INTAKE_KEY` (a wrangler secret, 64 hex, decoded to 32 bytes). The sign,
  verify and reply check are the factory's `lib/app-intake.ts`, vendored in
  `backend/src/vendor/factory/`.
- **Starlings down:** the row stays `pending`. The hourly cron sends pending
  rows again, oldest first. The app shows the message as sent: it is stored.
- **Reply notice:** when the sender has an email, the backend mails it
  through the `EMAIL` binding: the reply text, and "Open Septena, Settings,
  About, Contact Support to answer." *(default: the mail carries the reply
  text)*. It is sent from `noreply@septena.app`. A signed-in sender also gets a push on their iPhone, iPad and Mac (SUP5): the title is
  registry `support.copy.replyPush`, it holds no reply text, and a tap opens Contact Support. A
  signed-out sender gets the mail only. *(Default: Android, web and desktop get no reply push, because
  Android has no FCM client and web and desktop have no push channel. They keep the mail and the
  unread dot.)*
- **Retention:** 365 days, then the cron deletes the rows.
- Never log a message body, an email or a support key.

## 6. The website form

septena.app `/support` keeps its help search and gets the form: name, email,
message, and the help pages that match before Send. It posts to
`https://septena.starlings.work/api/forms/contact`. Starlings mails the
sender a private link to the conversation, in English. The page carries
`from=site` and the site version, as Starlings' own support page does.

Help's "write to us" (`components/help-answered.tsx`) links to
`/support?from=help&page=<href>`.

## 7. Starlings

Work in `envisioning/starlings`:

1. Open the app channel for the `septena` workspace: `APP_INTAKE_KEY` and
   `APP_INTAKE_REPLY_URL = https://api.septena.app/v1/support/replies`.
2. Widen `appIntakeReportSchema.platform` with `ipados`, `macos`, `web`, and
   `appIntakeReporterSchema` with an optional `email`, so a member can see
   who wrote. A contract change on both sides.
3. A `contact` entry in `packages/contracts/src/deployment-forms.ts` for
   `septena`: `files: 'thread'`, origins `https://septena.app` and
   `https://www.septena.app`, an English mail.

## 8. Phases and issues

| Phase | Repo | Issue | Depends on |
|---|---|---|---|
| S0 | septena | ADR 0054, this spec, `SECURITY.md`, interim address fix | none |
| ST1 | envisioning/starlings | #1430 Septena app channel and contact form | none |
| SUP1 | septena | #675 Backend support routes | ST1 for a live round trip |
| SUP2 | septena | #676 Native Contact Support on every client | SUP1 |
| SUP3 | septena-site | septena-site#41 `/support` form, no address on any page | ST1 |
| SUP4 | septena + septena-site | septena-site#42 App Store text | SUP2, SUP3 |
| SUP5 | septena | #677 Get Help on error alerts, push on reply (shipped 2026-12-10) | SUP2 |
| SUP6 | septena + site | §11: screenshots, beta feedback, TestFlight, one queue | SUP2 |

## 9. What mz does by hand

- Turn on the Support work module for the Septena workspace in Starlings
  Admin, if ST1 cannot do it in code.
- Check the sender address of Starlings' mail for Septena.
- Upload the App Store text after SUP4 (App Store uploads are mz's).

## 10. Open questions

| Question | Default |
|---|---|
| Where conversations are stored | One `SupportStore` Durable Object (changed from a new D1 database, #675) |
| Diagnostics toggle starts on or off | Off |
| Reply notice mail carries the reply text | Yes |
| A signed-out conversation moves to the account at sign-in | Yes |
| Help pages matched in the app before Send | Later; v1 shows a link to Help |

## 11. Screenshots, beta feedback, TestFlight and one queue

mz, 2026-11-29 ([ADR 0054](adr/0054-support-lands-in-starlings.md)
amendment 1). Status: accepted.

### 11.1 A screenshot on every message

- Contact Support gets **Add screenshot** on every client, for everyone. The
  app takes a picture of its own window as the form opens (no system
  permission) and shows it as a thumbnail. The sender keeps it, removes it,
  or picks another image. One image per message, PNG or JPEG, at most 5 MB.
- The web client cannot take a picture of its own page without a library or
  a screen-share permission prompt, so it adds neither. On the web the sender
  chooses an image or pastes one into the form.
- `POST /v1/support/messages` takes `screenshot: { type, data }` (base64).
  The backend stores the bytes in R2 (`ATTACHMENTS`, key
  `support/<message_id>.<ext>`) and deletes them with the row at retention.
- Starlings gets a link to the image, not the bytes:
  `https://api.septena.app/admin/feedback/<id>/screenshot`, behind Cloudflare
  Access. The Starlings wire (§7) does not change.

### 11.2 Beta feedback

For an account in the beta: a code tester's ([ADR 0064](adr/0064-beta-by-invite-code-tied-to-email.md)) or an account in the open beta, which is every account made since 2026-12-04 ([ADR 0078](adr/0078-every-new-account-is-in-the-beta.md)). `GET /v1/beta` answers `member: true` for both:

- **A floating feedback button** on every screen. It opens Contact Support
  with the screenshot of the screen the tester was on. A long press (right
  click on Mac and desktop) offers Hide. Settings brings it back.
- **A top row in Settings**, Send Beta Feedback, that opens the same form.
- **On Mac:** Help ▸ Send Beta Feedback…, from the registry action
  `app.betaFeedback`.
- **On Windows and Linux:** Help ▸ Send Beta Feedback… in the window's menu
  bar (testers only), Ctrl+Alt+F (the shortcut of `app.betaFeedback`) and the
  Settings ▸ Beta row open the form.
  The button sits at the bottom trailing corner and wears the same Jabuticaba
  disc as the other clients.
- **Diagnostics are always on and the toggle is hidden** for a tester. The
  privacy policy and the `/beta` page say so. Everybody else keeps the
  toggle, off by default (§4).
- The backend marks a message `beta` when the sender's account is in the
  beta, by code or open. It never trusts the client for this.

### 11.3 What diagnostics hold

Everything about the device, the app and the account. Never task content:
task titles and notes reach us only through the screenshot, which the sender
sees before Send.

- §4's list, plus: locale, time zone, the screen the sender was on, the id
  of the open task, app log lines of the session (at most 16,000
  characters; the apps never log task text), network type, free disk,
  appearance, window size, pending writes.
- `extra`: up to 40 more platform keys, each a string, number or boolean.

### 11.4 TestFlight feedback

TestFlight lets a tester send a screenshot and a comment, and sends crash
reports. An hourly job reads both from the App Store Connect API
(`betaFeedbackScreenshotSubmissions`, `betaFeedbackCrashSubmissions`) for
app `ASC_APP_ID` and stores each one as an inbound message with source
`testflight`. It copies the screenshot into R2 (Apple's URLs expire) and
forwards it to Starlings like an app message. The tester's email decides the
sender: a beta tester's account gets `user:<id>`, so a reply shows in their
app. Anyone else gets `testflight:<sha256 of the email>`.

It uses the App Store Connect key the beta join already uses (`ASC_*`,
ADR 0064), so it needs no new secret. Without that key the job does nothing.

### 11.5 One queue

`SupportStore` is the one queue for every inbound item: app messages, beta
feedback and TestFlight. Each row has `source` (`app`, `beta`,
`testflight`) and `status` (`new`, `working`, `done`, `closed`).
`/admin/feedback` lists the queue, newest first, with the screenshot, the
diagnostics and a status form. Starlings stays where mz writes replies.

Later (issue): agent access to the queue, so Claude can pick up a bug, make
the GitHub issue or the fix, and set the status.

## 12. Request id, Get help and linked issues

Factory feedback standard §2 and §7 (#1190). Status: accepted.

- **Request id.** Every answer of the backend carries `X-Request-Id`
  (`req_` and 16 random characters; the web client may read it, CORS exposes
  it). A client keeps the id of its last failed request (status 400 or
  higher) for 10 minutes, in memory only.
- **Get help.** An error notice that a person can act on has a **Get help**
  button (registry `support.copy` `getHelp`). It calls the support door.
  `POST /v1/support/messages` takes `request_id`, always, with no switch. The
  backend stores it and the forward adds a `Request id:` line.
  Done on every client: web (the sync error line), Apple (`StoreHealthNotice` in SwiftUI and the Mac
  `NSAlert`, the sync error line), Android (the failed sync line in Settings) and desktop (the failed
  sync line). Each reads the id from the answer of its network layer: Apple in `TaskBackendClient`,
  Android and desktop in the shared transport. A failed support call does not replace the id.
  *(Default: the help match before Send, from the first design, is dropped, because septena.app
  `/support` matches nothing; the form keeps its "Most answers are in Help" link.)*
- **Issue link.** A message has `issue` (`owner/repo#N`). The factory run or
  a person sets it in `/admin/feedback`.
- **Fix notice draft.** The hourly sweep reads each linked open message's
  issue from GitHub. When it closed as completed, the sweep stores a draft:
  the issue title, the changelog link, the issue link. `/admin/feedback`
  shows it. A person sends it from Starlings; the backend sends nothing. An
  issue closed as not planned drafts nothing. *(Default: the draft does not
  wait for the release, and carries no version number, because the backend
  does not know which release ships the fix.)*
