// From message to issue, and back (factory feedback standard §7). A support
// message links to a tracker issue. When the issue closes as completed, the
// hourly sweep drafts a fix notice for the message. A person reads the draft
// in /admin/feedback and sends it; the backend never sends it. An issue closed
// as not planned drafts nothing.

import type { Env } from "../env.js";
import { logEvent } from "../util.js";
import { supportStoreFor } from "./store.js";

/** `owner/repo#N`. The only form the store keeps. */
export const ISSUE_PATTERN = /^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,100}#[0-9]{1,7}$/;
export const CHANGELOG_URL = "https://septena.app/changelog";
const CHECK_BATCH = 20;
const GITHUB_TIMEOUT_MS = 8_000;

export function issueUrl(issue: string): string {
  const [repo, n] = issue.split("#");
  return `https://github.com/${repo}/issues/${n}`;
}

/** The draft a person sends: what changed and where to read more. No sender data. */
export function fixNoticeDraft(title: string, issue: string): string {
  return `Good news: this is fixed. ${title.trim().slice(0, 200)}\n\nThe fix comes with the next update of Septena. What changed: ${CHANGELOG_URL}\nIssue: ${issueUrl(issue)}`;
}

/** The title of a closed-as-completed issue, or null while it is open, not planned or unreadable. */
export async function completedIssueTitle(env: Pick<Env, "GITHUB_TOKEN">, issue: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  const [repo, n] = issue.split("#");
  try {
    const res = await fetcher(`https://api.github.com/repos/${repo}/issues/${n}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "septena-support",
        ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
      },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const body = (await res.json()) as { state?: string; state_reason?: string | null; title?: string };
    return body.state === "closed" && body.state_reason === "completed" && body.title ? body.title : null;
  } catch {
    return null;
  }
}

/** Cron: draft a fix notice for each linked message whose issue closed as completed. */
export async function draftFixNotices(env: Env, fetcher: typeof fetch = fetch): Promise<number> {
  const stub = supportStoreFor(env);
  if (!stub) return 0;
  let drafted = 0;
  for (const item of await stub.awaitingFix(CHECK_BATCH)) {
    const title = await completedIssueTitle(env, item.issue, fetcher);
    if (!title) continue;
    await stub.setFixDraft(item.id, fixNoticeDraft(title, item.issue));
    drafted += 1;
  }
  if (drafted) logEvent("support_fix_drafts", { drafted });
  return drafted;
}
