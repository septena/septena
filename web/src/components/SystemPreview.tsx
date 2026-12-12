"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, CircleCheck, Eye, FlaskConical, Mail, MessagesSquare, Moon, Paperclip, Sun, UserCheck } from "lucide-react";
import {
  DESIGN_TOKENS,
  FIRST_RUN,
  FIRST_RUN_TOUR,
  PLAN_UI,
  REGISTRY_LANGUAGES,
  SETTINGS_REGISTRY,
  SURFACES_CATALOG,
  registryText,
} from "@/lib/generated/registries";
import { hexWithAlpha } from "@/lib/headerWash";
import {
  PLAN_PREVIEW_PRESETS,
  previewEntitlement,
  type PlanPreviewPreset,
} from "@/lib/planPreview";
import {
  accountPlan,
  currentTier,
  planBrandHex,
  planColors,
  statusLine,
  tierBenefits,
  tierCard,
  tiersAbove,
  upsellMoment,
  type PlanTier,
} from "@/lib/plans";
import { FirstRunModal } from "./FirstRunModal";
import { skipTarget, welcomeScreens, type WelcomeScreen } from "@/lib/welcome";
import {
  InlinePlanUpsell,
  PlanBenefitRow,
  PlanHead,
  PlanMark,
  PlanPriceLine,
  PlanSheet,
  PlanUpsellBanner,
  PlanUpsellCard,
  PlanWash,
  PlanWordmark,
} from "./PlanLanguage";

export type LivePreviewTarget = "today" | "account" | "devices" | "agents";

interface FirstRunStepDef {
  id: string;
  kind: string;
  title: string;
  body?: string;
  returningTitle?: string;
  returningBody?: string;
  footnote?: string;
  choices?: ReadonlyArray<{ id: string; title: string; detail: string; action: string; value?: string }>;
  points?: ReadonlyArray<{ icon: string; title: string; detail: string }>;
  primary?: { title: string; action: string };
  secondary?: { title: string; action: string };
  afterDone?: { title: string; action: string };
  links?: ReadonlyArray<{ title: string; action: string }>;
}

const UPSELL_LOCATIONS: Record<string, string> = {
  second_device: "Today banner · Settings ▸ Account · Settings ▸ Devices · Settings ▸ Septena Plus",
  devices_full: "Settings ▸ Devices (Free 1 of 1 syncing)",
  history_edge: "Logbook top · Open task ▸ History footer (Free 30 days, Plus 365 days of memory)",
  file_elsewhere: "Open task ▸ Attachments note (Free account)",
  connector_cap: "Today sync banner (daily agent change count: 500 Free, 5,000 Plus, 20,000 Pro)",
  share_create: "Project sharing sheet (Apple & Android)",
  share_people: "Project sharing sheet, inviting a second person on Plus",
  trial_end: "Today banner (once after 14-day trial expires)",
};

function settingsCopy(
  owner: keyof typeof SETTINGS_REGISTRY.copy,
  id: string,
  lang: string,
  replacements?: Record<string, string>,
): string {
  const list = SETTINGS_REGISTRY.copy[owner] as ReadonlyArray<{ id: string; label: string }>;
  const raw = list.find((e) => e.id === id)?.label ?? id;
  let text = registryText(raw, lang);
  if (replacements) {
    for (const [k, v] of Object.entries(replacements)) {
      text = text.replace(`{${k}}`, v);
    }
  }
  return text;
}

export function SystemPreview({
  initialTheme,
  initialAccentId,
  initialLanguage,
  initialPlan,
  onBackToApp,
  onOpenLivePreview,
}: {
  initialTheme: "light" | "dark";
  initialAccentId: string;
  initialLanguage: string;
  initialPlan: PlanPreviewPreset;
  onBackToApp: () => void;
  onOpenLivePreview: (preset: PlanPreviewPreset, target: LivePreviewTarget) => void;
}) {
  const [planPreset, setPlanPreset] = useState<PlanPreviewPreset>(initialPlan);
  const [theme, setTheme] = useState<"light" | "dark">(initialTheme);
  const [accentId, setAccentId] = useState<string>(initialAccentId);
  const [lang, setLang] = useState<string>(initialLanguage);
  const [seenState, setSeenState] = useState<boolean>(false);
  const [trialDismissed, setTrialDismissed] = useState<boolean>(false);
  const [syncSimulated, setSyncSimulated] = useState<boolean>(false);
  const [previewHasEmail, setPreviewHasEmail] = useState<boolean>(false);
  const [modalSheet, setModalSheet] = useState<{ upsellId: string | null; tier: PlanTier | null; forceLowerPlan?: boolean } | null>(null);
  const [firstRunPreview, setFirstRunPreview] = useState<{ screens: WelcomeScreen[]; index: number } | null>(null);

  const activeFruit =
    DESIGN_TOKENS.fruitAccents.find((f) => f.id === accentId) ?? DESIGN_TOKENS.fruitAccents[0];
  const isDark = theme === "dark";
  const accentHex = isDark ? activeFruit.dark : activeFruit.light;
  const accentCheckHex = isDark ? activeFruit.checkDark : activeFruit.checkLight;
  const brandHex = planBrandHex(activeFruit, isDark);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = "System Preview — Septena";
  }, []);

  // Keep fixed overlays (PlanSheet, FirstRunModal) aligned with toolbar theme & accent.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-theme", theme);
    const selAlpha = isDark
      ? DESIGN_TOKENS.selection.emphasizedAlphaDark
      : DESIGN_TOKENS.selection.emphasizedAlphaLight;
    document.documentElement.style.setProperty("--accent", accentHex);
    document.documentElement.style.setProperty("--accent-check", accentCheckHex);
    document.documentElement.style.setProperty("--bg-selected", hexWithAlpha(accentHex, selAlpha));
    // Pointer hover wash: the accent at the shared token, weaker than a
    // selection and never a neutral gray (#851).
    document.documentElement.style.setProperty(
      "--bg-hover",
      hexWithAlpha(
        accentHex,
        isDark ? DESIGN_TOKENS.selection.pointerHoverAlphaDark : DESIGN_TOKENS.selection.pointerHoverAlphaLight,
      ),
    );
    for (const [name, value] of Object.entries(planColors(activeFruit, isDark))) {
      document.documentElement.style.setProperty(name, value);
    }
  }, [accentCheckHex, accentHex, activeFruit, isDark, theme]);

  const liveEntitlement = previewEntitlement(planPreset, null);
  const livePlan = accountPlan(liveEntitlement, true);
  const liveTier = currentTier(livePlan);
  const liveAbove = tiersAbove(livePlan);
  const liveStatus = statusLine(livePlan);
  const liveStatusText = liveStatus ? registryText(liveStatus.text, lang, liveStatus.vars ?? {}) : null;

  const firstRunSteps = FIRST_RUN.steps as ReadonlyArray<FirstRunStepDef>;
  const trialEndMoment = upsellMoment("trial_end");
  const secondDeviceMoment = upsellMoment("second_device");
  const connectorCapMoment = upsellMoment("connector_cap");
  const devicesFullMoment = upsellMoment("devices_full");
  const fileElsewhereMoment = upsellMoment("file_elsewhere");
  const historyEdgeMoment = upsellMoment("history_edge");

  const openMomentSheet = (upsellId: string) => {
    setModalSheet({ upsellId, tier: null, forceLowerPlan: true });
  };

  const sheetPlan = (() => {
    if (!modalSheet) return livePlan;
    if (modalSheet.forceLowerPlan && liveTier === "pro") {
      const targetMoment = upsellMoment(modalSheet.upsellId);
      const fallbackPreset: PlanPreviewPreset = targetMoment?.plan === "pro" ? "plus" : "free";
      return accountPlan(previewEntitlement(fallbackPreset, null), true);
    }
    return livePlan;
  })();

  const cardClass = "rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4";
  const selectClass =
    "rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] outline-none focus:border-[var(--accent)]";

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Sticky inspection toolbar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-card-glass)] backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to app
            </button>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-[var(--text-primary)]">Septena System</h1>
              <p className="text-[11px] text-[var(--text-secondary)]">Plans, upsells & onboarding</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Plan preset"
              value={planPreset}
              onChange={(e) => {
                setPlanPreset(e.target.value as PlanPreviewPreset);
                setSyncSimulated(false);
              }}
              className={selectClass}
            >
              {PLAN_PREVIEW_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                  theme === "light" ? "bg-[var(--bg-selected)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                }`}
              >
                <Sun className="h-3 w-3" />
                Light
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                  theme === "dark" ? "bg-[var(--bg-selected)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                }`}
              >
                <Moon className="h-3 w-3" />
                Dark
              </button>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-full border border-[var(--border-subtle)]"
                style={{ backgroundColor: accentHex }}
              />
              <select
                aria-label="Fruit accent"
                value={accentId}
                onChange={(e) => setAccentId(e.target.value)}
                className={selectClass}
              >
                {DESIGN_TOKENS.fruitAccents.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <select
              aria-label={registryText("Language", lang)}
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className={selectClass}
            >
              {REGISTRY_LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSeenState(false)}
                className={`rounded-md px-2 py-1 font-medium ${
                  !seenState ? "bg-[var(--bg-selected)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                }`}
              >
                First time
              </button>
              <button
                type="button"
                onClick={() => setSeenState(true)}
                className={`rounded-md px-2 py-1 font-medium ${
                  seenState ? "bg-[var(--bg-selected)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]"
                }`}
              >
                Already seen
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenLivePreview(planPreset, "today")}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-check)" }}
            >
              <Eye className="h-3.5 w-3.5" />
              Preview in live app
            </button>
            {(["account", "devices", "agents"] as const).map((target) => (
              <button
                key={target}
                type="button"
                onClick={() => onOpenLivePreview(planPreset, target)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium capitalize text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {target}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6">
        {/* 1. Premium language primitives */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">1. Premium language primitives</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Shared marks, wordmarks, benefit tiles, prices, and promises from registry/plans.json.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className={`${cardClass} space-y-5`}>
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">PlanMark sizes (22, 28, 44, 56)</p>
                <div className="flex flex-wrap items-center gap-5">
                  {([22, 28, 44, 56] as const).map((sz) => (
                    <div key={`plus-${sz}`} className="flex items-center gap-2">
                      <PlanMark tier="plus" size={sz} />
                      <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">{sz}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-5">
                  {([22, 28, 44, 56] as const).map((sz) => (
                    <div key={`pro-${sz}`} className="flex items-center gap-2">
                      <PlanMark tier="pro" size={sz} />
                      <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">{sz}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Wordmarks & Heads</p>
                <div className="flex flex-wrap gap-6">
                  <PlanWordmark tier="plus" lang={lang} />
                  <PlanWordmark tier="pro" lang={lang} />
                </div>
                <div className="space-y-3 pt-2">
                  <PlanHead tier="plus" line={registryText(tierCard("plus")?.detail ?? "", lang)} lang={lang} markSize={44} />
                  <PlanHead tier="pro" line={registryText(tierCard("pro")?.detail ?? "", lang)} lang={lang} markSize={44} />
                </div>
              </div>
            </div>

            <div className={`${cardClass} space-y-5`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Plus benefits & price</p>
                  {tierBenefits("plus").map((b) => (
                    <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
                  ))}
                  <div className="border-t border-[var(--border-subtle)] pt-3">
                    <PlanPriceLine tier="plus" lang={lang} />
                  </div>
                </div>
                <div className="space-y-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Pro benefits & price</p>
                  {tierBenefits("pro").map((b) => (
                    <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
                  ))}
                  <div className="border-t border-[var(--border-subtle)] pt-3">
                    <PlanPriceLine tier="pro" lang={lang} />
                  </div>
                </div>
              </div>
              <div className="grid gap-2 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
                {PLAN_UI.promises.map((promise) => (
                  <div key={promise.id} className="rounded-xl border border-[var(--border-subtle)] p-2.5 text-xs">
                    <p className="font-semibold text-[var(--text-primary)]">{registryText(promise.title, lang)}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{registryText(promise.detail, lang)}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {(["plus", "pro"] as const).map((tier) => (
              <div
                key={`wash-${tier}`}
                className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
              >
                <PlanWash tier={tier} isDark={isDark} brandHex={brandHex} height={150} />
                <div className="relative z-10 space-y-2">
                  <p className="font-mono-tabular text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">
                    PlanWash · {tier}
                  </p>
                  <PlanHead
                    tier={tier}
                    line={registryText(tierCard(tier)?.detail ?? "", lang)}
                    lang={lang}
                    markSize={44}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 2. Onboarding & first-run */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight">2. Onboarding & first-run</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Sign-in requirements, first-run modals, and the starter project tasks from FIRST_RUN.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={previewHasEmail}
                  onChange={(e) => setPreviewHasEmail(e.target.checked)}
                />
                <span>Prefill account email</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setFirstRunPreview({
                    screens: welcomeScreens("newAccount", {
                      signedIn: true,
                      betaMember: true,
                      welcomeSeen: false,
                      agentConnected: false,
                    }),
                    index: 0,
                  })
                }
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
              >
                Preview full flow
              </button>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {firstRunSteps.map((step) => {
              // The tour step opens its cards; the other modal steps open alone.
              const modalScreens: WelcomeScreen[] | null =
                step.kind === "tour"
                  ? FIRST_RUN_TOUR.cards.map((card) => ({ kind: "tour" as const, card }))
                  : step.kind === "connectAgent" || step.kind === "beta" || step.kind === "finish" || step.kind === "devices" || step.kind === "letters"
                    ? [{ kind: step.kind }]
                    : null;
              const StepIcon =
                step.kind === "beta" ? FlaskConical : step.kind === "connectAgent" ? MessagesSquare : step.kind === "letters" ? Mail : step.kind === "finish" ? CircleCheck : UserCheck;
              return (
                <div key={step.id} className={`${cardClass} flex flex-col justify-between gap-3`}>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                        <StepIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                        {step.id} ({step.kind})
                      </span>
                      {modalScreens && (
                        <button
                          type="button"
                          onClick={() => setFirstRunPreview({ screens: modalScreens, index: 0 })}
                          className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                        >
                          Open modal
                        </button>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {registryText(step.returningTitle ?? step.title, lang)}
                    </p>
                    {step.body && (
                      <p className="text-xs text-[var(--text-secondary)]">
                        {registryText(step.returningBody ?? step.body, lang)}
                      </p>
                    )}
                    {step.choices && step.choices.length > 0 && (
                      <ul className="space-y-1.5 rounded-lg bg-[var(--bg-hover)] p-2.5 text-[11px]">
                        {step.choices.map((c) => (
                          <li key={c.id}>
                            <span className="font-semibold text-[var(--text-primary)]">{registryText(c.title, lang)}:</span>{" "}
                            <span className="text-[var(--text-secondary)]">{registryText(c.detail, lang)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {step.points && step.points.length > 0 && (
                      <ul className="space-y-1.5 rounded-lg bg-[var(--bg-hover)] p-2.5 text-[11px]">
                        {step.points.map((pt) => (
                          <li key={pt.title}>
                            <span className="font-semibold text-[var(--text-primary)]">{registryText(pt.title, lang)}:</span>{" "}
                            <span className="text-[var(--text-secondary)]">{registryText(pt.detail, lang)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {step.footnote && (
                      <p className="text-[11px] text-[var(--text-secondary)]">{registryText(step.footnote, lang)}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px]">
                    {step.primary && (
                      <span
                        className="rounded-md px-2 py-0.5 font-semibold"
                        style={{ backgroundColor: "var(--accent)", color: "var(--accent-check)" }}
                      >
                        {registryText(step.primary.title, lang)}
                      </span>
                    )}
                    {step.secondary && (
                      <span className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[var(--text-primary)]">
                        {registryText(step.secondary.title, lang)}
                      </span>
                    )}
                    {step.links?.map((lk) => (
                      <span key={lk.title} className="text-[var(--accent)]">
                        {registryText(lk.title, lang)}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {registryText(FIRST_RUN.starterProject.title, lang)}
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {registryText(FIRST_RUN.starterProject.body, lang)}
                </p>
              </div>
              <span className="rounded bg-[var(--bg-hover)] px-2 py-0.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                starterProject ({FIRST_RUN.starterProject.tasks.length} tasks)
              </span>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {FIRST_RUN.starterProject.tasks.map((task) => (
                <div key={task.key} className="rounded-xl border border-[var(--border-subtle)] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{registryText(task.title, lang)}</span>
                    {"today" in task && task.today ? (
                      <span className="rounded bg-[var(--bg-selected)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        Today
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{registryText(task.detail, lang)}</p>
                  {"discuss" in task && task.discuss ? (
                    <div className="mt-2 rounded-lg bg-[var(--bg-hover)] p-2 text-[11px]">
                      <p className="text-[var(--text-primary)]">{registryText(task.discuss.body, lang)}</p>
                      <div className="mt-1.5 flex gap-1.5">
                        {task.discuss.options.map((opt) => (
                          <span key={opt.label} className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium">
                            {registryText(opt.label, lang)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {(["plus", "pro"] as const).map((tier) => (
              <div
                key={`wash-${tier}`}
                className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4"
              >
                <PlanWash tier={tier} isDark={isDark} brandHex={brandHex} height={150} />
                <div className="relative z-10 space-y-2">
                  <p className="font-mono-tabular text-[11px] uppercase tracking-wide text-[var(--text-secondary)]">
                    PlanWash · {tier}
                  </p>
                  <PlanHead
                    tier={tier}
                    line={registryText(tierCard(tier)?.detail ?? "", lang)}
                    lang={lang}
                    markSize={44}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Today banners */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">3. Today banners</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Quiet top banners rendered in Today (`SeptenaApp.tsx`) using the live `PlanUpsellBanner` component.
            </p>
          </div>
          <div className={`${cardClass} space-y-3`}>
            {trialEndMoment && (
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Trial ended (`trial_end`, dismissible once)</span>
                  {trialDismissed && (
                    <button
                      type="button"
                      onClick={() => setTrialDismissed(false)}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Restore dismissed banner
                    </button>
                  )}
                </div>
                {trialDismissed ? (
                  <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    Banner dismissed for this session.
                  </p>
                ) : (
                  <PlanUpsellBanner
                    moment={trialEndMoment}
                    lang={lang}
                    onSeePlan={() => openMomentSheet("trial_end")}
                    onDismiss={() => setTrialDismissed(true)}
                    className="mb-0"
                  />
                )}
              </div>
            )}
            {secondDeviceMoment && (
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Second device blocked (`second_device`)</span>
                  {syncSimulated && (
                    <span className="font-medium text-[var(--accent)]">Simulated: free sync slot moved here</span>
                  )}
                </div>
                <PlanUpsellBanner
                  moment={secondDeviceMoment}
                  lang={lang}
                  showSyncAction
                  onSyncThisDevice={() => setSyncSimulated(true)}
                  onSeePlan={() => openMomentSheet("second_device")}
                  className="mb-0"
                />
              </div>
            )}
            {connectorCapMoment && (
              <div>
                <p className="mb-1 text-[11px] text-[var(--text-secondary)]">Daily agent change cap (`connector_cap`)</p>
                <PlanUpsellBanner
                  moment={connectorCapMoment}
                  lang={lang}
                  onSeePlan={() => openMomentSheet("connector_cap")}
                  className="mb-0"
                />
              </div>
            )}
          </div>
        </section>

        {/* 4. Settings surfaces */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">4. Settings surfaces</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Settings ▸ Account / Devices, Settings ▸ Agents, and the live Settings ▸ Septena Plus view driven by the active Plan preset.
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Account & Devices */}
            <div className={`${cardClass} space-y-4`}>
              <h3 className="text-sm font-semibold">Settings ▸ Account / Devices</h3>
              {devicesFullMoment && (
                <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
                  <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <span className="font-medium text-[var(--text-primary)]">Free (1/1 slot)</span>
                    <span>{settingsCopy("access_devices", "slotsUsed", lang, { used: "1", limit: "1" })}</span>
                  </div>
                  <PlanUpsellCard
                    moment={devicesFullMoment}
                    lang={lang}
                    onSeePlan={() => openMomentSheet("devices_full")}
                  />
                </div>
              )}
              {secondDeviceMoment && (
                <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--text-primary)]">Free (2nd device blocked)</span>
                    <span className="text-[var(--text-secondary)]">
                      {settingsCopy("sync_account_status", "notSyncing", lang)}
                    </span>
                  </div>
                  <PlanUpsellCard
                    moment={secondDeviceMoment}
                    lang={lang}
                    showSyncAction
                    onSyncThisDevice={() => setSyncSimulated(true)}
                    onSeePlan={() => openMomentSheet("second_device")}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Live plus_offer */}
          <div className={`${cardClass} space-y-4 text-xs`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h3 className="text-sm font-semibold">Settings ▸ Septena Plus (live preset: {PLAN_PREVIEW_PRESETS.find((p) => p.id === planPreset)?.label})</h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Mirrors `plus_offer` for the currently selected Plan preset above.
                </p>
              </div>
              <span className="rounded bg-[var(--bg-hover)] px-2 py-0.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                tier: {liveTier ?? "free"} · above: {liveAbove.length > 0 ? liveAbove.join(", ") : "none"}
              </span>
            </div>
            <div className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
              <PlanWash tier={liveTier ?? "plus"} isDark={isDark} brandHex={brandHex} height={150} />
              <div className="relative z-10">
                {liveTier ? (
                  <PlanHead
                    tier={liveTier}
                    lang={lang}
                    line={liveStatusText ?? registryText(tierCard(liveTier)?.detail ?? "", lang)}
                  />
                ) : (
                  <div>
                    <p className="text-base font-bold text-[var(--text-primary)]">{registryText(PLAN_UI.headline, lang)}</p>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{registryText(PLAN_UI.subhead, lang)}</p>
                    {liveStatusText ? (
                      <p className="mt-2 text-xs text-[var(--text-secondary)]">{liveStatusText}</p>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
            {liveTier ? (
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {registryText(PLAN_UI.paywall.yourPlanIncludes, lang)}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {tierBenefits(liveTier).map((b) => (
                    <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
                  ))}
                </div>
              </div>
            ) : null}
            {liveAbove.length > 0 && (
              <div className="grid gap-4 border-t border-[var(--border-subtle)] pt-4 md:grid-cols-2">
                {liveAbove.map((t) => (
                  <div
                    key={t}
                    className="relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4"
                  >
                    <PlanWash tier={t} isDark={isDark} brandHex={brandHex} height={120} />
                    <div className="relative z-10 space-y-3">
                      <PlanHead tier={t} lang={lang} markSize={40} line={registryText(tierCard(t)?.detail ?? "", lang)} />
                      {tierBenefits(t).map((b) => (
                        <PlanBenefitRow key={b.id} benefit={b} lang={lang} />
                      ))}
                      <PlanPriceLine tier={t} lang={lang} />
                      <button
                        type="button"
                        onClick={() => setModalSheet({ upsellId: null, tier: t, forceLowerPlan: false })}
                        className="rounded-lg px-3 py-1.5 text-sm font-semibold"
                        style={{ background: "var(--brand)", color: "var(--brand-ink)" }}
                      >
                        {registryText(t === "pro" ? PLAN_UI.paywall.seePro : PLAN_UI.paywall.seePlus, lang)}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 5. Task-row inline notes */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">5. Task-row inline notes</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Toggle <strong>First time</strong> vs <strong>Already seen</strong> in the top bar to verify how `InlinePlanUpsell` collapses detail text once seen.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {fileElsewhereMoment && (
              <div className={`${cardClass} space-y-2.5 text-xs`}>
                <p className="font-semibold text-[var(--text-primary)]">Attachments (`file_elsewhere`)</p>
                <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <Paperclip className="h-3.5 w-3.5" />
                  <span className="rounded-md bg-[var(--bg-hover)] px-2 py-1">project-brief.pdf · 2.4 MB</span>
                </div>
                <InlinePlanUpsell
                  moment={fileElsewhereMoment}
                  seen={seenState}
                  lang={lang}
                  onSeePlus={() => openMomentSheet("file_elsewhere")}
                />
              </div>
            )}
            {historyEdgeMoment && (
              <div className={`${cardClass} space-y-2.5 text-xs`}>
                <p className="font-semibold text-[var(--text-primary)]">Task history footer (`history_edge`)</p>
                <div className="space-y-1 rounded-lg border border-[var(--border-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
                  <div className="font-mono-tabular flex justify-between">
                    <span>Claude · edit</span>
                    <span>30 days ago</span>
                  </div>
                  <InlinePlanUpsell
                    moment={historyEdgeMoment}
                    seen={seenState}
                    lang={lang}
                    onSeePlus={() => openMomentSheet("history_edge")}
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 6. All upsell moments */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold tracking-tight">6. All upsell moments ({PLAN_UI.upsells.length})</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Every entry in `registry/plans.json` `upsells`. Click <strong>Open sheet</strong> to launch the real `PlanSheet`.
              </p>
            </div>
            {liveTier === "pro" && (
              <span className="text-[11px] text-[var(--text-secondary)]">
                Pro has no upgrade tier above it in Settings; sheets below open against the eligible lower plan.
              </span>
            )}
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {PLAN_UI.upsells.map((moment) => {
              const targetTier: PlanTier = moment.plan === "pro" ? "pro" : "plus";
              return (
                <div key={moment.id} className={`${cardClass} flex flex-col justify-between gap-3`}>
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                        {moment.id}
                      </span>
                      <PlanMark tier={targetTier} size={24} />
                    </div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{registryText(moment.title, lang)}</p>
                    <p className="text-xs text-[var(--text-secondary)]">{registryText(moment.detail, lang)}</p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {UPSELL_LOCATIONS[moment.id] ?? `Target plan: ${targetTier}`}
                    </p>
                  </div>
                  <div className="border-t border-[var(--border-subtle)] pt-2.5">
                    <button
                      type="button"
                      onClick={() => openMomentSheet(moment.id)}
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                      style={{ backgroundColor: "var(--brand)", color: "var(--brand-ink)" }}
                    >
                      Open sheet
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <PlanSheet
        open={modalSheet !== null}
        onClose={() => setModalSheet(null)}
        plan={sheetPlan}
        upsellId={modalSheet?.upsellId ?? null}
        initialTier={modalSheet?.tier ?? null}
        lang={lang}
        deviceNotSyncing={modalSheet?.upsellId === "second_device"}
        onSyncThisDevice={async () => {
          setSyncSimulated(true);
        }}
        isDark={isDark}
        brandHex={brandHex}
      />

      <FirstRunModal
        screens={firstRunPreview?.screens ?? null}
        index={firstRunPreview?.index ?? 0}
        language={lang}
        isDark={isDark}
        accountEmail={previewHasEmail ? "mz@envisioning.com" : null} // septena-lint:allow contact-email — sample preview email for SystemPreview toggle
        previewSubmitLetters
        onNext={() =>
          setFirstRunPreview((p) => (p && p.index + 1 < p.screens.length ? { ...p, index: p.index + 1 } : null))
        }
        onBack={() => setFirstRunPreview((p) => (p && p.index > 0 ? { ...p, index: p.index - 1 } : p))}
        onSkip={() =>
          setFirstRunPreview((p) => {
            if (!p) return null;
            const next = skipTarget(p.screens, p.index);
            return next < p.screens.length ? { ...p, index: next } : null;
          })
        }
        onClose={() => setFirstRunPreview(null)}
      />
    </div>
  );
}
