"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Link2, X } from "lucide-react";
import type { SeptenaApiClient } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { PLAN_UI, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { localMoment, type BootPhase } from "@/lib/localMode";
import { upsellMoment } from "@/lib/plans";
import { SHARE_NAME_MAX, formatShareInviteExpiry, parseShareError } from "@/lib/sharing";
import type { WebSyncEngine } from "@/lib/sync/engine";
import type { ProjectRow, ProjectShare, ShareInvite } from "@/lib/types";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { projectShareOf, sharingCopy } from "@/lib/waiting";
import { MemberAvatar } from "./Avatar";
import { LocalModeCard } from "./LocalModeCard";
import { PlanMark } from "./PlanLanguage";
import { RegistryIcon } from "./RegistryIcon";

interface ShareProjectModalProps {
  open: boolean;
  project: ProjectRow | null;
  api: SeptenaApiClient;
  engine: WebSyncEngine;
  bootPhase: BootPhase;
  welcomeName: string;
  language: string;
  isDark: boolean;
  onClose: () => void;
  onOpenPlanSheet: (upsellId: string) => void;
  onOpenAccount: (card: "createAccount" | "account") => void;
  onLeftProject?: (projectId: string) => void;
}

export function ShareProjectModal({
  open,
  project,
  api,
  engine,
  bootPhase,
  welcomeName,
  language,
  isDark,
  onClose,
  onOpenPlanSheet,
  onOpenAccount,
  onLeftProject,
}: ShareProjectModalProps) {
  const [name, setName] = useState("");
  const [startedShare, setStartedShare] = useState<ProjectShare | null>(null);
  const [liveShare, setLiveShare] = useState<ProjectShare | null>(null);
  const [invites, setInvites] = useState<ShareInvite[]>([]);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limitUpsellId, setLimitUpsellId] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState<"stop" | "leave" | null>(null);

  const rowShare = projectShareOf(project);
  const share = liveShare ?? rowShare ?? startedShare;
  const isOwner = share?.role === "owner";

  useEffect(() => {
    if (!open) return;
    setName(welcomeName);
    setStartedShare(null);
    setLiveShare(null);
    setInvites([]);
    setLatestInviteUrl(null);
    setCopied(false);
    setWorking(false);
    setError(null);
    setLimitUpsellId(null);
    setConfirmEnd(null);
  }, [open, project?.id, welcomeName]);

  const handleEscape = useCallback(() => {
    if (confirmEnd) {
      setConfirmEnd(null);
      return;
    }
    onClose();
  }, [confirmEnd, onClose]);

  useEscapeToClose(open, handleEscape);

  const shareId = share?.id ?? null;
  // The synced project row changes when someone joins or leaves. Its member list is the signal to read the
  // details again, so the members and the unused invites update while the sheet is open (#1586).
  const rowMembersKey = rowShare ? rowShare.members.map((m) => m.id).join(",") : "";
  const loadDetails = useCallback(
    async (id: string) => {
      try {
        const details = await api.getShareDetails(id);
        setLiveShare(details.share);
        setInvites(details.invites);
      } catch (err) {
        const parsed = parseShareError(err, language);
        setError(parsed.message);
      }
    },
    [api, language],
  );

  useEffect(() => {
    if (!open || bootPhase !== "signed_in" || !shareId) return;
    let cancelled = false;
    api
      .getShareDetails(shareId)
      .then((details) => {
        if (cancelled) return;
        setLiveShare(details.share);
        setInvites(details.invites);
      })
      .catch((err) => {
        if (cancelled) return;
        const parsed = parseShareError(err, language);
        setError(parsed.message);
      });
    return () => {
      cancelled = true;
    };
  }, [api, bootPhase, language, open, shareId, rowMembersKey]);

  if (!open || !project) return null;

  const trimmedName = name.trim();
  const title = registryText(SURFACES_CATALOG.sharing.title, language);
  const cancelLabel = registryText(SURFACES_CATALOG.prompts.cancelTitle, language);
  const doneLabel = registryText("Done", language);
  const localShareMoment = localMoment("local_share");
  const upsell = limitUpsellId ? upsellMoment(limitUpsellId) : null;

  const runAction = async (work: () => Promise<void>) => {
    if (working) return;
    setWorking(true);
    setError(null);
    setLimitUpsellId(null);
    try {
      await work();
    } catch (err) {
      const parsed = parseShareError(err, language);
      if (parsed.upsellId) {
        setLimitUpsellId(parsed.upsellId);
      } else {
        setError(parsed.message);
      }
    } finally {
      setWorking(false);
    }
  };

  const handleStartSharing = () =>
    runAction(async () => {
      if (!trimmedName) return;
      // Push local project creation/edits before the server snapshots the project into ProjectStore.
      await engine.syncNow();
      const created = await api.createShare(project.id, trimmedName);
      setStartedShare(created);
      setLiveShare(created);
      void engine.syncNow();
    });

  const handleCreateInvite = () =>
    runAction(async () => {
      if (!share) return;
      const created = await api.createShareInvite(share.id);
      setLatestInviteUrl(created.url);
      setInvites((prev) => [...prev.filter((inv) => inv.id !== created.invite.id), created.invite]);
      const didCopy = await copyToClipboard(created.url);
      setCopied(didCopy);
      if (didCopy) {
        setTimeout(() => setCopied(false), 2000);
      }
    });

  const handleCopyInvite = async () => {
    if (!latestInviteUrl) return;
    const didCopy = await copyToClipboard(latestInviteUrl);
    setCopied(didCopy);
    if (didCopy) {
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRevokeInvite = (inviteId: string) =>
    runAction(async () => {
      if (!share) return;
      await api.revokeShareInvite(share.id, inviteId);
      setInvites((prev) => prev.filter((inv) => inv.id !== inviteId));
      setLatestInviteUrl(null);
    });

  const handleRemoveMember = (memberId: string) =>
    runAction(async () => {
      if (!share) return;
      await api.endShareMembership(share.id, memberId);
      await loadDetails(share.id);
      void engine.syncNow();
    });

  const handleConfirmEnd = () =>
    runAction(async () => {
      if (!share || !confirmEnd) return;
      const mode = confirmEnd;
      setConfirmEnd(null);
      if (mode === "stop") {
        await api.stopShare(share.id);
      } else {
        await api.endShareMembership(share.id, share.me);
      }
      await engine.syncNow();
      onClose();
      if (mode === "leave") {
        onLeftProject?.(project.id);
      }
    });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-[var(--text-primary)]">{title}</h2>
            <p className="truncate text-xs text-[var(--text-secondary)]">{project.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={doneLabel}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {bootPhase === "local" ? (
            <LocalModeCard
              moment={localShareMoment}
              lang={language}
              onOpenAccount={(card) => {
                onClose();
                onOpenAccount(card);
              }}
            />
          ) : bootPhase === "signed_out" ? (
            <p className="text-xs text-[var(--text-secondary)]">{sharingCopy("signInFirst", language)}</p>
          ) : !share ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void handleStartSharing();
              }}
            >
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {sharingCopy("intro", language)}
              </p>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  {sharingCopy("name", language)}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={name}
                  maxLength={SHARE_NAME_MAX}
                  disabled={working}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={sharingCopy("name", language)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={working || !trimmedName}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                style={{ color: "var(--accent-check)" }}
              >
                <RegistryIcon token="action.share_project" className="h-3.5 w-3.5" />
                {sharingCopy("start", language)}
              </button>
            </form>
          ) : confirmEnd ? (
            <div className="space-y-3 rounded-xl border border-[var(--overdue-red)]/30 bg-[var(--overdue-red)]/5 p-4">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {sharingCopy(confirmEnd === "stop" ? "stop" : "leave", language)}
              </h3>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {sharingCopy(confirmEnd === "stop" ? "stopDetail" : "leaveDetail", language)}
              </p>
              <div className="flex items-center justify-end gap-2 pt-1 text-xs">
                <button
                  type="button"
                  disabled={working}
                  onClick={() => setConfirmEnd(null)}
                  className="rounded-lg px-3 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {cancelLabel}
                </button>
                <button
                  type="button"
                  disabled={working}
                  onClick={() => void handleConfirmEnd()}
                  className="rounded-lg bg-[var(--overdue-red)] px-3.5 py-1.5 font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {sharingCopy(confirmEnd === "stop" ? "stop" : "leave", language)}
                </button>
              </div>
            </div>
          ) : (
            <>
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {sharingCopy("members", language)}
                </h3>
                <ul className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  {share.members.map((member) => (
                    <li key={member.id} className="flex items-center gap-2.5 px-3 py-2">
                      <MemberAvatar api={api} share={share} member={member} isDark={isDark} size={28} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {member.name}
                          </span>
                          {member.id === share.me && (
                            <span className="rounded-full bg-[var(--bg-pill)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                              {sharingCopy("you", language)}
                            </span>
                          )}
                        </div>
                      </div>
                      {member.role === "owner" ? (
                        <span className="text-xs text-[var(--text-secondary)]">
                          {sharingCopy("owner", language)}
                        </span>
                      ) : isOwner ? (
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => void handleRemoveMember(member.id)}
                          className="rounded-md px-2 py-1 text-xs font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-50"
                        >
                          {sharingCopy("remove", language)}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>

              {isOwner && (
                <section className="space-y-2.5">
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => void handleCreateInvite()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                    style={{ color: "var(--accent-check)" }}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {sharingCopy("invite", language)}
                  </button>
                  <p className="text-xs text-[var(--text-secondary)]">{sharingCopy("inviteNote", language)}</p>

                  {latestInviteUrl && (
                    <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2">
                      <input
                        type="text"
                        readOnly
                        aria-label={sharingCopy("joinLink", language)}
                        value={latestInviteUrl}
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-0 flex-1 bg-transparent px-1 font-mono text-xs text-[var(--text-primary)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyInvite()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--bg-hover)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
                      >
                        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {registryText(copied ? "Copied" : "Copy", language)}
                      </button>
                    </div>
                  )}

                  {invites.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        {sharingCopy("invites", language)}
                      </h4>
                      <ul className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                        {invites.map((invite) => (
                          <li key={invite.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                            <span className="truncate text-[var(--text-secondary)]">
                              {formatShareInviteExpiry(invite.expiresAt, language)}
                            </span>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => void handleRevokeInvite(invite.id)}
                              className="shrink-0 rounded-md px-2 py-1 font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-50"
                            >
                              {sharingCopy("revoke", language)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              <section className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
                <button
                  type="button"
                  disabled={working}
                  onClick={() => setConfirmEnd(isOwner ? "stop" : "leave")}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10 disabled:opacity-50"
                >
                  {sharingCopy(isOwner ? "stop" : "leave", language)}
                </button>
                <p className="px-2.5 text-xs text-[var(--text-secondary)]">
                  {sharingCopy(isOwner ? "stopDetail" : "leaveDetail", language)}
                </p>
              </section>
            </>
          )}

          {upsell && (
            <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
              <PlanMark tier={upsell.plan === "pro" ? "pro" : "plus"} size={30} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {registryText(upsell.title, language)}
                </p>
                <p className="text-[var(--text-secondary)]">{registryText(upsell.detail, language)}</p>
                <button
                  type="button"
                  onClick={() => onOpenPlanSheet(upsell.id)}
                  className="pt-0.5 text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  {registryText(upsell.plan === "pro" ? PLAN_UI.paywall.seePro : PLAN_UI.paywall.seePlus, language)}
                </button>
              </div>
            </div>
          )}

          {error && <p className="text-xs text-[var(--overdue-red)]">{error}</p>}
        </div>

        <div className="flex items-center justify-end border-t border-[var(--border-subtle)] px-5 py-3 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--bg-hover)] px-3.5 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
          >
            {doneLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
