import type { Env } from "../env.js";
import { PLAN_UI } from "../generated/registries.js";
import { isRowActive, type EntitlementRow } from "./entitlement.js";

// Web checkout (#43, ADR 0060). Web, Windows and the Developer ID Mac
// download buy through one RevenueCat Web Purchase Link (Stripe underneath).
// The link is hosted by RevenueCat, so no client links a billing SDK. The
// server builds the link for the signed-in account: the account id is the
// RevenueCat app user id, so the webhook writes the row to this account.
//
// `REVENUECAT_WEB_PURCHASE_URL` is the production link from the RevenueCat
// dashboard (Funnels > Purchase Links), e.g. `https://pay.rev.cat/<token>`.
// It is public, but it lives on the Worker, not in the registry, so it can be
// set or replaced without an app release. Never set the sandbox link here:
// anyone could then buy with a test card, and the Worker counts sandbox rows
// while REVENUECAT_ENVIRONMENTS has SANDBOX.

export type WebPrice = { id: string; plan: "plus" | "pro"; productId: string; webPackage: string; once: boolean };

/// Every price the web sells, from registry/plans.json.
export function webPrices(): WebPrice[] {
  return [
    ...PLAN_UI.prices.map((p) => ({ id: p.id, plan: "plus" as const, productId: p.productId, webPackage: p.webPackage, once: false })),
    ...PLAN_UI.proPrices.map((p) => ({ id: p.id, plan: "pro" as const, productId: p.productId, webPackage: p.webPackage, once: false })),
    { id: PLAN_UI.pass.id, plan: "plus" as const, productId: PLAN_UI.pass.productId, webPackage: PLAN_UI.pass.webPackage, once: true },
  ];
}

export type WebCheckoutRefusal =
  | "checkout_closed"
  | "checkout_not_configured"
  | "unknown_price"
  /// An active App Store or Google Play subscription: change the plan there.
  | "owned_elsewhere"
  /// An active web subscription: change it in the customer portal.
  | "owned_web";

/// The purchase link for `priceId`, or why the account cannot buy it here.
export function webCheckoutLink(
  env: Pick<Env, "REVENUECAT_WEB_PURCHASE_URL">,
  userId: string,
  priceId: string,
  rows: EntitlementRow[],
  now = Date.now(),
  checkoutOpen: boolean = PLAN_UI.checkout.open,
): { url: string } | { error: WebCheckoutRefusal } {
  if (!checkoutOpen) return { error: "checkout_closed" };
  const base = (env.REVENUECAT_WEB_PURCHASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\/pay\.rev\.cat\/[A-Za-z0-9_-]+$/.test(base)) return { error: "checkout_not_configured" };
  const price = webPrices().find((p) => p.id === priceId);
  if (!price) return { error: "unknown_price" };
  if (!price.once) {
    // A pass row has no renewal, so a subscription may sit on top of it
    // (ADR 0061: Pro over a pass). A second subscription would bill twice.
    const subs = rows.filter(
      (r) => isRowActive(r, now) && (r.source === "apple" || r.source === "google" || r.source === "stripe") && !isPassProduct(r.productId),
    );
    if (subs.some((r) => r.source === "stripe")) return { error: "owned_web" };
    if (subs.length > 0) return { error: "owned_elsewhere" };
  }
  const url = `${base}/${encodeURIComponent(userId)}?package_id=${encodeURIComponent(price.webPackage)}`;
  return { url };
}

function isPassProduct(productId: string | null): boolean {
  return productId === PLAN_UI.pass.productId;
}

/// The RevenueCat customer portal link for a web subscription, from REST v1
/// `subscriber.management_url`. null when the account has none (no web
/// purchase, or a store purchase: the store manages those).
export async function webManagementUrl(
  env: Pick<Env, "REVENUECAT_SECRET_KEY">,
  userId: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const secret = env.REVENUECAT_SECRET_KEY;
  if (!secret) return null;
  const res = await fetchFn(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`revenuecat_http_${res.status}`);
  const payload = (await res.json()) as { subscriber?: { management_url?: string | null } };
  const url = payload.subscriber?.management_url ?? null;
  // RevenueCat returns the store's own page for store purchases; only the web
  // portal is ours to open.
  return url && /^https:\/\//.test(url) && !/apps\.apple\.com|play\.google\.com/.test(url) ? url : null;
}
