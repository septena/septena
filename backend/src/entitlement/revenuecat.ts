import { z } from "zod";
import type { Env } from "../env.js";
import { storeFor } from "../api/session.js";
import { passForProduct, planForProduct } from "./apple.js";
import { addCalendarYears, capSandboxExpiry, isRowActive, isSandboxRow, type EntitlementRow, type EntitlementStatus, type PaidPlanId } from "./entitlement.js";

// RevenueCat webhooks and subscriber sync -> entitlement rows (ADR 0060, ADR 0061, #726).
//
// Maps store values (`APP_STORE` / `MAC_APP_STORE` -> `apple`, `PLAY_STORE` -> `google`,
// `STRIPE` / `RC_BILLING` -> `stripe`) and environments (`PRODUCTION` -> `Production`,
// `SANDBOX` -> `Sandbox`) onto the server's `entitlements` Durable Object rows so plan gates
// and `/admin` metrics stay store-agnostic.

export type RevenueCatSource = "apple" | "google" | "stripe";

export const zRevenueCatEvent = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    app_user_id: z.string().optional(),
    original_app_user_id: z.string().optional(),
    aliases: z.array(z.string()).optional(),
    transferred_from: z.array(z.string()).optional(),
    transferred_to: z.array(z.string()).optional(),
    product_id: z.string().optional(),
    new_product_id: z.string().optional(),
    entitlement_id: z.string().nullable().optional(),
    entitlement_ids: z.array(z.string()).nullable().optional(),
    period_type: z.string().nullable().optional(),
    purchased_at_ms: z.number().nullable().optional(),
    expiration_at_ms: z.number().nullable().optional(),
    grace_period_expiration_at_ms: z.number().nullable().optional(),
    event_timestamp_ms: z.number().nullable().optional(),
    store: z.string().optional(),
    environment: z.string().optional(),
    transaction_id: z.string().nullable().optional(),
    original_transaction_id: z.string().nullable().optional(),
    cancel_reason: z.string().nullable().optional(),
    expiration_reason: z.string().nullable().optional(),
  })
  .passthrough();

export const zRevenueCatWebhook = z
  .object({
    api_version: z.string().optional(),
    event: zRevenueCatEvent,
  })
  .passthrough();

export type RevenueCatEvent = z.infer<typeof zRevenueCatEvent>;

const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/// Maps RevenueCat store names onto the three paid sources (`src/admin/accounts.ts`).
/// Grants (`PROMOTIONAL`) and unsupported stores stay out of RevenueCat rows.
export function revenueCatSource(store?: string): RevenueCatSource | null {
  switch (store?.toUpperCase()) {
    case "APP_STORE":
    case "MAC_APP_STORE":
      return "apple";
    case "PLAY_STORE":
      return "google";
    case "STRIPE":
    case "RC_BILLING":
      return "stripe";
    default:
      return null;
  }
}

/// Normalizes RevenueCat's environment string to match `isCustomerRow` (`Production` vs `Sandbox`).
export function revenueCatEnvironment(envStr?: string): "Production" | "Sandbox" | null {
  switch (envStr?.toUpperCase()) {
    case "PRODUCTION":
      return "Production";
    case "SANDBOX":
      return "Sandbox";
    default:
      return null;
  }
}

/// Checks `REVENUECAT_ENVIRONMENTS` (or falls back to `APPLE_IAP_ENVIRONMENTS`), case-insensitively.
export function isRevenueCatEnvironmentAllowed(env: Env, envStr?: string): boolean {
  const normalized = revenueCatEnvironment(envStr);
  if (!normalized) return false;
  const raw = env.REVENUECAT_ENVIRONMENTS ?? env.APPLE_IAP_ENVIRONMENTS;
  const allowed = list(raw).map((s) => s.toUpperCase());
  return allowed.includes(normalized.toUpperCase());
}

/// Finds the Septena user id (`u_...`) among RevenueCat's id fields.
export function revenueCatUserId(
  event: Pick<RevenueCatEvent, "app_user_id" | "original_app_user_id" | "aliases">,
  userIdRe: RegExp,
): string | null {
  const candidates = [event.app_user_id, event.original_app_user_id, ...(event.aliases ?? [])];
  for (const id of candidates) {
    if (typeof id === "string" && userIdRe.test(id)) return id;
  }
  return null;
}

/// Resolves the paid plan from canonical product ids first, then falls back to
/// RevenueCat entitlement ids (`pro` > `plus`) for Stripe / Web Billing prices.
export function revenueCatPlan(
  event: Pick<RevenueCatEvent, "product_id" | "entitlement_id" | "entitlement_ids">,
): PaidPlanId | null {
  if (event.product_id) {
    const byProduct = planForProduct(event.product_id);
    if (byProduct) return byProduct;
  }
  const ids = new Set<string>();
  if (event.entitlement_id) ids.add(event.entitlement_id.toLowerCase());
  for (const id of event.entitlement_ids ?? []) ids.add(id.toLowerCase());
  if (ids.has("pro")) return "pro";
  if (ids.has("plus")) return "plus";
  return null;
}

/// Identifies one-time Plus passes from registry product id or RevenueCat
/// non-renewing/non-subscription purchase metadata without an expiration timestamp (ADR 0088).
export function revenueCatPass(
  event: Pick<RevenueCatEvent, "product_id" | "type" | "period_type" | "expiration_at_ms">,
  plan: PaidPlanId | null,
): { plan: PaidPlanId; years: number | null } | null {
  if (event.product_id) {
    const pass = passForProduct(event.product_id);
    if (pass) return pass;
  }
  if ((event.type === "NON_RENEWING_PURCHASE" || event.period_type === "NON_RENEWING") && plan === "plus" && event.expiration_at_ms == null) {
    return { plan: "plus", years: null };
  }
  return null;
}

export function revenueCatRowId(
  source: RevenueCatSource,
  event: Pick<RevenueCatEvent, "original_transaction_id" | "transaction_id" | "id">,
): string {
  return `${source}:${event.original_transaction_id || event.transaction_id || event.id}`;
}

export interface RevenueCatRowOptions {
  source: RevenueCatSource;
  environment: "Production" | "Sandbox";
  plan: PaidPlanId;
  pass: { plan: PaidPlanId; years: number | null } | null;
  now?: number;
  existingExpiresAt?: number | null;
  stackFrom?: number;
}

function resolveExpiresAt(event: RevenueCatEvent, opts: RevenueCatRowOptions, signedAt: number): number | null {
  if (event.expiration_at_ms != null) return event.expiration_at_ms;
  if (opts.pass) {
    if (opts.pass.years === null) return null;
    if (opts.existingExpiresAt != null) return opts.existingExpiresAt;
    const base = Math.max(event.purchased_at_ms ?? signedAt, opts.stackFrom ?? 0);
    return addCalendarYears(base, opts.pass.years);
  }
  return opts.existingExpiresAt ?? null;
}

/// Converts a RevenueCat webhook event into an `EntitlementRow`, or returns null
/// for informational/unhandled events.
export function revenueCatRow(
  event: RevenueCatEvent,
  opts: RevenueCatRowOptions,
): Omit<EntitlementRow, "updatedAt"> | null {
  const now = opts.now ?? Date.now();
  const signedAt = event.event_timestamp_ms ?? now;
  let expiresAt = resolveExpiresAt(event, opts, signedAt);
  let status: EntitlementStatus;

  switch (event.type) {
    case "INITIAL_PURCHASE":
    case "RENEWAL":
    case "UNCANCELLATION":
    case "SUBSCRIPTION_EXTENDED":
    case "NON_RENEWING_PURCHASE":
    case "SUBSCRIPTION_PAUSED":
      status = expiresAt === null || expiresAt > now ? "active" : "expired";
      break;
    case "PRODUCT_CHANGE":
      // PRODUCT_CHANGE is informational: scheduled downgrades keep the current
      // product until RENEWAL, while immediate upgrades arrive via RENEWAL /
      // INITIAL_PURCHASE / POST /v1/entitlement/apple. Writing PRODUCT_CHANGE's
      // old product_id and expiration_at_ms would overwrite a freshly upgraded Pro row.
      return null;
    case "BILLING_ISSUE":
      if (event.grace_period_expiration_at_ms && event.grace_period_expiration_at_ms > now) {
        status = "grace";
        expiresAt = event.grace_period_expiration_at_ms;
      } else {
        status = "billing_retry";
        expiresAt = expiresAt ?? now;
      }
      break;
    case "CANCELLATION":
      if (event.cancel_reason === "CUSTOMER_SUPPORT") {
        status = "revoked";
      } else if (event.cancel_reason === "BILLING_ERROR") {
        if (event.grace_period_expiration_at_ms && event.grace_period_expiration_at_ms > now) {
          status = "grace";
          expiresAt = event.grace_period_expiration_at_ms;
        } else {
          status = "billing_retry";
          expiresAt = expiresAt ?? now;
        }
      } else if (event.cancel_reason === "DEVELOPER_INITIATED" && (event.expiration_at_ms == null || event.expiration_at_ms <= signedAt)) {
        status = "revoked";
      } else {
        status = expiresAt === null || expiresAt > now ? "active" : "expired";
      }
      break;
    case "EXPIRATION":
      if (event.expiration_reason === "CUSTOMER_SUPPORT") {
        status = "revoked";
      } else {
        status = "expired";
        expiresAt = event.expiration_at_ms ?? opts.existingExpiresAt ?? now;
      }
      break;
    default:
      return null;
  }

  // A sandbox purchase never gives more than SANDBOX_MAX_MS from its purchase.
  expiresAt = capSandboxExpiry(expiresAt, event.purchased_at_ms ?? signedAt, opts.environment);
  if (status === "active" && expiresAt !== null && expiresAt <= now) status = "expired";

  return {
    id: revenueCatRowId(opts.source, event),
    source: opts.source,
    productId: event.product_id ?? null,
    plan: opts.plan === "pro" ? "pro" : null,
    expiresAt,
    originalTransactionId: event.original_transaction_id ?? event.transaction_id ?? null,
    status,
    environment: opts.environment,
    note: `rc:${event.type}${event.cancel_reason ? `/${event.cancel_reason}` : ""}`,
    signedAt,
  };
}

// ---- RevenueCat REST v1 subscriber reconciliation ----

interface RcApiSubscription {
  store?: string;
  is_sandbox?: boolean;
  expires_date?: string | null;
  grace_period_expires_date?: string | null;
  billing_issues_detected_at?: string | null;
  refunded_at?: string | null;
  unsubscribe_detected_at?: string | null;
  purchase_date?: string | null;
  original_purchase_date?: string | null;
  store_transaction_id?: string | null;
}

interface RcApiNonSubscription {
  id?: string;
  store?: string;
  is_sandbox?: boolean;
  purchase_date?: string | null;
  store_transaction_id?: string | null;
  refunded_at?: string | null;
}

interface RcApiEntitlement {
  product_identifier?: string | null;
}

interface RcSubscriberResponse {
  subscriber?: {
    subscriptions?: Record<string, RcApiSubscription>;
    non_subscriptions?: Record<string, RcApiNonSubscription[]>;
    entitlements?: Record<string, RcApiEntitlement>;
  };
}

const parseIsoMs = (v?: string | null): number | null => {
  if (!v) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

/// Finds a provisional non-subscription pass row created by REST v1 sync
/// when `store_transaction_id` was omitted, so a later webhook or JWS upload
/// can adopt its computed expiry cleanly and remove the provisional row.
export function findProvisionalPassRow(
  existing: EntitlementRow[],
  source: RevenueCatSource,
  productId: string | null | undefined,
): EntitlementRow | undefined {
  if (!productId) return undefined;
  return existing.find((r) => r.id.startsWith(`rcnon:${source}:`) && r.productId === productId);
}

/// Computes pass replay preservation or stacking from existing DO rows so
/// repeated non-renewing syncs stay idempotent and early extensions stack (ADR 0061).
export function passOptionsFromRows(
  existing: EntitlementRow[],
  rowId: string,
  hasExpiry: boolean,
  isPass: boolean,
  now = Date.now(),
): { existingExpiresAt?: number | null; stackFrom?: number } {
  if (hasExpiry || !isPass) return {};
  const same = existing.find((r) => r.id === rowId);
  if (same && same.expiresAt !== null) return { existingExpiresAt: same.expiresAt };
  const activePlusEnd = existing
    .filter((r) => r.id !== rowId && r.plan !== "pro" && r.source !== "trial" && !isSandboxRow(r) && r.expiresAt !== null && isRowActive(r, now))
    .reduce((max, r) => Math.max(max, r.expiresAt ?? 0), 0);
  return activePlusEnd > 0 ? { stackFrom: activePlusEnd } : {};
}

function entitlementIdsForProduct(
  entitlements: Record<string, RcApiEntitlement> | undefined,
  productId: string,
): string[] {
  if (!entitlements) return [];
  const ids: string[] = [];
  for (const [entId, info] of Object.entries(entitlements)) {
    if (info?.product_identifier === productId) ids.push(entId);
  }
  return ids;
}

export class RevenueCatApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/// Fetches a subscriber's purchases from RevenueCat REST v1 and reconciles them
/// into the user's `TaskStore` Durable Object.
export async function syncRevenueCatSubscriber(
  env: Env,
  userId: string,
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
  opts: { revokeMissing?: boolean } = {},
): Promise<{ synced: number }> {
  const secret = env.REVENUECAT_SECRET_KEY;
  if (!secret) throw new RevenueCatApiError(503, "revenuecat_not_configured");
  const res = await fetchFn(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: {
      Authorization: `Bearer ${secret}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new RevenueCatApiError(502, `revenuecat_http_${res.status}`);
  }
  const payload = (await res.json()) as RcSubscriberResponse;
  const sub = payload.subscriber;
  if (!sub) return { synced: 0 };

  const store = storeFor(env, userId);
  const existing = await store.entitlements();
  let synced = 0;
  const seenRowIds = new Set<string>();

  for (const [productId, s] of Object.entries(sub.subscriptions ?? {})) {
    const source = revenueCatSource(s.store);
    const envRaw = s.is_sandbox ? "SANDBOX" : "PRODUCTION";
    const environment = revenueCatEnvironment(envRaw);
    if (!source || !environment || !isRevenueCatEnvironmentAllowed(env, envRaw)) continue;
    const plan = revenueCatPlan({
      product_id: productId,
      entitlement_ids: entitlementIdsForProduct(sub.entitlements, productId),
    });
    if (!plan) continue;

    const txId = s.store_transaction_id ? String(s.store_transaction_id) : null;
    // Reuse a canonical webhook row for this source+product if one already exists,
    // otherwise use a stable synthetic key (`rcsub:<source>:<productId>`) so renewals
    // never create duplicate rows when REST v1's `store_transaction_id` rotates.
    const canonical = existing.find(
      (r) => r.source === source && r.productId === productId && !r.id.startsWith("rcsub:"),
    );
    const rowId = canonical?.id ?? `rcsub:${source}:${productId}`;
    const expiresMs = parseIsoMs(s.expires_date);
    const graceMs = parseIsoMs(s.grace_period_expires_date);
    const refundedMs = parseIsoMs(s.refunded_at);
    const billingIssueMs = parseIsoMs(s.billing_issues_detected_at);
    const purchaseMs = parseIsoMs(s.purchase_date) ?? now;
    const signedAt = Math.max(now, purchaseMs);

    let status: EntitlementStatus;
    let expiresAt = expiresMs;
    if (refundedMs !== null) {
      status = "revoked";
    } else if (graceMs !== null && graceMs > now) {
      status = "grace";
      expiresAt = graceMs;
    } else if (billingIssueMs !== null && (expiresMs === null || expiresMs <= now)) {
      status = "billing_retry";
    } else {
      status = expiresMs === null || expiresMs > now ? "active" : "expired";
    }
    // A sandbox purchase never gives more than SANDBOX_MAX_MS from its purchase.
    expiresAt = capSandboxExpiry(expiresAt, purchaseMs, environment);
    if (status === "active" && expiresAt !== null && expiresAt <= now) status = "expired";

    if (
      !canonical &&
      (status === "expired" || status === "revoked") &&
      !existing.some((r) => r.id === rowId) &&
      existing.some((r) => r.source === source && !r.id.startsWith("rcsub:"))
    ) {
      continue;
    }

    seenRowIds.add(rowId);
    const row: Omit<EntitlementRow, "updatedAt"> = {
      id: rowId,
      source,
      productId,
      plan: plan === "pro" ? "pro" : null,
      expiresAt,
      originalTransactionId: canonical?.originalTransactionId ?? txId,
      status,
      environment,
      note: "rc:sync",
      signedAt,
    };
    const wrote = await store.putEntitlement(row, "webhook");
    if (wrote) {
      const idx = existing.findIndex((r) => r.id === row.id);
      const updated = { ...row, updatedAt: now };
      if (idx >= 0) existing[idx] = updated;
      else existing.push(updated);
      synced += 1;
    }
  }

  for (const [productId, purchases] of Object.entries(sub.non_subscriptions ?? {})) {
    const sorted = [...purchases].sort(
      (a, b) => (parseIsoMs(a.purchase_date) ?? 0) - (parseIsoMs(b.purchase_date) ?? 0),
    );
    for (const p of sorted) {
      const source = revenueCatSource(p.store);
      const envRaw = p.is_sandbox ? "SANDBOX" : "PRODUCTION";
      const environment = revenueCatEnvironment(envRaw);
      if (!source || !environment || !isRevenueCatEnvironmentAllowed(env, envRaw)) continue;
      const plan = revenueCatPlan({
        product_id: productId,
        entitlement_ids: entitlementIdsForProduct(sub.entitlements, productId),
      });
      if (!plan) continue;
      const pass = revenueCatPass({ product_id: productId, type: "NON_RENEWING_PURCHASE", expiration_at_ms: null }, plan);
      const purchaseMs = parseIsoMs(p.purchase_date) ?? now;
      let rowId: string;
      let originalTxId: string | null;
      if (p.store_transaction_id) {
        const txId = String(p.store_transaction_id);
        rowId = `${source}:${txId}`;
        originalTxId = txId;
      } else {
        // Standard RevenueCat REST v1 `non_subscriptions` entries omit `store_transaction_id`
        // and expose only an opaque RevenueCat `id`. Pair against an unmatched canonical row
        // for the same source + product when one exists so Restore never creates a duplicate;
        // otherwise write a provisional `rcnon:` row until webhook arrives.
        const expectedExpiry = pass && pass.years !== null ? addCalendarYears(purchaseMs, pass.years) : null;
        const candidates = existing
          .filter((r) => !r.id.startsWith("rcnon:") && !seenRowIds.has(r.id) && r.source === source && r.productId === productId)
          .sort((a, b) => (a.expiresAt ?? a.signedAt) - (b.expiresAt ?? b.signedAt));
        const matched =
          (expectedExpiry !== null
            ? candidates.find((r) => r.expiresAt !== null && Math.abs(r.expiresAt - expectedExpiry) <= 60_000)
            : undefined) ?? candidates[0];
        if (matched) {
          rowId = matched.id;
          originalTxId = matched.originalTransactionId ?? (p.id || null);
        } else {
          rowId = `rcnon:${source}:${p.id || productId}`;
          originalTxId = p.id || null;
        }
      }
      seenRowIds.add(rowId);
      const passOpts = passOptionsFromRows(existing, rowId, false, pass !== null, now);
      const fallbackTxId = originalTxId ?? p.id ?? productId;
      const event: RevenueCatEvent = {
        id: p.id || fallbackTxId,
        type: p.refunded_at ? "CANCELLATION" : "NON_RENEWING_PURCHASE",
        cancel_reason: p.refunded_at ? "CUSTOMER_SUPPORT" : null,
        product_id: productId,
        purchased_at_ms: purchaseMs,
        event_timestamp_ms: Math.max(now, purchaseMs),
        transaction_id: fallbackTxId,
        original_transaction_id: originalTxId,
        store: p.store,
        environment: envRaw,
      };
      const built = revenueCatRow(event, { source, environment, plan, pass, now, ...passOpts });
      if (!built) continue;
      const row: Omit<EntitlementRow, "updatedAt"> = {
        ...built,
        id: rowId,
        originalTransactionId: originalTxId,
      };
      const wrote = await store.putEntitlement(row, "webhook");
      if (wrote) {
        const idx = existing.findIndex((r) => r.id === row.id);
        const updated = { ...row, updatedAt: now };
        if (idx >= 0) existing[idx] = updated;
        else existing.push(updated);
        synced += 1;
      }
    }
  }

  if (opts.revokeMissing) {
    for (const r of existing) {
      if (r.source !== "apple" && r.source !== "google" && r.source !== "stripe") continue;
      if (seenRowIds.has(r.id) || !isRowActive(r, now)) continue;
      const wrote = await store.putEntitlement(
        {
          id: r.id,
          source: r.source,
          productId: r.productId,
          plan: r.plan ?? null,
          expiresAt: Math.min(r.expiresAt ?? now, now),
          originalTransactionId: r.originalTransactionId,
          status: "expired",
          environment: r.environment,
          note: "rc:transfer_out",
          signedAt: now,
        },
        "webhook",
      );
      if (wrote) synced += 1;
    }
  }

  return { synced };
}
