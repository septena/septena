"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { AccessSummary } from "@/lib/types";
import { CircleCheck, FlaskConical, MessagesSquare, MonitorSmartphone } from "lucide-react";
import { DESIGN_TOKENS, FIRST_RUN, SETTINGS_REGISTRY, registryText } from "@/lib/generated/registries";
import { hexWithAlpha } from "@/lib/headerWash";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { qrMatrix } from "@/lib/qrMatrix";
import { copyToClipboard } from "@/lib/clipboard";
import { DirectoryButton, LISTED_DIRECTORIES, OTHER_AGENT_CHOICES, choiceCopyValue } from "./AgentConnect";
import { HeaderWash } from "./HeaderWash";
import { QrCode } from "./QrCode";

// What follows sign-in on the web (registry `firstRun`, as on every device): the beta screen for a
// new account (every new account is in the beta, ADR 0078), or "Welcome back" for an account that already exists. The welcome itself, with
// Create account and Sign in, is the sign-in screen (`SignInScreen`). After the beta screen a new account sees the agent
// step, then "Your other devices" (ADR 0076: a QR code for `getUrl` on a large screen, the link with Copy
// on a phone), then Today. The screen wears Persimmon whatever accent the user picked, and every word comes from the
// registry.

export type FirstRunStepKind = "connectAgent" | "devices" | "beta" | "finish";

/** A word of the Settings ▸ Agents connect section (`settings.json` `claude_connector`). */
function connectorCopy(id: string, lang: string): string {
  const list = SETTINGS_REGISTRY.copy.claude_connector as ReadonlyArray<{ id: string; label: string }>;
  return registryText(list.find((e) => e.id === id)?.label ?? id, lang);
}

interface FirstRunModalProps {
  /** The step to show, or null when closed. */
  step: FirstRunStepKind | null;
  language: string;
  isDark: boolean;
  onFinish: () => Promise<void>;
  /** Reads the account's connections. While the agent step shows, the modal polls it and turns
   * into "<agent> is connected" when a new agent appears (issue #1281). No poll without it. */
  loadAccess?: () => Promise<AccessSummary>;
}

/** How often the agent step asks whether an agent connected. */
const CONNECT_POLL_MS = 3000;

/** The agent that connected after the step opened, or null. */
function newAgent(before: ReadonlySet<string>, now: AccessSummary): string | null {
  const added = now.connections.filter((c) => c.active !== false && !before.has(c.id));
  if (added.length === 0) return null;
  const latest = added.reduce((a, b) => ((b.createdAt ?? 0) > (a.createdAt ?? 0) ? b : a));
  return latest.name?.trim() || latest.clientName?.trim() || "Your agent";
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
  primary?: { title: string; action: string };
  afterDone?: { title: string; action: string };
  connected?: { title: string; body: string };
}
const STEPS: readonly Step[] = FIRST_RUN.steps;

export function FirstRunModal({ step: kind, language, isDark, onFinish, loadAccess }: FirstRunModalProps) {
  useEscapeToClose(kind !== null, () => void onFinish());
  const [copied, setCopied] = useState<string | null>(null);
  const [interacted, setInteracted] = useState(false);
  // A refused clipboard write shows a line instead of a false "Copied" (#1251).
  const [copyFailed, setCopyFailed] = useState(false);
  const [connectedAgent, setConnectedAgent] = useState<string | null>(null);
  useEffect(() => {
    setCopied(null);
    setInteracted(false);
    setConnectedAgent(null);
  }, [kind]);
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
          const name = newAgent(before, now);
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
  }, [kind, loadAccess]);
  const getQr = useMemo(() => qrMatrix(FIRST_RUN.getUrl), []);
  const step = kind ? STEPS.find((s) => s.kind === kind) : undefined;
  if (!kind || !step) return null;
  // A point with `platforms` shows only there (the beta checklist point, ADR 0079).
  const webPoints = (step.points ?? []).filter((pt) => !pt.platforms || pt.platforms.includes("web"));

  const persimmon = DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon") ?? DESIGN_TOKENS.fruitAccents[0];
  const brand = isDark ? persimmon.dark : persimmon.light;
  const brandInk = isDark ? persimmon.checkDark : persimmon.checkLight;
  const style = { ["--accent" as string]: brand, ["--accent-check" as string]: brandInk } as CSSProperties;
  // "Welcome back" is the finish step's returning copy.
  const title = kind === "finish" ? step.returningTitle ?? step.title : step.title;
  const body = kind === "finish" ? step.returningBody ?? step.body : step.body;
  const Icon =
    kind === "beta" ? FlaskConical : kind === "connectAgent" ? MessagesSquare : kind === "devices" ? MonitorSmartphone : CircleCheck;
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
        className="relative w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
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
        <div className="relative z-10 px-7 pb-2 pt-8">
          <div
            className="flex h-14 w-14 items-center justify-center rounded-full"
            style={{ backgroundColor: `color-mix(in srgb, ${brand} 14%, transparent)`, color: brand }}
          >
            <Icon className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 id="first-run-title" className="mt-5 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            {registryText(title, language)}
          </h2>
          {body && <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">{registryText(body, language)}</p>}
          {kind === "connectAgent" && connectedAgent && step.connected && (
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
            </div>
          )}
          {kind === "connectAgent" && !(connectedAgent && step.connected) && (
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
                      <li key={choice.id} className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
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
                {step.qr && <p className="mt-3 text-sm text-[var(--text-secondary)]">{registryText(step.qr.detail, language)}</p>}
              </div>
              <div className="flex items-center justify-between gap-3 sm:mt-4 sm:border-t sm:border-[var(--border-subtle)] sm:pt-4">
                <p className="min-w-0 truncate font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">{getLink}</p>
                <button type="button" className={rowButton} onClick={copyGetLink}>
                  {connectorCopy(copied === "getUrl" ? "copied" : "copy", language)}
                </button>
              </div>
            </div>
          )}
          {copyFailed && (
            <p role="alert" className="mt-3 text-xs text-[var(--text-secondary)]">
              {connectorCopy("copyFailed", language)}
            </p>
          )}
          {step.footnote && !connectedAgent && <p className="mt-3 text-xs text-[var(--text-secondary)]">{registryText(step.footnote, language)}</p>}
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
        <div className="relative z-10 px-7 pb-7 pt-5">
          <button
            type="button"
            autoFocus
            onClick={() => void onFinish()}
            className="inline-flex w-full items-center justify-center rounded-xl px-4 py-3 text-[15px] font-semibold shadow-sm hover:opacity-95"
            style={{ backgroundColor: brand, color: brandInk }}
          >
            {registryText(((kind === "connectAgent" || kind === "devices") && (interacted || connectedAgent) ? step.afterDone?.title : undefined) ?? step.primary?.title ?? "", language)}
          </button>
        </div>
      </div>
    </div>
  );
}
