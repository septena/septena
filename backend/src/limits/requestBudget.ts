import type { Env } from "../env.js";
import { logEvent } from "../util.js";

// The per-account request budget on /v1 and /mcp (ADR 0074 §6, #1172).
//
// The count lives in the account's own TaskStore, in memory, in a fixed
// window. Every authenticated request already asks that object to authorize
// its session (`authorizeSession`), so the count rides on that call and adds
// no request. The few token kinds that do not ask it (agent keys, KV tokens
// from before ADR 0040) count with one `noteRequest` call.
//
// The object runs one call at a time, so the count is exact. The count is not
// stored: when the object restarts, the window starts again at 0. That can
// only let more through, never refuse more.
//
// Log-only first, like ENTITLEMENT_ENFORCE: unless REQUEST_BUDGET_ENFORCE is
// "true", an account over budget logs `limit_would_block` once per window and
// nothing is refused. In log-only mode the extra `noteRequest` call runs after
// the response (waitUntil), so it adds no wait.

/// Requests one account may make in one window.
export const REQUEST_BUDGET_MAX = 1_200;
/// The window of the budget.
export const REQUEST_BUDGET_WINDOW_MS = 60_000;

/// The account's count in the current window.
export interface RequestCount {
  count: number;
  /// When the window ends (ms).
  resetAt: number;
}

/// A fixed-window counter. TaskStore keeps one in memory.
export class RequestWindow {
  private start = 0;
  private count = 0;

  note(now: number): RequestCount {
    const start = now - (now % REQUEST_BUDGET_WINDOW_MS);
    if (start !== this.start) {
      this.start = start;
      this.count = 0;
    }
    this.count += 1;
    return { count: this.count, resetAt: start + REQUEST_BUDGET_WINDOW_MS };
  }
}

export function isRequestBudgetEnforcing(env: Env): boolean {
  return env.REQUEST_BUDGET_ENFORCE === "true";
}

/// The route for the log: method and path, with ids replaced by `:id`, so one
/// route is one value.
export function budgetRoute(method: string, url: string): string {
  const path = new URL(url).pathname
    .split("/")
    .map((seg) => (seg === "" || /^(?:[a-z][a-z-]*|v\d+)$/.test(seg) ? seg : ":id"))
    .join("/");
  return `${method.toUpperCase()} ${path}`;
}

/// The store call for an uncounted request.
export interface BudgetStore {
  noteRequest(now: number): Promise<RequestCount> | RequestCount;
}

export interface BudgetCheck {
  env: Env;
  userId: string;
  route: string;
  /// The count from `authorizeSession`, when the request had one.
  counted?: RequestCount;
  /// The account's TaskStore, for a request without a count.
  store: () => BudgetStore;
  /// Runs work after the response (the execution context's waitUntil).
  background: (work: Promise<unknown>) => void;
  now?: number;
}

/// The 429 for an account over budget (enforce mode only).
export function budgetRefusal(retryAfterSeconds: number): Response {
  return new Response(JSON.stringify({ error: "too_many_requests", retryAfterSeconds }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": String(retryAfterSeconds), "Cache-Control": "no-store" },
  });
}

/// "allow" or a refusal for one counted request. Logs the first request over
/// budget in each window.
function decide(env: Env, userId: string, route: string, c: RequestCount, now: number): Response | null {
  if (c.count <= REQUEST_BUDGET_MAX) return null;
  const enforce = isRequestBudgetEnforcing(env);
  if (c.count === REQUEST_BUDGET_MAX + 1) {
    logEvent(enforce ? "limit_blocked" : "limit_would_block", {
      limit: "requests", userId, route, count: c.count, max: REQUEST_BUDGET_MAX, windowMs: REQUEST_BUDGET_WINDOW_MS,
    });
  }
  if (!enforce) return null;
  return budgetRefusal(Math.max(1, Math.ceil((c.resetAt - now) / 1000)));
}

/// Counts the request against the account's budget. Returns the 429 to send,
/// or null to go on. A failed count lets the request through (fail open): the
/// budget protects the backend, it must not stop sync.
export async function checkRequestBudget(check: BudgetCheck): Promise<Response | null> {
  const { env, userId, route } = check;
  const now = check.now ?? Date.now();
  if (check.counted) return decide(env, userId, route, check.counted, now);
  const count = async () => decide(env, userId, route, await check.store().noteRequest(now), now);
  const failed = (e: unknown) => {
    logEvent("request_budget_failed", { userId, route, error: e instanceof Error ? e.message : String(e) });
    return null;
  };
  if (!isRequestBudgetEnforcing(env)) {
    check.background(count().catch(failed));
    return null;
  }
  try {
    return await count();
  } catch (e) {
    return failed(e);
  }
}
