import { ApiError, type SeptenaApiClient } from "@/lib/api/client";

// Web checkout (#43, docs/SYNC_SUBSCRIPTION_SPEC.md §9). The server builds a
// hosted RevenueCat Web Purchase Link for the signed-in account; the browser
// goes there and comes back to `?purchase=done` (the link's success redirect),
// where `finishWebCheckout` pulls the purchase onto the server.

export type WebCheckoutResult = "opened" | "owned_elsewhere" | "failed";

export const PURCHASE_RETURN_PARAM = "purchase";

/** Opens checkout for a registry price id. A web subscriber goes to the
 *  customer portal instead, where the plan changes without a second bill. */
export async function startWebCheckout(api: SeptenaApiClient, priceId: string): Promise<WebCheckoutResult> {
  try {
    const { url } = await api.webCheckout(priceId);
    window.location.assign(url);
    return "opened";
  } catch (err) {
    if (err instanceof ApiError && err.code === "owned_elsewhere") return "owned_elsewhere";
    if (err instanceof ApiError && err.code === "owned_web") {
      const portal = await api.webManageUrl().catch(() => null);
      if (portal) {
        window.location.assign(portal);
        return "opened";
      }
    }
    return "failed";
  }
}

/** Opens the customer portal for a plan bought on the web. false = none. */
export async function openWebManage(api: SeptenaApiClient): Promise<boolean> {
  const portal = await api.webManageUrl().catch(() => null);
  if (!portal) return false;
  window.location.assign(portal);
  return true;
}

/** After the checkout redirect: sync the purchase, then drop the param. The
 *  webhook writes the same row, so a failed sync only delays the plan. */
export async function finishWebCheckout(api: SeptenaApiClient): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  if (!url.searchParams.has(PURCHASE_RETURN_PARAM)) return false;
  url.searchParams.delete(PURCHASE_RETURN_PARAM);
  url.searchParams.delete("app_user_id");
  url.searchParams.delete("redeem_url");
  window.history.replaceState(null, "", url.toString());
  await api.syncPurchases().catch(() => {});
  return true;
}
