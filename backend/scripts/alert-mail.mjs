#!/usr/bin/env node
// Mails the owner when a check after a deploy fails (#1926). It calls
// Cloudflare Email Service directly, not the Worker: the Worker may be the
// thing that is broken.
//
//   FAILED_STEP="Health check" node scripts/alert-mail.mjs
//
// Needs ALERT_MAIL_TO and CLOUDFLARE_API_TOKEN (permission Email Sending:
// Edit). Without one it warns and skips. Neither is printed.

const { ALERT_MAIL_TO: to, CLOUDFLARE_API_TOKEN: token, FAILED_STEP, GITHUB_SHA, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
const ACCOUNT_ID = "1d2ed1f57832a528b7f197b5a9d68d39"; // account_id in wrangler.toml

if (!to || !token) {
  console.log("::warning::Secret ALERT_MAIL_TO or CLOUDFLARE_API_TOKEN is missing. No alert mail was sent.");
} else {
  const step = FAILED_STEP ?? "unknown";
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/email/sending/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "signin@septena.app",
      to,
      subject: `Septena deploy check failed: ${step}`,
      text: [
        `Failed step: ${step}`,
        `Commit: ${GITHUB_SHA ?? "unknown"}`,
        `Run: ${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
        "",
        "The Worker stays deployed. There is no automatic rollback.",
      ].join("\n"),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.success) {
    console.log("Alert mail sent.");
  } else {
    console.error(`::error::The alert mail was not sent: ${res.status} ${JSON.stringify(body?.errors ?? []).slice(0, 300)}`);
    process.exitCode = 1;
  }
}
