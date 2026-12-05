# 0073. Widgets write and refresh on their own, through their own session and a widget push

- Status: accepted
- Date: 2026-12-01
- Deciders: mz (approved the widgets v2 plan, 2026-12-01)
- Builds on: [ADR 0002](0002-own-backend-replaces-icloud.md),
  [ADR 0034](0034-companion-devices-get-a-limited-session.md),
  [ADR 0036](0036-plan-ladder-one-agent-then-three.md),
  [ADR 0040](0040-sessions-survive-lost-replies-and-end-on-reuse.md),
  [ADR 0050](0050-septena-publishes-its-agent-contract.md)

## Context

A check-off in an Apple widget does not leave the device until the app runs.
`CompleteTaskWidgetIntent` runs in the widget extension. The extension has no
task store and no network code, so it writes the task id into a queue in the
app group, and the app drains the queue when it starts. Other devices and
agents see the tick late, or never if the app stays closed.

A change from another device or an agent does not reach a widget either. Only
the app writes the widget snapshot, and the snapshot changes only when the app
runs.

The extension cannot use the app's session. A refresh token rotates on every
renewal, and a retired token that comes back ends the whole session
(ADR 0040). Two processes that renew one token sign each other out.

The backend already has what a thin client needs: a separate session for a
companion device (`POST /v1/auth/device`), task verbs with idempotency keys
(`/v1/tasks/:id/complete`), and an APNs sender (`backend/src/api/apns.ts`).
It sends no push to Android.

## Decision

1. **Own session.** The app mints a separate companion session for its widget
   extensions with `POST /v1/auth/device`, as it does for the watch. The app
   stores the refresh token in a Keychain item that the app and its
   extensions share (the app group as the access group). Only the extension
   renews it. The app never reads it for its own calls. The session shows in
   Devices & Access under the device that minted it, as "Widgets" in that
   device's row (amended 2026-12-01, see below). It takes no sync device slot. It gets the companion scope when the scope
   is enforced (CD2, #358).
2. **Write through.** A widget or control write calls a `/v1/tasks` verb
   directly, with an idempotency key. When the call fails (no network, no
   session), the write goes into the app-group queue. A queued write leaves
   the queue in exactly one way: the process that takes it under a file lock
   owns it. The app sends what it takes through `TaskMutator`; the extension
   sends what it takes through the verb. A write that reached the server is
   never also sent by the app.
3. **Server view.** A new route, `GET /v1/tasks/widget`, returns the widget
   snapshot in the wire shape of `registry/shell-conformance/widget-snapshot.json`.
   The server computes list membership with the same rules as the other
   `/v1/tasks` views. An extension uses it when its snapshot is stale or a
   push arrives. A snapshot carries `updatedAt` and `source`; the newer one
   wins, and the app's own snapshot replaces a server one when the app runs.
4. **Widget push.** After a committed change, the account's store sends one
   "content changed" push to every registered widget token, at most once per
   `push.coalesceSeconds` (`registry/widgets.json`). Apple: WidgetKit push
   updates (`WidgetPushHandler`, APNs push type `widgets`), with the APNs key
   the backend already holds. Android: a Firebase Cloud Messaging data
   message, after which the app syncs and redraws its widgets. The push
   carries no task data. Every plan gets it (ADR 0036: speed is not for sale).
5. **Fallback.** Every widget also asks for a timeline reload every
   `push.fallbackRefreshMinutes`, so a lost push costs minutes, not a day.

## Consequences

- A check-off from a widget, a control or the Lock Screen reaches every device
  in seconds, with the app closed.
- Changes from agents and other devices show on widgets without opening the
  app.
- The backend gains one read route, one verb (`reopen`) and a push channel.
  The route and the verb join the agent contract (`gen:contract`).
- Android gains its first push dependency, `firebase-messaging`, and the
  backend a Google service account secret. The reason: Android has no other
  way to wake an app for a widget. Without the secret the backend sends
  nothing to Android, and the Android widgets fall back to the periodic
  refresh.
- Each device with widgets holds one more session. A stolen extension token
  can do what a companion can do, and one sign-out ends it.
- The Mac download (Developer ID) has no app group today. If its profile
  cannot share the Keychain item, that build keeps the queue-only path until
  it can. This is a build gap, not a product rule.
- Two snapshot builders exist: the app (local store) and the server. They can
  disagree for one refresh. The app's next publish settles it.

## Links

`docs/WIDGETS_V2_SPEC.md`, `docs/TASK_WIDGETS_SPEC.md` (superseded),
`docs/COMPANION_DEVICES_SPEC.md`, `backend/src/api/apns.ts`, #358, #535.

## Amendment (2026-12-01, mz decision, #1119)

A widget session has no row of its own in Devices & Access. It shows under
the device that minted it. This replaces "<device> widgets" in decision 1.

- `POST /v1/auth/device` records the calling session as the parent of the new
  session. The app sends `{"kind": "widgets"}` for a widget session. A session
  minted with an empty body counts as widgets when its client name ends in
  `-widgets`. The watch keeps its own row.
- `GET /v1/access` lists one row per device. A device's widget sessions are
  in its `widgets` list. Old apps ignore the new field and show one row per
  device.
- Ending the parent session (sign-out, sign-out from another device, a reused
  token) also ends its widget sessions. A widget session alone signs out with
  `DELETE /v1/access/devices/:sid`, from the device row's detail.
- The link lives in the user's Durable Object (`session_parents`), made on the
  next object start. No D1 migration.
