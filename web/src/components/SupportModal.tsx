"use client";

// Contact Support (ADR 0054, docs/SUPPORT_SPEC.md §4): the conversation, then
// the form. The same fields, order and words as the Apple and Android
// screens; copy comes from the registry (`surfaces.json` `support`).
//
// Screenshot (§11.1): a browser cannot take a picture of its own page without
// a library or a screen-share permission prompt, so on the web the sender
// chooses an image or pastes one into the form. Beta mode (§11.2) is the same
// form with the beta title and placeholder, and diagnostics always on.

import { useCallback, useEffect, useRef, useState, type ClipboardEvent } from "react";
import { ExternalLink, X } from "lucide-react";
import { HELP_URL, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { ApiError, lastFailedRequestId, type SeptenaApiClient, type SupportMessage, type SupportScreenshot } from "@/lib/api/client";
import { supportDiagnostics, type SupportContext } from "@/lib/supportDiagnostics";
import { useEscapeToClose } from "@/lib/useEscapeToClose";

const SUPPORT = SURFACES_CATALOG.support;
/** Matches the backend's limit (`MESSAGE_MAX_CHARS`). */
export const SUPPORT_MESSAGE_MAX_CHARS = 4000;
const KEY_STORAGE = "septena.support.key";
/** Matches the backend's limit (`SCREENSHOT_MAX_BYTES`, spec §11.1). */
export const SUPPORT_SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;
const SCREENSHOT_TYPES: readonly string[] = ["image/png", "image/jpeg"];

interface PickedScreenshot extends SupportScreenshot {
  /** An object URL for the thumbnail; revoked when the image goes. */
  url: string;
}

/** Reads a file as base64 without the data: prefix. */
function readBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** One `support.copy` line in the reader's language. */
export function supportCopy(id: string, lang: string): string {
  const label = SUPPORT.copy.find((c) => c.id === id)?.label ?? id;
  return registryText(label, lang);
}
const copy = supportCopy;

/** 32 random bytes, base64url, made once per browser. The backend keeps only its hash. */
export function supportKey(): string {
  try {
    const stored = window.localStorage.getItem(KEY_STORAGE);
    if (stored && /^[A-Za-z0-9_-]{43}$/.test(stored)) return stored;
  } catch {
    // Storage blocked: a fresh key for this page still sends.
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  try {
    window.localStorage.setItem(KEY_STORAGE, key);
  } catch {
    // Not kept: the next page load makes another key.
  }
  return key;
}

type SendState = { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; reason: string };

interface SupportModalProps {
  open: boolean;
  language: string;
  api: SeptenaApiClient;
  onClose: () => void;
  /** The unread count after a read, for the dot on the Settings row. */
  onUnreadChange: (unread: number) => void;
  /** "beta": a tester's beta feedback (spec §11.2): beta title and placeholder, diagnostics always sent. */
  mode?: "support" | "beta";
  /** App state for the diagnostics: open task, appearance, pending writes. */
  context?: SupportContext;
}

export function SupportModal({ open, language, api, onClose, onUnreadChange, mode = "support", context }: SupportModalProps) {
  const beta = mode === "beta";
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [text, setText] = useState("");
  const [email, setEmail] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(false);
  const [state, setState] = useState<SendState>({ kind: "idle" });
  const [screenshot, setScreenshot] = useState<PickedScreenshot | null>(null);
  const [screenshotError, setScreenshotError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const signedIn = api.isAuthenticated;
  const needsEmail = !signedIn;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const key = supportKey();
        const conversation = await api.supportConversation(key);
        if (cancelled) return;
        setMessages(conversation.messages);
        if (conversation.unread > 0) {
          await api.markSupportRead(key);
          onUnreadChange(0);
        }
      } catch {
        // The form still works; the next open reads again.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, onUnreadChange, open]);

  useEscapeToClose(open, onClose);

  // The thumbnail's object URL lives as long as the image.
  useEffect(() => {
    if (!screenshot) return;
    return () => URL.revokeObjectURL(screenshot.url);
  }, [screenshot]);

  const takeImage = useCallback(
    async (file: File) => {
      if (!SCREENSHOT_TYPES.includes(file.type)) return;
      if (file.size > SUPPORT_SCREENSHOT_MAX_BYTES) {
        setScreenshotError(copy("screenshotTooLarge", language));
        return;
      }
      try {
        const data = await readBase64(file);
        setScreenshot({ type: file.type as SupportScreenshot["type"], data, url: URL.createObjectURL(file) });
        setScreenshotError(null);
      } catch {
        // An unreadable file adds nothing; the sender can choose again.
      }
    },
    [language],
  );

  // A pasted PNG or JPEG becomes the screenshot; pasted text stays text.
  const onPaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>) => {
      const file = Array.from(e.clipboardData.files).find((f) => SCREENSHOT_TYPES.includes(f.type));
      if (!file) return;
      e.preventDefault();
      void takeImage(file);
    },
    [takeImage],
  );

  const canSend =
    state.kind !== "sending" && text.trim().length > 0 && (!needsEmail || email.trim().length > 0);

  const send = useCallback(async () => {
    if (!canSend) return;
    setState({ kind: "sending" });
    try {
      const stored = await api.sendSupportMessage(
        {
          message_id: crypto.randomUUID(),
          text: text.trim().slice(0, SUPPORT_MESSAGE_MAX_CHARS),
          ...(needsEmail ? { email: email.trim() } : {}),
          ...(lastFailedRequestId() ? { request_id: lastFailedRequestId() } : {}),
          ...(beta || includeDiagnostics ? { diagnostics: supportDiagnostics(signedIn, context) } : {}),
          ...(screenshot ? { screenshot: { type: screenshot.type, data: screenshot.data } } : {}),
        },
        supportKey(),
      );
      setMessages((list) => (list.some((m) => m.id === stored.id) ? list : [...list, stored]));
      setText("");
      setScreenshot(null);
      setScreenshotError(null);
      setState({ kind: "sent" });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      const status = error instanceof ApiError ? error.status : 0;
      const reason =
        code === "email_required"
          ? copy("emailRequired", language)
          : status === 429
            ? copy("tooManyMessages", language)
            : copy("sendFailed", language);
      setState({ kind: "failed", reason });
    }
  }, [api, beta, canSend, context, email, includeDiagnostics, language, needsEmail, screenshot, signedIn, text]);

  if (!open) return null;

  const title = beta ? copy("betaTitle", language) : registryText(SUPPORT.title, language);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onPaste={onPaste}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            aria-label={copy("closeTitle", language)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] p-4">
            {messages.length === 0 ? (
              <p className="text-[var(--text-secondary)]">{copy("noMessages", language)}</p>
            ) : (
              messages.map((m) => (
                <div key={m.id} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span
                      className={
                        m.direction === "out" ? "font-medium text-[var(--text-primary)]" : "font-medium text-[var(--text-secondary)]"
                      }
                    >
                      {m.direction === "out"
                        ? m.authorName
                          ? `${copy("fromSeptena", language)} · ${m.authorName}`
                          : copy("fromSeptena", language)
                        : copy("fromYou", language)}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                      {new Date(m.createdAt).toLocaleString(language, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-[var(--text-primary)] select-text">{m.text}</p>
                </div>
              ))
            )}
          </section>

          <section className="space-y-1">
            <a
              href={HELP_URL}
              target="_blank"
              rel="noreferrer"
              className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-[var(--accent)] hover:underline"
            >
              <span>{copy("helpLink", language)}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <p className="px-1 text-xs text-[var(--text-secondary)]">{copy("helpHint", language)}</p>
          </section>

          <section className="space-y-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--text-secondary)]">{copy("messageLabel", language)}</span>
              <textarea
                value={text}
                maxLength={SUPPORT_MESSAGE_MAX_CHARS}
                rows={5}
                placeholder={copy(beta ? "betaPlaceholder" : "messagePlaceholder", language)}
                onChange={(e) => {
                  setText(e.target.value);
                  if (state.kind !== "sending") setState({ kind: "idle" });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void send();
                  }
                }}
                className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-base)] px-3 py-2 text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            {needsEmail && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--text-secondary)]">{copy("emailFieldLabel", language)}</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-base)] px-3 py-2 text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                <span className="block text-xs text-[var(--text-secondary)]">{copy("emailDetail", language)}</span>
              </label>
            )}
          </section>

          <section className="space-y-2">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">{copy("screenshotAdd", language)}</span>
            {screenshot ? (
              <div className="flex items-start gap-3">
                <img
                  src={screenshot.url}
                  alt={copy("screenshotAdd", language)}
                  className="h-20 max-w-[8rem] rounded-lg border border-[var(--border-subtle)] object-cover"
                />
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setScreenshot(null)}
                    className="text-xs text-[var(--accent)] hover:underline"
                  >
                    {copy("screenshotRemove", language)}
                  </button>
                  <p className="text-xs text-[var(--text-secondary)]">{copy("screenshotDetail", language)}</p>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {copy("screenshotChoose", language)}
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void takeImage(file);
              }}
            />
            {screenshotError && <p className="text-xs text-[var(--overdue-red)]">{screenshotError}</p>}
          </section>

          <section className="space-y-1">
            {beta ? (
              <p className="text-xs text-[var(--text-secondary)]">{copy("betaDiagnosticsDetail", language)}</p>
            ) : (
              <>
                <label className="flex items-center gap-2 text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={includeDiagnostics}
                    onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                  />
                  <span>{copy("diagnosticsLabel", language)}</span>
                </label>
                <p className="text-xs text-[var(--text-secondary)]">{copy("diagnosticsDetail", language)}</p>
              </>
            )}
          </section>

          <section className="space-y-2">
            <button
              type="button"
              disabled={!canSend}
              onClick={() => void send()}
              className="rounded-lg bg-[var(--accent)] px-4 py-2 font-medium text-white disabled:opacity-50"
            >
              {state.kind === "sending" ? copy("sending", language) : copy("send", language)}
            </button>
            {state.kind === "sent" && <p className="text-xs text-[var(--text-secondary)]">{copy("sent", language)}</p>}
            {state.kind === "failed" && (
              <div className="space-y-1">
                <p className="text-xs text-[var(--overdue-red)]">{state.reason}</p>
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => void send()}
                  className="text-xs text-[var(--accent)] hover:underline disabled:opacity-50"
                >
                  {copy("sendAgain", language)}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
