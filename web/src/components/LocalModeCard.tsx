"use client";

import { UserRound } from "lucide-react";
import { PLAN_UI, registryText } from "@/lib/generated/registries";
import type { LocalMoment } from "@/lib/localMode";

// Local mode (ADR 0077): the calm card that offers a free account. The answer to
// every local-mode moment is an account, not a plan, so it opens the account
// step and never the paywall. Every word comes from `plans.json` `noAccount`.

export function LocalModeCard({
  moment,
  lang,
  onOpenAccount,
}: {
  /** A moment (`noAccount.upsells`), or null for the account page's own card. */
  moment: LocalMoment | null;
  lang: string;
  onOpenAccount: (card: "createAccount" | "account") => void;
}) {
  const na = PLAN_UI.noAccount;
  const title = moment ? moment.title : na.title;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] p-3.5 text-xs">
      <span
        aria-hidden="true"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-sidebar)] text-[var(--text-secondary)]"
      >
        <UserRound className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[var(--text-primary)]">{registryText(title, lang)}</p>
        {moment ? (
          <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{registryText(moment.detail, lang)}</p>
        ) : (
          <>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{registryText(na.detail, lang)}</p>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">{registryText(na.missing, lang)}</p>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">{registryText(na.moveNote, lang)}</p>
          </>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onOpenAccount("createAccount")}
            className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-check)] hover:opacity-95"
          >
            {registryText(na.action, lang)}
          </button>
          <button
            type="button"
            onClick={() => onOpenAccount("account")}
            className="text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            {registryText(na.signIn, lang)}
          </button>
        </div>
      </div>
    </div>
  );
}
