"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { SeptenaApiClient, ShareJoinResult, SharePreview } from "@/lib/api/client";
import { SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { localMoment, type BootPhase } from "@/lib/localMode";
import { SHARE_NAME_MAX, parseShareError, parseShareInviteToken } from "@/lib/sharing";
import type { WebSyncEngine } from "@/lib/sync/engine";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { sharingCopy } from "@/lib/waiting";
import { LocalModeCard } from "./LocalModeCard";

interface JoinShareModalProps {
  open: boolean;
  initialToken: string | null;
  api: SeptenaApiClient;
  engine: WebSyncEngine;
  bootPhase: BootPhase;
  welcomeName: string;
  language: string;
  onClose: () => void;
  onJoined: (result: ShareJoinResult) => void;
  onOpenAccount: (card: "createAccount" | "account") => void;
}

export function JoinShareModal({
  open,
  initialToken,
  api,
  engine,
  bootPhase,
  welcomeName,
  language,
  onClose,
  onJoined,
  onOpenAccount,
}: JoinShareModalProps) {
  const [linkInput, setLinkInput] = useState("");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<SharePreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeToClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    setLinkInput(initialToken ?? "");
    setName(welcomeName);
    setPreview(null);
    setLoadingPreview(false);
    setJoining(false);
    setError(null);
  }, [initialToken, open, welcomeName]);

  const parsedToken = parseShareInviteToken(linkInput);

  useEffect(() => {
    if (!open || bootPhase !== "signed_in" || !parsedToken) {
      setPreview(null);
      setLoadingPreview(false);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);
    api
      .previewShareInvite(parsedToken)
      .then((found) => {
        if (cancelled) return;
        setPreview(found);
        setLoadingPreview(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setPreview(null);
        setLoadingPreview(false);
        setError(parseShareError(err, language).message);
      });
    return () => {
      cancelled = true;
    };
  }, [api, bootPhase, language, open, parsedToken]);

  if (!open) return null;

  const title = sharingCopy("joinTitle", language);
  const cancelLabel = registryText(SURFACES_CATALOG.prompts.cancelTitle, language);
  const joinLabel = sharingCopy("join", language);
  const trimmedName = name.trim();
  const canJoin = bootPhase === "signed_in" && Boolean(parsedToken && preview && trimmedName) && !joining;
  const localShareMoment = localMoment("local_share");

  const handleJoin = async () => {
    if (!canJoin || !parsedToken) return;
    setJoining(true);
    setError(null);
    try {
      const joined = await api.joinShareInvite(parsedToken, trimmedName);
      await engine.syncNow();
      onJoined(joined);
      onClose();
    } catch (err) {
      setError(parseShareError(err, language).message);
      setJoining(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <form
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void handleJoin();
        }}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="truncate text-base font-semibold text-[var(--text-primary)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={cancelLabel}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 px-5 py-4 text-sm">
          {bootPhase === "local" ? (
            <LocalModeCard
              moment={localShareMoment}
              lang={language}
              onOpenAccount={(card) => {
                onOpenAccount(card);
              }}
            />
          ) : bootPhase === "signed_out" ? (
            <p className="text-xs text-[var(--text-secondary)]">{sharingCopy("signInFirst", language)}</p>
          ) : (
            <>
              {(!initialToken || !preview) && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    {sharingCopy("joinLink", language)}
                  </label>
                  <input
                    type="text"
                    autoFocus={!initialToken}
                    value={linkInput}
                    disabled={joining}
                    onChange={(e) => {
                      setLinkInput(e.target.value);
                      setError(null);
                    }}
                    placeholder={sharingCopy("joinLink", language)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-60"
                  />
                </div>
              )}

              {loadingPreview && (
                <p className="text-xs text-[var(--text-secondary)]">{registryText("Loading…", language)}</p>
              )}

              {preview && (
                <>
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
                    <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{preview.title}</p>
                    {preview.from && (
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {`${sharingCopy("sharedBy", language)} ${preview.from}`}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      {sharingCopy("name", language)}
                    </label>
                    <input
                      type="text"
                      autoFocus={Boolean(initialToken)}
                      value={name}
                      maxLength={SHARE_NAME_MAX}
                      disabled={joining}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={sharingCopy("name", language)}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-60"
                    />
                  </div>
                </>
              )}

              {!parsedToken && linkInput.trim().length > 0 && (
                <p className="text-xs text-[var(--overdue-red)]">{sharingCopy("invalid", language)}</p>
              )}

              <p className="text-xs text-[var(--text-secondary)]">{sharingCopy("joinDetail", language)}</p>
            </>
          )}

          {error && <p className="text-xs text-[var(--overdue-red)]">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            disabled={!canJoin}
            className="rounded-lg bg-[var(--accent)] px-4 py-1.5 font-semibold disabled:opacity-50"
            style={{ color: "var(--accent-check)" }}
          >
            {joinLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
