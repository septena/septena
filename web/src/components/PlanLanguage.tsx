"use client";

// The premium language on the web (docs/PREMIUM_LANGUAGE.md), the same pieces
// as Apple `PlanLanguage.swift` and Android `PlanLanguage.kt`: the plan mark,
// the wordmark, the plan head, the benefit row, and the plan sheet that says
// why the reader sees it before it names a price. Colors come from the CSS
// variables `planColors` sets (--brand, --brand-ink, --brand-tint).

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { DESIGN_TOKENS, PLAN_UI, SIGN_IN, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import type { WebCheckoutResult } from "@/lib/webCheckout";
import { hexWithAlpha } from "@/lib/headerWash";
import {
  type AccountPlan,
  type PlanTier,
  recommendedTier,
  tierBenefits,
  tierCard,
  tierName,
  tierPrices,
  tiersAbove,
  upsellMoment,
} from "@/lib/plans";
import { HeaderWash } from "./HeaderWash";
import { RegistryIcon } from "./RegistryIcon";
import { useEscapeToClose } from "@/lib/useEscapeToClose";

/** The plan's tile: Plus a brand tile with an ink glyph, Pro an ink tile with a brand glyph. */
export function PlanMark({ tier, size = 44 }: { tier: PlanTier; size?: number }) {
  const pro = tier === "pro";
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.27,
        background: pro ? "var(--text-primary)" : "linear-gradient(180deg, var(--brand), color-mix(in srgb, var(--brand) 82%, black))",
        color: pro ? "var(--brand)" : "var(--brand-ink)",
      }}
    >
      <RegistryIcon token={pro ? "plans.pro" : "plans.plus"} strokeWidth={2.75} style={{ width: size * 0.52, height: size * 0.52 }} />
    </span>
  );
}

/** "Septena Plus" / "Septena Pro": the product in the text color, the plan name in the brand color. */
export function PlanWordmark({ tier, lang, className = "text-xl" }: { tier: PlanTier; lang: string; className?: string }) {
  const name = registryText(tierName(tier), lang);
  const full = registryText(tierCard(tier)?.title ?? tierName(tier), lang);
  const product = full.replace(name, "").trim();
  return (
    <span className={`font-bold tracking-tight text-[var(--text-primary)] ${className}`}>
      {product ? `${product} ` : ""}
      <span style={{ color: "var(--brand)" }}>{name}</span>
    </span>
  );
}

/** Mark, wordmark and one line under it. */
export function PlanHead({ tier, line, lang, markSize = 56 }: { tier: PlanTier; line?: string | null; lang: string; markSize?: number }) {
  return (
    <div className="flex items-center gap-3.5">
      <PlanMark tier={tier} size={markSize} />
      <div className="min-w-0">
        <PlanWordmark tier={tier} lang={lang} />
        {line ? <p className="mt-0.5 text-sm text-[var(--text-secondary)]">{line}</p> : null}
      </div>
    </div>
  );
}

/** One benefit: a soft brand-tinted tile with a brand-colored glyph, a title, one line of detail. Text wraps. */
export function PlanBenefitRow({ benefit, lang }: { benefit: { icon: string; title: string; detail: string }; lang: string }) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px]"
        style={{ background: "var(--brand-tint)", color: "var(--brand)" }}
      >
        <RegistryIcon token={benefit.icon} className="h-4 w-4" strokeWidth={2.25} />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-[var(--text-primary)]">{registryText(benefit.title, lang)}</p>
        <p className="text-[13px] text-[var(--text-secondary)]">{registryText(benefit.detail, lang)}</p>
      </div>
    </div>
  );
}

/** The plan's price: the highlighted one strong, the other after it, and Pay once for Plus under Plus (ADR 0088). */
export function PlanPriceLine({ tier, lang }: { tier: PlanTier; lang: string }) {
  const prices = tierPrices(tier);
  const main = prices.find((p) => p.highlighted) ?? prices[0];
  return (
    <div>
      <p className="text-base font-semibold text-[var(--text-primary)]">{registryText(main.label, lang)}</p>
      <p className="text-[13px] text-[var(--text-secondary)]">{registryText(main.detail, lang)}</p>
      {prices
        .filter((p) => p.id !== main.id)
        .map((p) => (
          <p key={p.id} className="text-[13px] text-[var(--text-secondary)]">
            {registryText(p.label, lang)}
          </p>
        ))}
      {tier === "plus" ? (
        <div className="mt-2">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">{registryText(PLAN_UI.pass.label, lang)}</p>
          <p className="text-xs text-[var(--text-secondary)]">{registryText(PLAN_UI.pass.rateDetail, lang)}</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The procedural typography-free topography wash behind destination paid surfaces
 * (`PlanSheet`, Settings ▸ Septena Plus). Keeps inline upsells untouched.
 */
export function PlanWash({
  tier,
  height = 180,
  brandHex,
  isDark,
  className = "",
}: {
  tier: PlanTier;
  height?: number;
  brandHex?: string;
  isDark?: boolean;
  className?: string;
}) {
  const persimmon =
    DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon") ?? DESIGN_TOKENS.fruitAccents[0];
  const resolvedDark =
    isDark ??
    (typeof document !== "undefined" &&
      (document.documentElement.getAttribute("data-theme") === "dark" ||
        (!document.documentElement.getAttribute("data-theme") &&
          window.matchMedia?.("(prefers-color-scheme: dark)").matches)));
  const cssBrand =
    typeof document !== "undefined"
      ? getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()
      : "";
  const resolvedBrand =
    brandHex || cssBrand || (resolvedDark ? persimmon.dark : persimmon.light);
  const tintGradient =
    tier === "pro"
      ? `linear-gradient(to bottom, rgba(${resolvedDark ? "255,255,255" : "20,20,22"}, ${resolvedDark ? 0.11 : 0.08}), ${hexWithAlpha(resolvedBrand, resolvedDark ? 0.06 : 0.04)} 55%, transparent)`
      : `linear-gradient(to bottom, ${hexWithAlpha(resolvedBrand, resolvedDark ? 0.16 : 0.1)}, transparent)`;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 top-0 z-0 overflow-hidden ${className}`}
      style={{ height: `${height}px` }}
    >
      <div className="absolute inset-0" style={{ backgroundImage: tintGradient }} />
      <HeaderWash
        style="topography"
        isDark={resolvedDark}
        accentHex={resolvedBrand}
        intensity={tier === "pro" ? 48 : 62}
        motion="slowDrift"
        seed={7}
        fadeHeight={height}
        fullBleed
      />
    </div>
  );
}

/**
 * The plan sheet (spec §7.1): why it opened, which plan, what that plan gives,
 * then the price. While checkout is closed, under the price it says that
 * checkout opens at launch. Once it opens, each price is a button that goes
 * to web checkout (#43) through `onCheckout`.
 */
export function PlanSheet({
  open,
  onClose,
  plan,
  upsellId,
  initialTier,
  lang,
  deviceNotSyncing = false,
  onSyncThisDevice,
  isDark,
  brandHex,
  onCheckout,
}: {
  open: boolean;
  onClose: () => void;
  onCheckout?: (priceId: string) => Promise<WebCheckoutResult>;
  plan: AccountPlan | null;
  upsellId: string | null;
  initialTier?: PlanTier | null;
  lang: string;
  deviceNotSyncing?: boolean;
  onSyncThisDevice?: () => Promise<void>;
  isDark?: boolean;
  brandHex?: string;
}) {
  const tiers = tiersAbove(plan);
  const fallback = initialTier ?? recommendedTier(upsellId, plan);
  const [picked, setPicked] = useState<PlanTier | null>(null);
  const [syncingDevice, setSyncingDevice] = useState(false);
  const [syncDeviceError, setSyncDeviceError] = useState<string | null>(null);
  const [buying, setBuying] = useState<string | null>(null);
  const [buyNote, setBuyNote] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setPicked(null);
      setSyncDeviceError(null);
      setBuying(null);
      setBuyNote(null);
    }
  }, [open, upsellId, initialTier]);
  useEscapeToClose(open && tiers.length > 0, onClose);
  if (!open || tiers.length === 0) return null;
  const chosen = picked ?? fallback;
  const tier = tiers.includes(chosen) ? chosen : tiers[0];
  const moment = upsellMoment(upsellId);
  const sells = PLAN_UI.checkout.open && onCheckout !== undefined;
  const notice = sells ? PLAN_UI.priceFootnote : PLAN_UI.checkout.open ? PLAN_UI.paywall.buyElsewhere : PLAN_UI.checkout.notice;
  const buy = async (priceId: string) => {
    if (!onCheckout || buying) return;
    setBuying(priceId);
    setBuyNote(null);
    const result = await onCheckout(priceId);
    // "opened" leaves the page; keep the button busy until it does.
    if (result !== "opened") {
      setBuying(null);
      setBuyNote(result === "owned_elsewhere" ? PLAN_UI.paywall.upgradeElsewhere : PLAN_UI.paywall.failed);
    }
  };
  const buyOptions: { id: string; label: string; detail?: string; highlighted: boolean }[] = sells
    ? [
        ...tierPrices(tier).map((p) => ({ id: p.id, label: p.label, detail: p.detail, highlighted: p.highlighted })),
        ...(tier === "plus" ? [{ id: PLAN_UI.pass.id, label: PLAN_UI.pass.action, detail: PLAN_UI.pass.label, highlighted: false }] : []),
      ]
    : [];
  // Nothing to cancel while checkout is closed (#1592).
  const cancel = sells ? PLAN_UI.promises.find((p) => p.id === "cancel") : undefined;
  const hostage = PLAN_UI.promises.find((p) => p.id === "no_hostage");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        // The sheet can open over Settings: a click outside closes only the sheet.
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={registryText(tierCard(tier)?.title ?? PLAN_UI.name, lang)}
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative overflow-hidden">
          <PlanWash tier={tier} isDark={isDark} brandHex={brandHex} height={210} />
          <div className="relative z-10 flex justify-end px-3 pt-3">
            <button
              type="button"
              onClick={onClose}
              aria-label={registryText("Not Now", lang)}
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="relative z-10 space-y-5 px-6 pb-6">
          {moment ? (
            <div>
              <p className="text-lg font-semibold text-[var(--text-primary)]">{registryText(moment.title, lang)}</p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">{registryText(moment.detail, lang)}</p>
              {upsellId === "second_device" && deviceNotSyncing && onSyncThisDevice ? (
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={syncingDevice}
                    onClick={async () => {
                      setSyncingDevice(true);
                      setSyncDeviceError(null);
                      try {
                        await onSyncThisDevice();
                        onClose();
                      } catch (err) {
                        setSyncDeviceError(
                          err instanceof Error ? err.message : registryText(PLAN_UI.paywall.syncThisDeviceFailed, lang),
                        );
                      } finally {
                        setSyncingDevice(false);
                      }
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    {registryText(PLAN_UI.actions.syncThisDevice, lang)}
                  </button>
                  {syncDeviceError ? <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{syncDeviceError}</p> : null}
                </div>
              ) : null}
            </div>
          ) : (
            <div>
              <p className="text-xl font-bold text-[var(--text-primary)]">{registryText(PLAN_UI.name, lang)}</p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">{registryText(PLAN_UI.headline, lang)}</p>
            </div>
          )}

          {tiers.length > 1 ? (
            <div
              role="radiogroup"
              aria-label={registryText(PLAN_UI.paywall.choosePlan, lang)}
              className="grid grid-cols-2 rounded-lg bg-[var(--bg-hover)] p-0.5"
            >
              {tiers.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={t === tier}
                  onClick={() => setPicked(t)}
                  className={`rounded-md py-1.5 text-sm font-medium ${
                    t === tier ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm" : "text-[var(--text-secondary)]"
                  }`}
                >
                  {registryText(tierName(t), lang)}
                </button>
              ))}
            </div>
          ) : null}

          <PlanHead tier={tier} line={registryText(tierCard(tier)?.detail ?? "", lang)} lang={lang} markSize={44} />
          <div className="space-y-3">
            {tierBenefits(tier).map((b) => (
              <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
            ))}
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] p-4">
            {sells ? (
              <div className="space-y-2">
                {buyOptions.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    disabled={buying !== null}
                    onClick={() => void buy(o.id)}
                    className={`w-full rounded-lg px-3 py-2 text-left disabled:opacity-60 ${
                      o.highlighted ? "" : "border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                    }`}
                    style={o.highlighted ? { background: "var(--brand)", color: "var(--brand-ink)" } : undefined}
                  >
                    <span className="block text-sm font-semibold">{registryText(o.label, lang)}</span>
                    {o.detail ? (
                      <span className={`block text-xs ${o.highlighted ? "opacity-80" : "text-[var(--text-secondary)]"}`}>
                        {registryText(o.detail, lang)}
                      </span>
                    ) : null}
                  </button>
                ))}
                {buyNote ? <p className="text-[13px] text-[var(--text-secondary)]">{registryText(buyNote, lang)}</p> : null}
              </div>
            ) : (
              <PlanPriceLine tier={tier} lang={lang} />
            )}
            <p className="mt-3 text-[13px] text-[var(--text-secondary)]">{registryText(notice, lang)}</p>
          </div>

          <div className="space-y-0.5 text-center text-xs text-[var(--text-secondary)]">
            {cancel ? <p>{registryText(cancel.title, lang)}</p> : null}
            {hostage ? <p>{registryText(hostage.title, lang)}</p> : null}
            <a href={PLAN_UI.compareURL} target="_blank" rel="noreferrer" className="inline-block pt-1 text-[var(--accent)] hover:underline">
              {registryText(PLAN_UI.paywall.compareAll, lang)}
            </a>
            {/* Every plan screen links the terms and privacy policy, also while checkout is closed (#1592). */}
            <PlanPolicyLinks lang={lang} />
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The Terms of Use and Privacy Policy links that every plan screen shows (App Review 3.1.2, #1592). */
export function PlanPolicyLinks({ lang }: { lang: string }) {
  return (
    <p className="flex justify-center gap-3 pt-1">
      <a href={SIGN_IN.legal.terms} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-[var(--text-primary)]">
        {registryText(SIGN_IN.copy.termsLabel, lang)}
      </a>
      <a href={SIGN_IN.legal.privacy} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-[var(--text-primary)]">
        {registryText(SIGN_IN.copy.privacyLabel, lang)}
      </a>
    </p>
  );
}

export type PlanUpsellMoment = NonNullable<ReturnType<typeof upsellMoment>>;

/** Quiet inline upsell note inside an open task (file attachments, task history). */
export function InlinePlanUpsell({
  moment,
  seen,
  lang,
  onSeePlus,
}: {
  moment: PlanUpsellMoment;
  seen: boolean;
  lang: string;
  onSeePlus: () => void;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] px-2.5 py-2 text-[11px]">
      <PlanMark tier={moment.plan === "pro" ? "pro" : "plus"} size={22} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium text-[var(--text-primary)]">{registryText(moment.title, lang)}</p>
        {!seen && <p className="text-[var(--text-secondary)]">{registryText(moment.detail, lang)}</p>}
        <button
          type="button"
          onClick={onSeePlus}
          className="font-semibold text-[var(--accent)] hover:underline"
        >
          {registryText(moment.plan === "pro" ? PLAN_UI.paywall.seePro : PLAN_UI.paywall.seePlus, lang)}
        </button>
      </div>
    </div>
  );
}

/** Full-width Today / sync plan limit banner matching spec §3.2. */
export function PlanUpsellBanner({
  moment,
  lang,
  onSeePlan,
  onDismiss,
  onSyncThisDevice,
  syncDeviceBusy = false,
  syncDeviceError = null,
  showSyncAction = false,
  className = "mb-4",
}: {
  moment: PlanUpsellMoment;
  lang: string;
  onSeePlan: () => void;
  onDismiss?: () => void;
  onSyncThisDevice?: () => void;
  syncDeviceBusy?: boolean;
  syncDeviceError?: string | null;
  showSyncAction?: boolean;
  className?: string;
}) {
  const seeLabel = moment.plan === "pro" ? PLAN_UI.paywall.seePro : PLAN_UI.paywall.seePlus;
  return (
    <div className={`${className} flex items-start gap-3 rounded-lg border border-[var(--border-subtle)] px-3.5 py-2.5`}>
      <PlanMark tier={moment.plan === "pro" ? "pro" : "plus"} size={28} />
      <div className="min-w-0 flex-1 text-xs">
        <p className="font-semibold text-[var(--text-primary)]">{registryText(moment.title, lang)}</p>
        <p className="text-[var(--text-secondary)]">{registryText(moment.detail, lang)}</p>
        {showSyncAction && syncDeviceError ? (
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{syncDeviceError}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {showSyncAction && onSyncThisDevice ? (
          <button
            type="button"
            disabled={syncDeviceBusy}
            onClick={onSyncThisDevice}
            className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            {registryText(PLAN_UI.actions.syncThisDevice, lang)}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onSeePlan}
          className="text-xs font-semibold text-[var(--accent)] hover:underline"
        >
          {registryText(seeLabel, lang)}
        </button>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={registryText(SURFACES_CATALOG.notices.dismissTitle, lang)}
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Settings contextual upsell card shared across Account/Devices, Agents, and System Preview. */
export function PlanUpsellCard({
  moment,
  lang,
  onSeePlan,
  onSyncThisDevice,
  syncDeviceBusy = false,
  syncDeviceError = null,
  showSyncAction = false,
  markSize = 30,
  extraNote = null,
  className = "",
}: {
  moment: PlanUpsellMoment;
  lang: string;
  onSeePlan: () => void;
  onSyncThisDevice?: () => void;
  syncDeviceBusy?: boolean;
  syncDeviceError?: string | null;
  showSyncAction?: boolean;
  markSize?: number;
  extraNote?: string | null;
  className?: string;
}) {
  const seeLabel = moment.plan === "pro" ? PLAN_UI.paywall.seePro : PLAN_UI.paywall.seePlus;
  return (
    <div className={`flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] p-3 text-xs ${className}`}>
      <PlanMark tier={moment.plan === "pro" ? "pro" : "plus"} size={markSize} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[var(--text-primary)]">{registryText(moment.title, lang)}</p>
        <p className="text-[12px] text-[var(--text-secondary)]">{registryText(moment.detail, lang)}</p>
        {extraNote ? <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{extraNote}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSeePlan}
            className="text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            {registryText(seeLabel, lang)}
          </button>
          {showSyncAction && onSyncThisDevice ? (
            <button
              type="button"
              disabled={syncDeviceBusy}
              onClick={onSyncThisDevice}
              className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {registryText(PLAN_UI.actions.syncThisDevice, lang)}
            </button>
          ) : null}
        </div>
        {showSyncAction && syncDeviceError ? (
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{syncDeviceError}</p>
        ) : null}
      </div>
    </div>
  );
}
