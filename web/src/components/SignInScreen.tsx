"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, RefreshCw, Smartphone } from "lucide-react";
import { ApiError, SeptenaApiClient } from "@/lib/api/client";
import { DESIGN_TOKENS, FIRST_RUN, SIGN_IN, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { hexWithAlpha } from "@/lib/headerWash";
import { planColors } from "@/lib/plans";
import type { AuthMethodEntry, DeviceStartResponse, SessionResponse } from "@/lib/types";
import { HeaderWash } from "./HeaderWash";
import { QrCode } from "./QrCode";
import { RegistryIcon } from "./RegistryIcon";

interface SignInScreenProps {
  api: SeptenaApiClient;
  language: string;
  isDark: boolean;
  dayISO: string;
  accountSwitchError?: string | null;
  /** Resolves when the app has taken the session (or rejects when it could not start it). */
  onSignedIn: (session: SessionResponse) => void | Promise<void>;
  /**
   * "Start without an account" (ADR 0077, the welcome's `startLocal` link). Absent: the link is hidden,
   * as on a device that holds an account's tasks.
   */
  onStartLocal?: () => void;
  /** Local mode opens the account step over the list: the card to show first. */
  initialCard?: "createAccount" | "account";
  /** Local mode: back to the list without signing in. Replaces Back on the account card. */
  onClose?: () => void;
}

type OidcProviderId = "apple" | "google" | "microsoft";
const OIDC_PROVIDERS = new Set<string>(["apple", "google", "microsoft"]);

// Every wait on the network ends (AGENTS.md "No launch or load state without
// an exit"): a request that does not answer in time counts as a network error.
const METHODS_TIMEOUT_MS = 8000;
const REQUEST_TIMEOUT_MS = 15000;

type MethodId = (typeof SIGN_IN.methods)[number]["id"];

/** The methods to show, in the web order: registry flow, server switch (and `web: true` for OIDC). */
function visibleMethods(serverEntries: readonly AuthMethodEntry[]): MethodId[] {
  const byId = new Map<string, (typeof SIGN_IN.methods)[number]>(SIGN_IN.methods.map((m) => [m.id, m]));
  const serverById = new Map(serverEntries.map((e) => [e.id, e]));
  return SIGN_IN.order.web.filter((id) => {
    const method = byId.get(id);
    const flow: string | undefined = method?.flows.web;
    if (!flow || flow === "none") return false;
    const entry = serverById.get(id);
    if (!entry) return false;
    if (OIDC_PROVIDERS.has(id)) return entry.web === true;
    return true;
  });
}

function providerName(id: string): string {
  const method = SIGN_IN.methods.find((m) => m.id === id);
  return method && "name" in method ? method.name : id;
}

function methodTitle(id: MethodId, lang: string): string {
  const method = SIGN_IN.methods.find((m) => m.id === id);
  return registryText(method?.title ?? id, lang);
}

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function detectWebClientName(): string {
  if (typeof navigator === "undefined") return "Septena Web";
  const ua = navigator.userAgent;
  if (ua.includes("Firefox")) return "Web Firefox";
  if (ua.includes("Edg/")) return "Web Edge";
  if (ua.includes("Chrome") && !ua.includes("Edg/")) return "Web Chrome";
  if (ua.includes("Safari") && !ua.includes("Chrome")) return "Web Safari";
  return "Septena Web";
}

function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** Puts link elements where the registry sentence has `{name}` placeholders. */
function withLinks(text: string, links: Record<string, ReactNode>): ReactNode[] {
  return text.split(/(\{[a-zA-Z]+\})/).map((part, i) => {
    const name = part.match(/^\{([a-zA-Z]+)\}$/)?.[1];
    return <span key={i}>{name && name in links ? links[name] : part}</span>;
  });
}

interface PendingCollisionLink {
  email: string;
  provider: string;
  linkToken?: string;
}

/**
 * The welcome's three cards (registry `firstRun`, as on every device): the
 * welcome with Create account and Sign in, then the account step each opens.
 */
type WelcomeMode = "choose" | "createAccount" | "account";

interface WelcomeButton {
  title: string;
  action: string;
  platforms?: readonly string[];
}
interface WelcomeStep {
  id: string;
  kind: string;
  title: string;
  body?: string;
  footnote?: string;
  primary?: WelcomeButton;
  secondary?: WelcomeButton;
  links?: readonly WelcomeButton[];
}
const WELCOME_STEPS: readonly WelcomeStep[] = FIRST_RUN.steps;
const welcomeStep = (kind: string) => WELCOME_STEPS.find((s) => s.kind === kind);

/** The card a first-run action opens. */
function modeFor(action: string): WelcomeMode | null {
  if (action === "createAccount") return "createAccount";
  if (action === "showSignIn") return "account";
  return null;
}

/**
 * The card a provider sign-in started from (Create account or Sign in), kept across the provider's
 * redirect so the return lands on the same card. Session storage: this tab only.
 */
const OIDC_START_CARD_KEY = "septena.oidcStartCard";

/** True when this page load returns from a provider with a code to redeem (not a Settings link). */
function hasOidcCodeToRedeem(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  return params.get("oidc_link") !== "1" && params.has("oidc_code");
}

/**
 * The card to open first. A provider redirect lands back here mid sign-in: the card it started from
 * (the account card when unknown). A link
 * from septena.app names its card with `?start=create` or `?start=signin`; the parameter is taken off
 * the address once read, so a reload shows the welcome.
 */
let firstMode: WelcomeMode | null = null;
function initialMode(): WelcomeMode {
  if (typeof window === "undefined") return "choose";
  // Read once per page load: React may call an initializer twice.
  if (firstMode !== null) return firstMode;
  firstMode = readStartMode();
  return firstMode;
}

/**
 * The card a provider return opens, or null when this page load is no provider return. Local mode
 * reads it at boot to open its sign-in card, so the code is redeemed and the device's tasks move
 * into the account (#1416).
 */
export function oidcReturnCard(): "createAccount" | "account" | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get("oidc_link") === "1") return null;
  if (!params.has("oidc_code") && !params.has("oidc_error")) return null;
  return initialMode() === "createAccount" ? "createAccount" : "account";
}

/**
 * The message for a provider return with `?oidc_error=` (#1413). The person cancelled: none.
 * The backend sends a stable reason (`oidcFailReason`), never the provider's text.
 */
function oidcErrorMessage(reason: string, language: string): string | null {
  if (reason === "cancelled" || reason === "access_denied") return null;
  if (reason === "admin_consent") return registryText(SIGN_IN.errors.adminConsent, language);
  return registryText(SIGN_IN.errors.signInFailed, language);
}

function readStartMode(): WelcomeMode {
  const params = new URLSearchParams(window.location.search);
  if (params.has("oidc_code") || params.has("oidc_error")) {
    let card: string | null = null;
    try {
      card = window.sessionStorage.getItem(OIDC_START_CARD_KEY);
      window.sessionStorage.removeItem(OIDC_START_CARD_KEY);
    } catch {
      // Storage blocked: the account card.
    }
    return card === "createAccount" ? "createAccount" : "account";
  }
  const start = params.get("start");
  if (start === null) return "choose";
  params.delete("start");
  const rest = params.toString();
  window.history.replaceState({}, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  if (start === "create") return "createAccount";
  if (start === "signin") return "account";
  return "choose";
}

export function SignInScreen({ api, language, isDark, dayISO, accountSwitchError, onSignedIn, onStartLocal, initialCard, onClose }: SignInScreenProps) {
  const [mode, setMode] = useState<WelcomeMode>(() => initialCard ?? initialMode());
  // The link's card applies to this page load only: after a sign-out the welcome opens.
  useEffect(() => {
    firstMode = "choose";
  }, []);
  // null: the server's method list has not answered yet.
  const [methods, setMethods] = useState<MethodId[] | null>(null);
  const [showDevice, setShowDevice] = useState(false);
  // Busy from the first paint when a provider code waits to be redeemed, so the methods never flash.
  const [oidcBusy, setOidcBusy] = useState(hasOidcCodeToRedeem);
  const [oidcError, setOidcError] = useState<string | null>(null);
  const [collision, setCollision] = useState<PendingCollisionLink | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let server: AuthMethodEntry[];
      try {
        server = await withTimeout(METHODS_TIMEOUT_MS, (signal) => api.authMethodEntries(signal));
      } catch {
        // Fail closed: an unknown server gets device approval only, as before.
        server = [{ id: "device" }];
      }
      if (cancelled) return;
      const visible = visibleMethods(server);
      setMethods(visible.length > 0 ? visible : ["device"]);
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  // The redeem runs once per page load: a new `onSignedIn` from a parent render must not cancel it.
  const onSignedInRef = useRef(onSignedIn);
  useEffect(() => {
    onSignedInRef.current = onSignedIn;
  }, [onSignedIn]);

  // Redeem `?oidc_code=` (or show `?oidc_error=`) when returning from an OIDC provider.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("oidc_link") === "1") return;
    const code = params.get("oidc_code");
    const err = params.get("oidc_error");
    if (!code && !err) return;
    window.history.replaceState({}, "", window.location.pathname);
    if (err) {
      setOidcError(oidcErrorMessage(err, language));
      return;
    }
    if (!code) return;
    let cancelled = false;
    setOidcBusy(true);
    setOidcError(null);
    void (async () => {
      try {
        const res = await withTimeout(REQUEST_TIMEOUT_MS, (signal) => api.redeemOidcSignIn(code, signal));
        if (cancelled) return;
        if (res.status === "signed_in") {
          // Stay busy: the app replaces this screen once the session starts. Still here after
          // that: the session did not start, so the methods come back.
          await onSignedInRef.current(res.session);
          if (!cancelled) setOidcBusy(false);
          return;
        }
        setCollision({ email: res.email, provider: res.provider, linkToken: res.linkToken });
        setOidcBusy(false);
      } catch (error) {
        if (cancelled) return;
        // The server answered and refused the code: the sign-in did not finish. No answer: the network.
        setOidcError(registryText(error instanceof ApiError ? SIGN_IN.errors.signInFailed : SIGN_IN.errors.network, language));
        setOidcBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, language]);

  // The server said email sign-in is off: hide the form and fall back.
  const dropEmail = useCallback(() => {
    setMethods((prev) => {
      const next = (prev ?? []).filter((m) => m !== "email");
      return next.length > 0 ? next : ["device"];
    });
  }, []);

  const oidcMethods = (methods ?? []).filter((m): m is OidcProviderId => OIDC_PROVIDERS.has(m));
  const hasEmail = methods?.includes("email") ?? false;
  // Device approval signs in to an account that exists on another device, so Create account leaves it out.
  const hasDevice = (methods?.includes("device") ?? false) && mode !== "createAccount";
  const hasPrimary = oidcMethods.length > 0 || hasEmail;
  const deviceActive = methods !== null && hasDevice && (!hasPrimary || showDevice);

  const startOidc = (provider: OidcProviderId) => {
    if (typeof window === "undefined") return;
    const returnTo = `${window.location.origin}${window.location.pathname}`;
    try {
      window.sessionStorage.setItem(OIDC_START_CARD_KEY, mode === "createAccount" ? "createAccount" : "account");
    } catch {
      // Storage blocked: the return opens the account card.
    }
    window.location.href = api.oidcStartUrl(provider, returnTo);
  };

  const legalLinkClass = "underline underline-offset-2 hover:text-[var(--text-secondary)]";
  const links = {
    terms: (
      <a href={SIGN_IN.legal.terms} className={legalLinkClass}>
        {registryText(SIGN_IN.copy.termsLabel, language)}
      </a>
    ),
    privacy: (
      <a href={SIGN_IN.legal.privacy} className={legalLinkClass}>
        {registryText(SIGN_IN.copy.privacyLabel, language)}
      </a>
    ),
  };

  // Sign-in is a brand surface (before any user accent is loaded): use Persimmon
  // and the Topography texture from the shared design token registry.
  const brandFruit =
    DESIGN_TOKENS.fruitAccents.find((f) => f.id === "persimmon") ??
    DESIGN_TOKENS.fruitAccents[0];
  const brandAccent = isDark ? brandFruit.dark : brandFruit.light;
  const brandCheck = isDark ? brandFruit.checkDark : brandFruit.checkLight;
  const brandSelected = hexWithAlpha(
    brandAccent,
    isDark
      ? DESIGN_TOKENS.selection.emphasizedAlphaDark
      : DESIGN_TOKENS.selection.emphasizedAlphaLight,
  );
  const brandStyle = {
    ...planColors(brandFruit, isDark),
    ["--accent" as string]: brandAccent,
    ["--accent-check" as string]: brandCheck,
    ["--bg-selected" as string]: brandSelected,
    accentColor: brandAccent,
  } as CSSProperties;
  const stage = SIGN_IN.stage;

  // The split stage (#815): the brand side (wash, mark, headline, a preview
  // to play with) and the sign-in card. Wide windows put them side by side;
  // narrow ones stack the headline, the card, then the preview, so the
  // sign-in methods stay near the top on a phone.
  return (
    <main className="relative min-h-screen overflow-hidden bg-[var(--bg-canvas)]" style={brandStyle}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[26rem] lg:inset-y-0 lg:right-auto lg:h-auto lg:w-1/2"
      >
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `linear-gradient(to bottom, ${hexWithAlpha(brandAccent, isDark ? 0.16 : 0.1)}, transparent)`,
          }}
        />
        <HeaderWash
          style="topography"
          isDark={isDark}
          accentHex={brandAccent}
          intensity={70}
          motion="slowDrift"
          dayISO={dayISO}
          fullBleed
        />
      </div>

      <div className="relative z-10 mx-auto grid min-h-screen w-full max-w-6xl grid-cols-1 content-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-2 lg:gap-x-16 lg:gap-y-8 lg:px-12">
        <header className="text-center lg:col-start-1 lg:row-start-1 lg:self-end lg:text-left">
          {/* One column on a phone: the header centers like the card and the
              apps link below it. Two columns on a wide screen: it sits left. */}
          <div className="flex items-center justify-center gap-3 lg:justify-start">
            <img
              src="/icon.svg"
              alt=""
              width={44}
              height={44}
              draggable={false}
              className="h-11 w-11 shrink-0 select-none"
            />
            <span className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">Septena</span>
          </div>
          <p className="mx-auto mt-6 max-w-md text-3xl lg:mx-0 font-semibold leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl">
            {registryText(stage.headline, language)}
          </p>
        </header>

        <section className="flex justify-center lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:items-center lg:justify-end">
          <div className="w-full max-w-[420px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/95 p-7 shadow-lg backdrop-blur-sm">
            {accountSwitchError && (
              <p role="alert" className="mb-4 text-sm text-[var(--overdue-red)]">
                {accountSwitchError}
              </p>
            )}
            {mode === "choose" ? (
              <WelcomeChoice language={language} onChoose={setMode} onStartLocal={onStartLocal} />
            ) : (
              <>
                {!oidcBusy && !collision && !deviceActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setOidcError(null);
                      if (onClose) onClose();
                      else setMode("choose");
                    }}
                    className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    {registryText(FIRST_RUN.chrome.find((c) => c.id === "back")?.label ?? "", language)}
                  </button>
                )}
                <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                  {oidcBusy
                    ? registryText(SIGN_IN.copy.signingIn, language)
                    : registryText(welcomeStep(mode)?.title ?? SIGN_IN.copy.heading, language)}
                </h1>
                {!oidcBusy && welcomeStep(mode)?.body && (
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    {registryText(welcomeStep(mode)?.body ?? "", language)}
                  </p>
                )}

            <div className="mt-5">
              {(methods === null || oidcBusy) && (
                <div className="flex h-40 items-center justify-center rounded-xl bg-[var(--bg-sidebar)] text-[var(--text-secondary)]">
                  <RefreshCw className="h-5 w-5 animate-spin" />
                </div>
              )}

              {!oidcBusy && collision && (
                <CollisionLinkForm
                  api={api}
                  language={language}
                  collision={collision}
                  onSignedIn={onSignedIn}
                  onCancel={() => setCollision(null)}
                />
              )}

              {!oidcBusy && !collision && methods !== null && !deviceActive && hasPrimary && (
                <>
                  {oidcError && (
                    <p role="alert" className="mb-3 text-sm text-[var(--overdue-red)]">
                      {oidcError}
                    </p>
                  )}
                  {oidcMethods.length > 0 && (
                    <div className="mb-4 space-y-2">
                      {oidcMethods.map((id) => {
                        const icon = SIGN_IN.methods.find((m) => m.id === id)?.icon ?? `auth.${id}`;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => startOidc(id)}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-sidebar)]"
                          >
                            <RegistryIcon token={icon} className="h-4 w-4" />
                            {methodTitle(id, language)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {hasEmail && (
                    <EmailSignIn api={api} language={language} onSignedIn={onSignedIn} onUnavailable={dropEmail} />
                  )}
                  {hasDevice && (
                    <button
                      type="button"
                      onClick={() => setShowDevice(true)}
                      className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-sidebar)]"
                    >
                      <RegistryIcon token="auth.device" className="h-4 w-4" />
                      {methodTitle("device", language)}
                    </button>
                  )}
                </>
              )}

              {!oidcBusy && !collision && deviceActive && (
                <>
                  {hasPrimary && (
                    <button
                      type="button"
                      onClick={() => setShowDevice(false)}
                      className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--accent)] hover:opacity-90"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      {registryText(SIGN_IN.copy.heading, language)}
                    </button>
                  )}
                  <DeviceApproval api={api} language={language} onSignedIn={onSignedIn} />
                </>
              )}
            </div>

                {!collision && !deviceActive &&
                  (welcomeStep(mode)?.links ?? []).map((link) => {
                    const next = modeFor(link.action);
                    if (!next) return null;
                    return (
                      <p key={link.title} className="mt-5 text-center text-sm">
                        <button
                          type="button"
                          onClick={() => {
                            setOidcError(null);
                            setMode(next);
                          }}
                          className="font-medium text-[var(--accent)] hover:opacity-90"
                        >
                          {registryText(link.title, language)}
                        </button>
                      </p>
                    );
                  })}
                <p className="mt-5 text-center text-xs leading-relaxed text-[var(--text-secondary)]">
                  {withLinks(registryText(SIGN_IN.copy.terms, language), links)}
                </p>
              </>
            )}
          </div>
        </section>

        {/* The apps link sits outside the sign-in card, so it does not read as
            a sign-in method. On a phone it is the last line of the page. */}
        <p className="text-center text-sm lg:col-start-1 lg:row-start-2 lg:self-start lg:text-left">
          <a
            href={stage.getAppsURL}
            className="font-medium text-[var(--text-secondary)] underline-offset-4 hover:text-[var(--accent)] hover:underline"
          >
            {registryText(stage.getApps, language)}
          </a>
        </p>
      </div>
    </main>
  );
}

// ── The welcome: Create account or Sign in ────────────────────────────────

function WelcomeChoice({
  language,
  onChoose,
  onStartLocal,
}: {
  language: string;
  onChoose: (mode: WelcomeMode) => void;
  onStartLocal?: () => void;
}) {
  const step = welcomeStep("intro");
  if (!step) return null;
  const button = (b: WelcomeButton | undefined, primary: boolean) => {
    const next = b ? modeFor(b.action) : null;
    if (!b || !next) return null;
    return (
      <button
        type="button"
        onClick={() => onChoose(next)}
        className={
          primary
            ? "inline-flex w-full items-center justify-center rounded-xl bg-[var(--accent)] px-4 py-3 text-[15px] font-semibold text-[var(--accent-check)] shadow-sm hover:opacity-95"
            : "inline-flex w-full items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 text-[15px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-sidebar)]"
        }
      >
        {registryText(b.title, language)}
      </button>
    );
  };
  return (
    <div>
      <h1 className="text-center text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        {registryText(step.title, language)}
      </h1>
      {/* The intro step's body is the tagline, which the stage headline above
          the card already shows on web. The apps show it here. */}
      <div className="mt-7 space-y-2.5">
        {button(step.primary, true)}
        {button(step.secondary, false)}
      </div>
      {/* The quiet third way in (ADR 0077): local mode, never the main button. */}
      {onStartLocal &&
        (step.links ?? [])
          .filter((link) => link.action === "startLocal" && (!link.platforms || link.platforms.includes("web")))
          .map((link) => (
            <p key={link.title} className="mt-5 text-center text-sm">
              <button
                type="button"
                onClick={onStartLocal}
                className="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {registryText(link.title, language)}
              </button>
            </p>
          ))}
    </div>
  );
}

// ── Existing-account collision link (ADR 0047 decision 5) ─────────────────

function CollisionLinkForm({
  api,
  language,
  collision,
  onSignedIn,
  onCancel,
}: {
  api: SeptenaApiClient;
  language: string;
  collision: PendingCollisionLink;
  onSignedIn: (session: SessionResponse) => void;
  onCancel: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => registryText(key, language, vars);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = providerName(collision.provider);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!collision.linkToken || code.length !== DEFAULT_CODE_LENGTH || busy) return;
    setBusy(true);
    setError(null);
    try {
      const session = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
        api.completeCollisionLink(collision.linkToken!, code, signal),
      );
      onSignedIn(session);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const left = attemptsLeft(err.rawBody);
        setError(left > 0 ? t(SIGN_IN.errors.wrongCode.other, { count: left }) : t(SIGN_IN.errors.tooManyTries));
        setCode("");
      } else if (err instanceof ApiError && err.status === 410) {
        setError(t(SIGN_IN.errors.codeExpired));
      } else if (err instanceof ApiError && err.status === 429) {
        setError(t(SIGN_IN.errors.tooManyTries));
      } else {
        setError(t(SIGN_IN.errors.network));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
      <h2 className="text-base font-semibold text-[var(--text-primary)]">{t(SIGN_IN.existingAccount.title)}</h2>
      <p className="text-sm text-[var(--text-secondary)]">
        {t(SIGN_IN.existingAccount.detail, { email: collision.email, provider: name })}
      </p>
      {collision.linkToken ? (
        <>
          <label htmlFor="collision-code" className="block text-sm font-medium text-[var(--text-secondary)]">
            {t(SIGN_IN.email.codeLabel)}
          </label>
          <input
            id="collision-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={DEFAULT_CODE_LENGTH}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, DEFAULT_CODE_LENGTH))}
            className="font-mono-tabular w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-center text-lg tracking-[0.3em] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
          />
          {error && <p role="alert" className="text-sm text-[var(--overdue-red)]">{error}</p>}
          <button
            type="submit"
            disabled={busy || code.length !== DEFAULT_CODE_LENGTH}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            {busy && <RefreshCw className="h-4 w-4 animate-spin" />}
            {t(SIGN_IN.email.signIn)}
          </button>
        </>
      ) : (
        <p className="text-sm text-[var(--text-secondary)]">
          {t(SIGN_IN.existingAccount.manualDetail, { email: collision.email, provider: name })}
        </p>
      )}
      <button
        type="button"
        onClick={onCancel}
        className="w-full text-center text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        {t(SIGN_IN.manage.cancel)}
      </button>
    </form>
  );
}

// ── Email code (POST /v1/auth/email/start, /verify) ────────────────────────

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_CODE_LENGTH = 6;

function EmailSignIn({
  api,
  language,
  onSignedIn,
  onUnavailable,
}: {
  api: SeptenaApiClient;
  language: string;
  onSignedIn: (session: SessionResponse) => void;
  onUnavailable: () => void;
}) {
  const t = (key: string, vars?: Record<string, string | number>) => registryText(key, language, vars);
  const [step, setStep] = useState<"address" | "code">("address");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeLength, setCodeLength] = useState(DEFAULT_CODE_LENGTH);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The code is used up (expired, too many tries): only a new code helps.
  const [codeDead, setCodeDead] = useState(false);
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const codeInput = useRef<HTMLInputElement | null>(null);

  const clearExpiry = () => {
    if (expiryTimer.current) clearTimeout(expiryTimer.current);
    expiryTimer.current = null;
  };
  useEffect(() => clearExpiry, []);

  const sendCode = async (address: string) => {
    const trimmed = address.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setError(t(SIGN_IN.errors.invalidEmail));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await withTimeout(REQUEST_TIMEOUT_MS, (signal) => api.startEmailSignIn(trimmed, signal));
      setEmail(trimmed);
      setCode("");
      setCodeDead(false);
      setCodeLength(res.codeLength ?? DEFAULT_CODE_LENGTH);
      setStep("code");
      // The code's own expiry is a wait too: end it with the expired line.
      clearExpiry();
      expiryTimer.current = setTimeout(() => {
        setCodeDead(true);
        setError(t(SIGN_IN.errors.codeExpired));
      }, Math.max(1, res.expiresInSeconds) * 1000);
      setTimeout(() => codeInput.current?.focus(), 0);
    } catch (err) {
      if (err instanceof ApiError && err.code === "email_signin_off") onUnavailable();
      else if (err instanceof ApiError && err.status === 400) setError(t(SIGN_IN.errors.invalidEmail));
      else if (err instanceof ApiError && err.status === 429) setError(t(SIGN_IN.errors.rateLimited));
      else setError(t(SIGN_IN.errors.network));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (code.length !== codeLength || codeDead) return;
    setBusy(true);
    setError(null);
    try {
      const session = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
        api.verifyEmailSignIn(email, code, signal),
      );
      clearExpiry();
      onSignedIn(session);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const left = attemptsLeft(err.rawBody);
        if (left > 0) {
          setError(t(SIGN_IN.errors.wrongCode.other, { count: left }));
          setCode("");
          codeInput.current?.focus();
        } else {
          clearExpiry();
          setCodeDead(true);
          setError(t(SIGN_IN.errors.tooManyTries));
        }
      } else if (err instanceof ApiError && err.status === 410) {
        clearExpiry();
        setCodeDead(true);
        setError(t(SIGN_IN.errors.codeExpired));
      } else if (err instanceof ApiError && err.status === 429) {
        clearExpiry();
        setCodeDead(true);
        setError(t(SIGN_IN.errors.tooManyTries));
      } else {
        setError(t(SIGN_IN.errors.network));
      }
    } finally {
      setBusy(false);
    }
  };

  const differentEmail = () => {
    clearExpiry();
    setStep("address");
    setCode("");
    setCodeDead(false);
    setError(null);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (step === "address") void sendCode(email);
    else void verify();
  };

  const inputClass =
    "w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20";
  const primaryClass =
    "inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50";
  const linkClass = "text-sm font-medium text-[var(--accent)] hover:opacity-90 disabled:opacity-50";

  return (
    <form onSubmit={onSubmit} noValidate>
      {step === "address" ? (
        <>
          <label htmlFor="signin-email" className="mb-1.5 block text-sm font-medium text-[var(--text-secondary)]">
            {t(SIGN_IN.email.emailLabel)}
          </label>
          <input
            id="signin-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t(SIGN_IN.email.emailPlaceholder)}
            className={inputClass}
          />
        </>
      ) : (
        <>
          <p className="mb-3 text-sm text-[var(--text-secondary)]">{t(SIGN_IN.email.codeSent, { email })}</p>
          <label htmlFor="signin-code" className="mb-1.5 block text-sm font-medium text-[var(--text-secondary)]">
            {t(SIGN_IN.email.codeLabel)}
          </label>
          <input
            id="signin-code"
            ref={codeInput}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={codeLength}
            value={code}
            disabled={codeDead}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, codeLength))}
            className={`${inputClass} font-mono-tabular text-center text-lg tracking-[0.3em]`}
          />
        </>
      )}

      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--overdue-red)]">
          {error}
        </p>
      )}

      {step === "address" ? (
        <button type="submit" disabled={busy} className={`${primaryClass} mt-4`}>
          {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <RegistryIcon token="auth.email" className="h-4 w-4" />}
          {t(SIGN_IN.email.sendCode)}
        </button>
      ) : (
        <>
          <button
            type="submit"
            disabled={busy || codeDead || code.length !== codeLength}
            className={`${primaryClass} mt-4`}
          >
            {busy && <RefreshCw className="h-4 w-4 animate-spin" />}
            {t(SIGN_IN.email.signIn)}
          </button>
          {/* One line each, so neither wraps beside the other at large text sizes (#1254). */}
          <div className="mt-3 flex flex-col items-start gap-2">
            <button type="button" disabled={busy} onClick={() => void sendCode(email)} className={linkClass}>
              {t(SIGN_IN.email.resend)}
            </button>
            <button type="button" disabled={busy} onClick={differentEmail} className={linkClass}>
              {t(SIGN_IN.email.differentEmail)}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

function attemptsLeft(rawBody: string): number {
  try {
    const n = Number((JSON.parse(rawBody) as { attemptsLeft?: unknown }).attemptsLeft);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

// ── Device approval (POST /v1/auth/device/start, /poll) ────────────────────

/** One line of surfaces.json `deviceSignIn.copy`, the same words the other apps show. */
function deviceSignInCopy(id: string, lang: string): string {
  const label = SURFACES_CATALOG.deviceSignIn.copy.find((c) => c.id === id)?.label ?? id;
  return registryText(label, lang);
}

function DeviceApproval({
  api,
  language,
  onSignedIn,
}: {
  api: SeptenaApiClient;
  language: string;
  onSignedIn: (session: SessionResponse) => void;
}) {
  const [pairing, setPairing] = useState<DeviceStartResponse | null>(null);
  const [status, setStatus] = useState<"starting" | "waiting" | "denied" | "expired" | "error">("starting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const activeSecretRef = useRef<string | null>(null);

  const startPairing = useCallback(async () => {
    setStatus("starting");
    setErrorMessage(null);
    setPairing(null);
    activeSecretRef.current = null;
    try {
      const res = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
        api.startDeviceSignIn(detectWebClientName(), signal),
      );
      activeSecretRef.current = res.pollSecret;
      setPairing(res);
      setSecondsLeft(Math.round(res.expiresIn));
      setStatus("waiting");
    } catch (err) {
      setStatus("error");
      setErrorMessage(err instanceof Error ? err.message : null);
    }
  }, [api]);

  useEffect(() => {
    void startPairing();
  }, [startPairing]);

  // Countdown timer
  useEffect(() => {
    if (status !== "waiting") return;
    const t = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setStatus("expired");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [status]);

  // Poll POST /v1/auth/device/poll with sessionMode: "cookie". Leaving this
  // view (back to email) unmounts it, which stops the poll.
  useEffect(() => {
    if (status !== "waiting" || !pairing) return;
    let cancelled = false;
    const intervalMs = Math.max(2000, pairing.interval * 1000);

    const poll = async () => {
      if (cancelled || activeSecretRef.current !== pairing.pollSecret) return;
      try {
        const res = await api.pollDeviceSignIn(pairing.code, pairing.pollSecret);
        if (cancelled || activeSecretRef.current !== pairing.pollSecret) return;
        if (res.status === "approved") {
          onSignedIn(res.session);
          return;
        }
        if (res.status === "denied") {
          setStatus("denied");
          return;
        }
        if (res.status === "expired") {
          setStatus("expired");
          return;
        }
      } catch (err) {
        if (cancelled) return;
        setStatus("error");
        setErrorMessage(err instanceof Error ? err.message : null);
      }
    };

    const id = setInterval(() => void poll(), intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [api, onSignedIn, pairing, status]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <>
      <p className="mb-5 text-sm leading-relaxed text-[var(--text-secondary)]">
        {deviceSignInCopy("approve", language)}
      </p>

      {status === "starting" && (
        <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-xl bg-[var(--bg-sidebar)] text-sm text-[var(--text-secondary)]">
          <RefreshCw className="h-5 w-5 animate-spin" />
          <span>{deviceSignInCopy("generating", language)}</span>
        </div>
      )}

      {status === "waiting" && pairing && (
        <div>
          <div className="mx-auto mb-4 aspect-square w-48 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-white p-1">
            <QrCode size={pairing.qr.size} modules={pairing.qr.modules} />
          </div>

          <div className="font-mono-tabular mb-3 rounded-xl bg-[var(--bg-sidebar)] py-3 text-center text-2xl font-semibold tracking-[0.14em] text-[var(--text-primary)] select-all">
            {formatCode(pairing.code)}
          </div>

          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5" />
              {deviceSignInCopy("awaiting", language)}
            </span>
            <span className="font-mono-tabular">
              {deviceSignInCopy("countdown", language).replace("{time}", `${mins}:${secs}`)}
            </span>
          </div>
        </div>
      )}

      {(status === "denied" || status === "expired" || status === "error") && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-5 text-center">
          <p className="mb-3 text-sm text-[var(--text-secondary)]">
            {status === "denied" && deviceSignInCopy("declined", language)}
            {status === "expired" && deviceSignInCopy("expired", language)}
            {status === "error" && (errorMessage ?? deviceSignInCopy("unreachable", language))}
          </p>
          <button
            type="button"
            onClick={() => void startPairing()}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            <RefreshCw className="h-4 w-4" />
            {deviceSignInCopy("retry", language)}
          </button>
        </div>
      )}
    </>
  );
}
