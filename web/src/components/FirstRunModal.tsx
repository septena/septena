"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { AccessSummary } from "@/lib/types";
import { CircleCheck, FlaskConical, Mail, MessagesSquare, MonitorSmartphone } from "lucide-react";
import { DESIGN_TOKENS, FIRST_RUN, SETTINGS_REGISTRY, registryText } from "@/lib/generated/registries";
import type { WelcomeScreen, WelcomeStepKind } from "@/lib/welcome";
import { hexWithAlpha } from "@/lib/headerWash";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { qrMatrix } from "@/lib/qrMatrix";
import { copyToClipboard } from "@/lib/clipboard";
import { ChoiceMark, DirectoryButton, LISTED_DIRECTORIES, OTHER_AGENT_CHOICES, choiceCopyValue } from "./AgentConnect";
import { HeaderWash } from "./HeaderWash";
import { QrCode } from "./QrCode";
import { TourMini } from "./TourMini";

// The welcome after sign-in on the web (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.1): one modal, one
// screen at a time. The screens come from `lib/welcome.ts` (the registry's `firstRun.paths`): the shape
// tour's cards first, then the beta screen, the agent step, "Your other devices" or "Welcome back". Dots
// show where the person is; Back and Skip are on every screen; Escape ends the welcome. Arrow keys and
// Return move between screens. The screen wears Persimmon whatever accent the user picked, and every word
// comes from the registry.

export type FirstRunStepKind = WelcomeStepKind;

/** A word of the Settings ▸ Agents connect section (`settings.json` `claude_connector`). */
function connectorCopy(id: string, lang: string): string {
  const list = SETTINGS_REGISTRY.copy.claude_connector as ReadonlyArray<{ id: string; label: string }>;
  return registryText(list.find((e) => e.id === id)?.label ?? id, lang);
}

interface FirstRunModalProps {
  /** The screens of this welcome, or null when closed. */
  screens: readonly WelcomeScreen[] | null;
  /** The screen on show. */
  index: number;
  language: string;
  isDark: boolean;
  /** Pre-fills the email field on the `letters` step when the account has an email sign-in method. */
  accountEmail?: string | null;
  /** Simulates the email subscribe request inside `/system` without hitting the live endpoint. */
  previewSubmitLetters?: boolean;
  /** The primary button: the next screen, or the end of the welcome on the last one. */
  onNext: () => void;
  onBack: () => void;
  /** Past the tour on a tour card, past the step on a step. */
  onSkip: () => void;
  /** Escape: the welcome ends at once. */
  onClose: () => void;
  /** Reads the account's connections. While the agent step shows, the modal polls it and turns
   * into "<agent> is connected" when a new agent appears (issue #1281). No poll without it. */
  loadAccess?: () => Promise<AccessSummary>;
}

/** How often the agent step asks whether an agent connected. */
const CONNECT_POLL_MS = 3000;

/** The agent that connected after the step opened, or null. */
function newAgent(before: ReadonlySet<string>, now: AccessSummary, language: string): string | null {
  const added = now.connections.filter((c) => c.active !== false && !before.has(c.id));
  if (added.length === 0) return null;
  const latest = added.reduce((a, b) => ((b.createdAt ?? 0) > (a.createdAt ?? 0) ? b : a));
  return latest.name?.trim() || latest.clientName?.trim() || registryText(CONNECTED_FALLBACK, language);
}

interface Step {
  kind: string;
  title: string;
  body?: string;
  returningTitle?: string;
  returningBody?: string;
  points?: readonly { icon: string; title: string; detail: string; platforms?: readonly string[] }[];
  footnote?: string;
  choices?: readonly { id: string; title: string; detail: string; action: string; value?: string }[];
  qr?: { detail: string };
  letters?: { toggle: string; toggleDetail: string; placeholder: string; submit: string; sending: string; sent: string; badEmail: string; failed: string };
  primary?: { title: string; action: string };
  afterDone?: { title: string; action: string };
  connected?: { title: string; body: string; tip?: string; fallbackAgent?: string };
}
const STEPS: readonly Step[] = FIRST_RUN.steps as readonly Step[];
const CONNECTED_FALLBACK = STEPS.find((s) => s.kind === "connectAgent")?.connected?.fallbackAgent ?? "";
/** A word of the tour chrome (`firstRun.tour.chrome`). */
function tourChrome(id: string, lang: string, vars?: Record<string, string | number>): string {
  const entry = (FIRST_RUN.tour.chrome as ReadonlyArray<{ id: string; label: string }>).find((c) => c.id === id);
  return registryText(entry?.label ?? id, lang, vars);
}
const BACK_LABEL = (FIRST_RUN.chrome as ReadonlyArray<{ id: string; label: string }>).find((c) => c.id === "back")?.label ?? "Back";
/** The last screen's button when the tour ends the welcome (local mode): the finish step's own words. */
const OPEN_TODAY = STEPS.find((s) => s.kind === "finish")?.primary?.title ?? "";

export function FirstRunModal({ screens, index, language, isDark, accountEmail, previewSubmitLetters, onNext, onBack, onSkip, onClose, loadAccess }: FirstRunModalProps) {
  const screen = screens?.[index] ?? null;
  const kind = screen && screen.kind !== "tour" ? screen.kind : null;
  const tourCard = screen?.kind === "tour" ? screen.card : null;
  const greeting = kind === "greeting" || kind === "finish";
  const total = screens?.length ?? 0;
  const isLast = index === total - 1;
  useEscapeToClose(screen !== null, onClose);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const lettersInputRef = useRef<HTMLInputElement>(null);
  // Each screen puts focus on its primary button, so Return and Tab start from the action.
  useEffect(() => {
    if (screen) primaryRef.current?.focus();
  }, [screen, index]);
  const [copied, setCopied] = useState<string | null>(null);
  const [interacted, setInteracted] = useState(false);
  // A refused clipboard write shows a line instead of a false "Copied" (#1251).
  const [copyFailed, setCopyFailed] = useState(false);
  const [connectedAgent, setConnectedAgent] = useState<string | null>(null);
  const [lettersOptIn, setLettersOptIn] = useState(false);
  const [lettersEmail, setLettersEmail] = useState("");
  const [lettersStatus, setLettersStatus] = useState<"idle" | "sending" | "sent" | "badEmail" | "failed">("idle");
  useEffect(() => {
    setCopied(null);
    setInteracted(false);
    setConnectedAgent(null);
    setLettersOptIn(false);
    setLettersEmail(accountEmail ?? "");
    setLettersStatus("idle");
  }, [kind, index, accountEmail]);
  useEffect(() => {
    if (kind === "letters" && lettersOptIn && !lettersEmail.trim()) {
      lettersInputRef.current?.focus();
    }
  }, [kind, lettersOptIn, lettersEmail]);
  // The agent step watches for a new connection: the agents the account had when the step opened
  // are the baseline, and the first one after that flips the step to "connected". It stops then.
  useEffect(() => {
    if (kind !== "connectAgent" || !loadAccess) return;
    let stopped = false;
    let before: Set<string> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const now = await loadAccess();
        if (stopped) return;
        if (!before) {
          before = new Set(now.connections.map((c) => c.id));
        } else {
          const name = newAgent(before, now, language);
          if (name) {
            setConnectedAgent(name);
            return;
          }
        }
      } catch {
        // Offline or signed out for a moment: the next tick tries again.
      }
      if (!stopped) timer = setTimeout(() => void tick(), CONNECT_POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [kind, loadAccess, language]);
  const getQr = useMemo(() => qrMatrix(FIRST_RUN.getUrl), []);
  const step = kind ? STEPS.find((s) => s.kind === kind) : undefined;
  if (!screen || (!tourCard && !step)) return null;
  // A point with `platforms` shows only there (the beta checklist point, ADR 0079).
  const webPoints = (step?.points ?? []).filter((pt) => !pt.platforms || pt.platforms.includes("web"));

  const persimmon = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon") ?? DESIGN_TOKENS.fruitAccents[0];
  const brand = isDark ? persimmon.dark : persimmon.light;
  const brandInk = isDark ? persimmon.checkDark : persimmon.checkLight;
  const style = { ["--accent" as string]: brand, ["--accent-check" as string]: brandInk } as CSSProperties;
  // "Welcome back" is the finish step's returning copy.
  const title = tourCard ? tourCard.title : kind === "finish" ? step?.returningTitle ?? step?.title ?? "" : step?.title ?? "";
  const body = tourCard ? tourCard.body : kind === "finish" ? step?.returningBody ?? step?.body : step?.body;
  // The primary button: Next on a tour card; the step's own words on a step. A finish button that is not
  // on the last screen says Continue and moves on (`firstRun.paths`).
  const lettersActionActive = kind === "letters" && Boolean(step?.letters) && lettersOptIn && lettersStatus !== "sent";
  const stepDone =
    (kind === "connectAgent" && (interacted || Boolean(connectedAgent))) ||
    (kind === "devices" && interacted) ||
    (kind === "letters" && lettersStatus === "sent");
  const stepPrimary = (stepDone ? step?.afterDone?.title : undefined) ?? step?.primary?.title ?? "";
  const primaryLabel = lettersActionActive && step?.letters
    ? registryText(lettersStatus === "sending" ? step.letters.sending : step.letters.submit, language)
    : tourCard
      ? isLast
        ? registryText(OPEN_TODAY, language)
        : tourChrome("tourNext", language)
      : isLast
        ? stepDone
          ? registryText(OPEN_TODAY, language)
          : registryText(step?.primary?.title ?? "", language)
        : step?.primary?.action === "finish"
          ? tourChrome("tourContinue", language)
          : registryText(stepPrimary, language);
  const primaryDisabled = lettersActionActive && (lettersStatus === "sending" || !lettersEmail.trim());
  // Arrow keys move between screens; Return on the dialog itself is the primary button. A focused
  // button keeps its own Return, and a text field keeps its arrows.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    if (target.closest("input, textarea, select, [contenteditable=true]")) return;
    if (e.key === "ArrowRight" || (e.key === "Enter" && !target.closest("button, a"))) {
      e.preventDefault();
      onNext();
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      onBack();
    }
  };
  const Icon =
    tourCard ? CircleCheck : kind === "beta" ? FlaskConical : kind === "connectAgent" ? MessagesSquare : kind === "devices" ? MonitorSmartphone : kind === "letters" ? Mail : CircleCheck;
  const submitLetters = async () => {
    const email = lettersEmail.trim();
    if (!email || lettersStatus === "sending") return;
    setLettersStatus("sending");
    if (previewSubmitLetters) {
      setLettersStatus(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? "sent" : "badEmail");
      return;
    }
    try {
      const res = await fetch(FIRST_RUN.lettersUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, source: "onboarding:web" }),
      });
      if (res.ok) {
        setLettersStatus("sent");
        return;
      }
      setLettersStatus(res.status === 400 ? "badEmail" : "failed");
    } catch {
      setLettersStatus("failed");
    }
  };
  // The link as a person types it: no scheme.
  const getLink = FIRST_RUN.getUrl.replace(/^https:\/\//, "");
  const copyValue = (id: string, value: string) =>
    void copyToClipboard(value).then((ok) => {
      setCopyFailed(!ok);
      setCopied(ok ? id : null);
      if (ok) setInteracted(true);
    });
  const copyGetLink = () => copyValue("getUrl", FIRST_RUN.getUrl);
  const rowButton =
    "inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" style={style}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-title"
        onKeyDown={onKeyDown}
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[160px] overflow-hidden">
          <div
            className="absolute inset-0"
            style={{
              backgroundImage: `linear-gradient(to bottom, ${hexWithAlpha(brand, isDark ? 0.16 : 0.1)}, transparent)`,
            }}
          />
          <HeaderWash
            style="topography"
            isDark={isDark}
            accentHex={brand}
            intensity={62}
            motion="slowDrift"
            seed={7}
            fadeHeight={160}
            fullBleed
          />
        </div>
        {/* Where the person is: one dot per screen, the current one filled (screen readers hear the step). */}
        <div className="relative z-10 flex items-center justify-between gap-3 px-7 pt-5">
          <div aria-hidden="true" className="flex items-center gap-1.5">
            {screens?.map((_, i) => (
              <span
                key={i}
                className="h-1.5 w-1.5 rounded-full transition-colors"
                style={{ backgroundColor: i === index ? brand : `color-mix(in srgb, ${brand} 28%, transparent)` }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {tourChrome("tourSkip", language)}
          </button>
        </div>
        <p className="sr-only" aria-live="polite">
          {`${tourChrome("tourProgress", language, { n: index + 1, total })}: ${registryText(title, language)}`}
        </p>
        <div className={greeting ? "relative z-10 px-7 pb-6 pt-4 text-center text-balance" : "relative z-10 px-7 pb-2 pt-4"}>
          {greeting ? (
            <div className="flex justify-center py-7">
              <img src="/icon.svg" width={104} height={104} alt="" draggable={false} className="drop-shadow-lg" />
            </div>
          ) : tourCard ? (
            <TourMini key={tourCard.id} card={tourCard} lang={language} />
          ) : (
            <div
              className="flex h-14 w-14 items-center justify-center rounded-full"
              style={{ backgroundColor: `color-mix(in srgb, ${brand} 14%, transparent)`, color: brand }}
            >
              <Icon className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
          <h2 id="first-run-title" className="mt-5 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            {registryText(title, language)}
          </h2>
          {body && <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">{registryText(body, language)}</p>}
          {tourCard?.showLink && (
            <a
              href={tourCard.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-block text-sm font-medium underline-offset-2 hover:underline"
              style={{ color: brand }}
            >
              {registryText(FIRST_RUN.tour.link.title, language)}
            </a>
          )}
          {kind === "connectAgent" && connectedAgent && step?.connected && (
            <div className="mt-6 rounded-xl bg-[var(--bg-sidebar)] p-5" role="status">
              <p className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <CircleCheck className="h-4 w-4 shrink-0" style={{ color: brand }} aria-hidden="true" />
                {registryText(step.connected.title, language, { agent: connectedAgent })}
              </p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {registryText(step.connected.body, language, { agent: connectedAgent })}
              </p>
              <div className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] p-3">
                <p className="min-w-0 text-sm text-[var(--text-primary)]">{FIRST_RUN.prompts.first}</p>
                <button type="button" className={rowButton} onClick={() => copyValue("firstPrompt", FIRST_RUN.prompts.first)}>
                  {connectorCopy(copied === "firstPrompt" ? "copied" : "copy", language)}
                </button>
              </div>
              {step.connected.tip && (
                <p className="mt-2.5 text-xs text-[var(--text-secondary)]">
                  {registryText(step.connected.tip, language)}
                </p>
              )}
            </div>
          )}
          {kind === "connectAgent" && !(connectedAgent && step?.connected) && (
            <div className="mt-6 space-y-4">
              {/* One Connect button per agent whose directory lists Septena, then Other agents
                  (FIRST_RUN_JOURNEY_SPEC §4.1 B1, §4.2). The step body above is the explainer. */}
              {LISTED_DIRECTORIES.map((dir) => (
                <DirectoryButton
                  key={dir.id}
                  dir={dir}
                  label={connectorCopy("connectDirectory", language).replace("{name}", dir.name)}
                  onOpen={() => setInteracted(true)}
                />
              ))}
              {OTHER_AGENT_CHOICES.length > 0 && (
                <div className="rounded-xl bg-[var(--bg-sidebar)] p-5">
                  <p className="text-xs font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                    {connectorCopy("otherAgents", language)}
                  </p>
                  <ul className="mt-3 space-y-4">
                    {OTHER_AGENT_CHOICES.map((choice) => (
                      <li key={choice.id} className="flex items-center gap-3">
                        <ChoiceMark choice={choice} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[var(--text-primary)]">{registryText(choice.title, language)}</p>
                          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">{registryText(choice.detail, language)}</p>
                          {choice.action === "copyConnectorUrl" && (
                            <p className="mt-1 truncate font-mono-tabular text-xs text-[var(--text-secondary)]">{FIRST_RUN.connectorUrl}</p>
                          )}
                        </div>
                        <button type="button" className={rowButton} onClick={() => copyValue(choice.id, choiceCopyValue(choice))}>
                          {connectorCopy(copied === choice.id ? "copied" : "copy", language)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {kind === "devices" && (
            <div className="mt-6 rounded-xl bg-[var(--bg-sidebar)] p-5">
              {/* A large screen shows the QR code for a phone camera; a phone shows only the link. */}
              <div className="hidden flex-col items-center sm:flex">
                <div className="h-40 w-40 overflow-hidden rounded-lg">
                  <QrCode size={getQr.size} modules={getQr.modules} label={getLink} />
                </div>
                {step?.qr && <p className="mt-3 text-sm text-[var(--text-secondary)]">{registryText(step.qr.detail, language)}</p>}
              </div>
              <div className="flex items-center justify-between gap-3 sm:mt-4 sm:border-t sm:border-[var(--border-subtle)] sm:pt-4">
                <p className="min-w-0 truncate font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">{getLink}</p>
                <button type="button" className={rowButton} onClick={copyGetLink}>
                  {connectorCopy(copied === "getUrl" ? "copied" : "copy", language)}
                </button>
              </div>
            </div>
          )}
          {kind === "letters" && step?.letters && (
            <div className="mt-6 rounded-xl bg-[var(--bg-sidebar)] p-5">
              {lettersStatus === "sent" ? (
                <p role="status" className="flex items-start gap-2 text-sm leading-relaxed text-[var(--text-primary)]">
                  <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" style={{ color: brand }} aria-hidden="true" />
                  <span>{registryText(step.letters.sent, language)}</span>
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (lettersOptIn) void submitLetters();
                  }}
                  className="space-y-3"
                >
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={lettersOptIn}
                      onChange={(e) => {
                        setLettersOptIn(e.target.checked);
                        if (!e.target.checked && (lettersStatus === "badEmail" || lettersStatus === "failed")) {
                          setLettersStatus("idle");
                        }
                      }}
                      style={{ accentColor: brand }}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-subtle)]"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[var(--text-primary)]">
                        {registryText(step.letters.toggle, language)}
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                        {registryText(step.letters.toggleDetail, language)}
                      </span>
                    </span>
                  </label>
                  {lettersOptIn && (
                    <div className="space-y-2 pl-7">
                      <input
                        ref={lettersInputRef}
                        type="email"
                        required
                        value={lettersEmail}
                        onChange={(e) => {
                          setLettersEmail(e.target.value);
                          if (lettersStatus === "badEmail" || lettersStatus === "failed") setLettersStatus("idle");
                        }}
                        placeholder={registryText(step.letters.placeholder, language)}
                        aria-label={registryText(step.letters.placeholder, language)}
                        autoComplete="email"
                        disabled={lettersStatus === "sending"}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
                      />
                      {(lettersStatus === "badEmail" || lettersStatus === "failed") && (
                        <p role="alert" className="text-xs text-[var(--text-secondary)]">
                          {registryText(lettersStatus === "badEmail" ? step.letters.badEmail : step.letters.failed, language)}
                        </p>
                      )}
                    </div>
                  )}
                </form>
              )}
            </div>
          )}
          {copyFailed && (
            <p role="alert" className="mt-3 text-xs text-[var(--text-secondary)]">
              {connectorCopy("copyFailed", language)}
            </p>
          )}
          {step?.footnote && !connectedAgent && <p className="mt-3 text-xs text-[var(--text-secondary)]">{registryText(step.footnote, language)}</p>}
          {kind === "beta" && webPoints.length > 0 && (
            <ul className="mt-6 space-y-4 rounded-xl bg-[var(--bg-sidebar)] p-5">
              {webPoints.map((pt) => (
                <li key={pt.title} className="flex gap-3">
                  <span aria-hidden="true" className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: brand }} />
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">{registryText(pt.title, language)}</p>
                    <p className="mt-0.5 text-sm text-[var(--text-secondary)]">{registryText(pt.detail, language)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="relative z-10 flex items-center gap-3 px-7 pb-7 pt-5">
          {index > 0 && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] px-4 py-3 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {registryText(BACK_LABEL, language)}
            </button>
          )}
          <button
            ref={primaryRef}
            type="button"
            disabled={primaryDisabled}
            onClick={() => {
              if (lettersActionActive) void submitLetters();
              else onNext();
            }}
            className="inline-flex w-full items-center justify-center rounded-xl px-4 py-3 text-[15px] font-semibold shadow-sm hover:opacity-95 disabled:opacity-50"
            style={{ backgroundColor: brand, color: brandInk }}
          >
            {primaryLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
