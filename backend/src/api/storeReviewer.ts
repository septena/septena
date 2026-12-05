import type { Env } from "../env.js";
import { logEvent, randomId } from "../util.js";
import { ipLimitAdd, ipLimitCount } from "../limits/ipLimits.js";
import { sameSecret } from "../shadow/reviewer.js";
import { newTaskId } from "../tools/writeTasks.js";
import { zPushBody, type Op } from "../store/ops.js";
import { storeFor } from "./session.js";

// Store reviewer sign-in (ADR 0055, "Store reviewers", approved by mz on
// 2026-12-05).
//
// App Store and Google Play reviewers must sign in without mz and without a
// mailbox. One fixed address (STORE_REVIEWER_EMAIL) accepts one fixed 6-digit
// code (STORE_REVIEWER_CODE) through the normal email-code flow, on every
// platform. The start call sends no mail for that address. The verify call
// compares the code in constant time and lands in one demo account with sample
// data. Both values are secrets; the address never appears in public copy.
//
// The mode is on only while both secrets are set and well formed. Delete
// STORE_REVIEWER_CODE to turn it off. Wrong codes count against the caller's
// IP like any email code, and against the address: five wrong codes in the
// ten-minute window lock it, the same limit as an ordinary address.

/// The demo account. Fixed, so the admin page can leave it out of every count
/// without a lookup (src/admin/accounts.ts `excludedAccountIds`).
export const STORE_REVIEWER_ACCOUNT_ID = "u_store-reviewer-demo-account";
/// Wrong codes allowed for the reviewer address per window (EMAIL_CODE_MAX_ATTEMPTS).
export const STORE_REVIEWER_MAX_FAILURES = 5;
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT_KEY = "rl:storereviewer";
/// The server writes the sample data as itself.
export const STORE_REVIEWER_SEED_ACTOR = "system:store-reviewer";

/// The reviewer address while the mode is on, else null. Fails closed.
export function storeReviewerEmail(env: Env): string | null {
  const email = env.STORE_REVIEWER_EMAIL?.trim().toLowerCase();
  const code = env.STORE_REVIEWER_CODE?.trim();
  if (!email || !email.includes("@") || !code || !/^\d{6}$/.test(code)) return null;
  return email;
}

/// True when `email` is the reviewer address and the mode is on.
export function isStoreReviewerEmail(env: Env, email: string): boolean {
  const reviewer = storeReviewerEmail(env);
  return reviewer !== null && email.trim().toLowerCase() === reviewer;
}

export type StoreReviewerCheck =
  | { ok: true }
  | { ok: false; status: 401 | 429; error: string; attemptsLeft?: number };

/// Checks the reviewer code. The caller has already checked the per-IP limit
/// and counts a failure against the IP. The code is never logged.
export async function checkStoreReviewerCode(env: Env, code: string, now = Date.now()): Promise<StoreReviewerCheck> {
  const failures = await ipLimitCount(env, LIMIT_KEY, "address", WINDOW_MS, now);
  if (failures >= STORE_REVIEWER_MAX_FAILURES) {
    logEvent("store_reviewer_verify", { ok: false, reason: "locked" });
    return { ok: false, status: 429, error: "too_many_attempts" };
  }
  if (await sameSecret(code.trim(), env.STORE_REVIEWER_CODE!.trim())) {
    logEvent("store_reviewer_verify", { ok: true });
    return { ok: true };
  }
  const after = await ipLimitAdd(env, LIMIT_KEY, "address", WINDOW_MS, now);
  logEvent("store_reviewer_verify", { ok: false, reason: "invalid" });
  if (after >= STORE_REVIEWER_MAX_FAILURES) return { ok: false, status: 429, error: "too_many_attempts" };
  return { ok: false, status: 401, error: "invalid_code", attemptsLeft: STORE_REVIEWER_MAX_FAILURES - after };
}

/// The sample data: two areas, two projects, and tasks in Today, Upcoming,
/// Anytime and the projects. All content is invented. Checked against the
/// push schema like any app push.
export function storeReviewerSeedOps(now = new Date()): Op[] {
  const at = now.toISOString();
  const today = at.slice(0, 10);
  const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const base = `store-reviewer-${randomId(12).replace(/[^A-Za-z0-9_-]/g, "x")}`;
  let n = 0;
  const opId = () => `${base}-${n++}`;
  const taken = new Set<string>();
  const id = () => {
    let v = newTaskId();
    while (taken.has(v)) v = newTaskId();
    taken.add(v);
    return v;
  };

  const ops: Op[] = [];
  const area = (title: string, emoji: string, context: string, position: number) => {
    const areaId = id();
    ops.push({ clientOpId: opId(), op: "upsert", entity: "area", id: areaId, fields: { title, emoji, context, position } });
    return areaId;
  };
  const project = (title: string, areaId: string, notes: string, position: number) => {
    const projectId = id();
    ops.push({
      clientOpId: opId(), op: "upsert", entity: "project", id: projectId,
      fields: { title, status: "active", area: areaId, notes, created: today, position },
    });
    return projectId;
  };
  let position = 0;
  const task = (title: string, fields: Record<string, unknown> = {}) => {
    ops.push({
      clientOpId: opId(), op: "upsert", entity: "task", id: id(),
      fields: {
        title, status: "open", created: today, createdAt: at, touchedAt: at, source: "app",
        position: ++position, ...fields,
      },
    });
  };

  const studio = area("Studio", "🎨", "A small design studio run by one person. Client work comes first on weekdays.", 1);
  const home = area("Home", "🏡", "The flat, the garden and the bills.", 2);
  const site = project("New studio website", studio, "Goal: a five-page site that shows recent work.\nCurrent state: copy drafted, photos not chosen.", 1);
  const garden = project("Spring garden", home, "Goal: the vegetable beds planted by the end of April.", 2);

  task("Reply to the printer about paper samples", { area: studio, today: true, todaySetOn: today });
  task("Choose six photos for the work page", { project: site, today: true, todaySetOn: today });
  task("Water the seedlings", {
    area: home, today: true, todaySetOn: today, scheduled: today,
    recurrenceUnit: "day", recurrenceInterval: 2, recurrenceAfterCompletion: true,
  });
  task("Look into a second monitor", { today: true, todaySetOn: today });
  task("Send the invoice for the poster job", { area: studio, scheduled: day(3) });
  task("Order compost for the beds", { project: garden, scheduled: day(7) });
  task("Draft the About page text", { project: site, notes: "Two short paragraphs about how the studio works. Friendly, no jargon." });
  task("Sketch ideas for the studio logo", { area: studio });
  task("Fix the shed door", { area: home });
  task("Buy seeds for tomatoes and basil", { project: garden });

  zPushBody.parse({ ops });
  return ops;
}

/// Writes the sample data when the demo account holds no project yet: on the
/// first sign-in, and again only if a reviewer deleted every project. Never
/// throws: a sign-in must not fail on this.
export async function seedStoreReviewerAccount(env: Env, userId: string): Promise<boolean> {
  try {
    // The stub's RPC types recurse too deep for tsc here; the shapes are TaskStore's.
    const store = storeFor(env, userId) as unknown as {
      readProjects(status: "all", limit: number): Promise<unknown[]>;
      push(ops: Op[], actor: string, reason: string): Promise<{ result: { results: { status: string }[] } }>;
    };
    const projects = await store.readProjects("all", 1);
    if (projects.length > 0) return false;
    const { result } = await store.push(storeReviewerSeedOps(), STORE_REVIEWER_SEED_ACTOR, "store reviewer sample data");
    const refused = result.results.filter((r) => r.status !== "applied").length;
    logEvent("store_reviewer_seeded", { refused });
    return refused === 0;
  } catch (e) {
    logEvent("store_reviewer_seed_failed", { error: String(e).slice(0, 200) });
    return false;
  }
}
