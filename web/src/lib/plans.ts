// The account's plan and the plan sheet's choices, the web side of Apple
// `PlanStatus` / `PlanTier` (docs/PREMIUM_LANGUAGE.md, spec §7.1). The server
// decides access; this only reads its answer.

import { DESIGN_TOKENS, PLAN_UI } from "./generated/registries.ts";
import { hexWithAlpha } from "./headerWash.ts";
import type { Entitlement } from "./types.ts";

export type PlanTier = "plus" | "pro";
export const PLAN_TIERS: readonly PlanTier[] = ["plus", "pro"];
/** What a surface may sell (plans.json `onSale`, ADR 0093): plan ids and the pass id. */
const ON_SALE: readonly string[] = PLAN_UI.onSale;
/** The plans on sale: Plus, and Pro only when `onSale` lists it (ADR 0093). */
export const PLAN_TIERS_ON_SALE: readonly PlanTier[] = PLAN_TIERS.filter((t) => t === "plus" || ON_SALE.includes(t));
/** The one-time Plus pass is on sale (ADR 0088). Off since ADR 0093. */
export const PASS_ON_SALE: boolean = ON_SALE.includes(PLAN_UI.pass.id);

/** The plan as the account has it (Apple `PlanStatus.Plan`). */
export type AccountPlan =
  | { kind: "device" }
  | { kind: "free"; lapsed: boolean }
  | { kind: "plus"; source: string; through: number | null; pro: boolean };

export function accountPlan(answer: Entitlement | null, signedIn: boolean): AccountPlan | null {
  if (!signedIn) return { kind: "device" };
  if (!answer) return null;
  const live = answer.entitlements.filter((r) => r.active);
  if (!answer.active || live.length === 0) {
    // A row from the old reverse trial (ADR 0091 §4 removed it) is not a lapsed plan.
    return { kind: "free", lapsed: answer.entitlements.some((r) => r.source !== "trial") };
  }
  const pro = answer.plan === "pro";
  // A legacy reverse-trial row (ADR 0091 §4) still active reads like a grant.
  const paid = live.filter((r) => !pro || r.plan === "pro");
  if (paid.length === 0) return { kind: "free", lapsed: false };
  const forever = paid.find((r) => r.expiresAt == null);
  if (forever) return { kind: "plus", source: forever.source, through: null, pro };
  const latest = paid.reduce((a, b) => ((b.expiresAt ?? 0) > (a.expiresAt ?? 0) ? b : a));
  return { kind: "plus", source: latest.source, through: latest.expiresAt ?? null, pro };
}

/** The account's paid plan: Pro, Plus (bought or given), else null. */
export function currentTier(plan: AccountPlan | null): PlanTier | null {
  if (!plan) return null;
  if (plan.kind === "plus") return plan.pro ? "pro" : "plus";
  return null;
}

/** The plans on sale above the account's (ADR 0093): none on Plus or a Pro grant while only Plus is on sale. */
export function tiersAbove(plan: AccountPlan | null): PlanTier[] {
  if (plan?.kind === "plus") return plan.pro ? [] : PLAN_TIERS_ON_SALE.filter((t) => t === "pro");
  return [...PLAN_TIERS_ON_SALE];
}

/** The plan a sheet opens on: the moment's plan when it is on sale for this account, else the first plan on sale. */
export function recommendedTier(upsellId: string | null, plan: AccountPlan | null): PlanTier {
  const allowed = tiersAbove(plan);
  const moment = upsellId ? PLAN_UI.upsells.find((u) => u.id === upsellId) : undefined;
  return allowed.find((t) => t === moment?.plan) ?? allowed[0] ?? "plus";
}

/** The plan that answers an upsell moment (`upsells[].plan`, always on sale); Plus when it names none. */
export const momentTier = (moment: { plan?: string } | null | undefined): PlanTier => (moment?.plan === "pro" ? "pro" : "plus");
/** The button that opens the plan sheet on [tier] ("See Plus"), English; localize with registryText. */
export const seePlanLabel = (tier: PlanTier): string => (tier === "pro" ? PLAN_UI.paywall.seePro : PLAN_UI.paywall.seePlus);

export const tierName = (tier: PlanTier): string => (tier === "pro" ? PLAN_UI.proName : PLAN_UI.shortName);
export const tierCard = (tier: PlanTier) => PLAN_UI.cards.find((c) => c.id === tier);
export const tierPrices = (tier: PlanTier) => (tier === "pro" ? PLAN_UI.proPrices : PLAN_UI.prices);
export const tierBenefits = (tier: PlanTier) => PLAN_UI.benefits[tier];
export const upsellMoment = (id: string | null) => (id ? PLAN_UI.upsells.find((u) => u.id === id) ?? null : null);

/** The status line for the account's plan (plans.json `status`), English; localize with registryText. */
export function statusLine(plan: AccountPlan | null): { text: string; vars?: Record<string, string> } | null {
  if (!plan) return null;
  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
  switch (plan.kind) {
    case "device":
      return { text: PLAN_UI.status.device };
    case "free":
      return { text: PLAN_UI.status.free };
    case "plus":
      if (plan.through != null) {
        return { text: plan.pro ? PLAN_UI.status.proThrough : PLAN_UI.status.paidThrough, vars: { date: day(plan.through) } };
      }
      return { text: plan.pro ? PLAN_UI.proName : PLAN_UI.status.plus };
  }
}

/** Whether the account's plan includes file sync (`PlanStatus.fileSyncInPlan`); null while loading or signed out. */
export function fileSyncInPlan(answer: Entitlement | null, signedIn: boolean): boolean | null {
  if (!signedIn || !answer) return null;
  if (answer.active) return true;
  if (typeof answer.limits?.attachmentsGB === "number") return answer.limits.attachmentsGB > 0;
  return false;
}

/** Whether the server currently allows uploading attachment bytes (`PlanStatus.attachmentsAllowed`). */
export function attachmentsAllowed(answer: Entitlement | null): boolean {
  return !(answer?.enforced && answer.limits?.attachmentsGB === 0);
}

/**
 * The upsell a free account sees where the add-file control was (ADR 0092 §1):
 * `file_sync` once the registry carries it, else `file_elsewhere`.
 */
export const FILE_UPSELL_ID: string = PLAN_UI.upsells.some((u) => (u.id as string) === "file_sync") ? "file_sync" : "file_elsewhere";

/**
 * True when a signed-in account adds no files: its plan limit `attachmentsGB`
 * is 0 (ADR 0092 §1). The rule is always on, enforced or not. Files already on
 * the account stay readable.
 */
export function addsNoFiles(answer: Entitlement | null, signedIn: boolean): boolean {
  return Boolean(signedIn && answer?.limits?.attachmentsGB === 0);
}

/** Extracts the server's `upsell` id from an HTTP error body, when present. */
export function parseApiUpsell(rawBody: string): string | null {
  try {
    const parsed = JSON.parse(rawBody) as { upsell?: unknown };
    return typeof parsed.upsell === "string" && parsed.upsell ? parsed.upsell : null;
  } catch {
    return null;
  }
}

type Fruit = (typeof DESIGN_TOKENS.fruitAccents)[number];

/**
 * The brand fruit's color hex (`#RRGGBB`): Persimmon under Colorful, else the
 * chosen fruit. Matches Apple `AppearancePreferences.brandRGB`.
 */
export function planBrandHex(fruit: Fruit, isDark: boolean): string {
  const persimmon = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon");
  const brand = fruit.multicolor && persimmon ? persimmon : fruit;
  return isDark ? brand.dark : brand.light;
}

/**
 * The premium language's colors (docs/PREMIUM_LANGUAGE.md): `--brand` and
 * `--brand-ink` are the Magic Plus pair (Persimmon under Colorful, the fruit
 * otherwise), and `--brand-tint` is the soft tile background behind benefit
 * glyphs (12% light / 16% dark).
 */
export function planColors(fruit: Fruit, isDark: boolean): Record<string, string> {
  const persimmon = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon");
  const brand = fruit.multicolor && persimmon ? persimmon : fruit;
  const brandHex = planBrandHex(fruit, isDark);
  return {
    "--brand": brandHex,
    "--brand-ink": isDark ? brand.checkDark : brand.checkLight,
    "--brand-tint": hexWithAlpha(brandHex, isDark ? 0.16 : 0.12),
  };
}
