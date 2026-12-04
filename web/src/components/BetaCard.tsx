"use client";

// The beta on web (docs/BETA_ONBOARDING_SPEC.md §7, ADR 0079): a one-time
// card at the top of Today, and the checklist on the Beta page in Settings.
// The checklist is never a project in the person's list. The card's words
// come from GET /v1/beta; the items' words come from registry/beta.json and
// their state (used, ticked) from the server. A non-member or a failed read
// shows nothing. Writes are optimistic: a failed write reads the state again.

import { useCallback, useEffect, useState } from "react";
import { Check, FlaskConical } from "lucide-react";
import type { SeptenaApiClient } from "@/lib/api/client";
import type { BetaMember } from "@/lib/types";
import { BETA_CHECKLIST } from "@/lib/generated/registries";

export interface BetaController {
  /** Null: not a member, not read yet, or the read failed. */
  beta: BetaMember | null;
  /** Closes the card for good (POST /v1/beta/progress {dismissCard:true}). */
  dismissCard: () => void;
  /** Ticks or unticks one checklist item by hand. */
  setTick: (item: string, ticked: boolean) => void;
}

/** Reads GET /v1/beta while `enabled` (signed in). */
export function useBeta(api: SeptenaApiClient, enabled: boolean): BetaController {
  const [beta, setBeta] = useState<BetaMember | null>(null);

  const reload = useCallback(async () => {
    try {
      const state = await api.getBeta();
      setBeta(state.member ? state : null);
    } catch {
      setBeta(null);
    }
  }, [api]);

  useEffect(() => {
    if (!enabled) {
      setBeta(null);
      return;
    }
    void reload();
  }, [enabled, reload]);

  const dismissCard = useCallback(() => {
    const now = Date.now();
    setBeta((prev) => (prev ? { ...prev, cardDismissedAt: now } : prev));
    api.postBetaProgress({ dismissCard: true }).catch(() => void reload());
  }, [api, reload]);

  const setTick = useCallback(
    (item: string, ticked: boolean) => {
      setBeta((prev) =>
        prev ? { ...prev, items: prev.items.map((i) => (i.id === item ? { ...i, ticked } : i)) } : prev,
      );
      api.postBetaProgress({ item, ticked }).catch(() => void reload());
    },
    [api, reload],
  );

  return { beta, dismissCard, setTick };
}

interface BetaCardProps {
  beta: BetaMember;
  /** Opens the checklist on the Beta page in Settings. */
  onOpenChecklist: () => void;
  onDismiss: () => void;
}

/** Open goes to the checklist and closes the card; Not now only closes it. */
export function BetaCard({ beta, onOpenChecklist, onDismiss }: BetaCardProps) {
  const { copy } = beta;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 px-4 py-2.5 text-xs">
      <div className="flex min-w-0 items-center gap-2.5">
        <FlaskConical className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
        <span className="text-[var(--text-secondary)]">
          <strong className="font-medium text-[var(--text-primary)]">{copy.cardTitle}</strong> {copy.cardBody}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onDismiss();
            onOpenChecklist();
          }}
          className="rounded-md bg-[var(--bg-selected)] px-2.5 py-1 font-medium text-[var(--text-primary)]"
        >
          {copy.cardOpen}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          {copy.cardDismiss}
        </button>
      </div>
    </div>
  );
}

const SITE = "https://septena.app";

/** A registry title with Markdown links ([Do](/workflows/do)) as text and links to septena.app. */
function TitleWithLinks({ title }: { title: string }) {
  const parts: (string | { label: string; href: string })[] = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  for (let m = re.exec(title); m; m = re.exec(title)) {
    if (m.index > last) parts.push(title.slice(last, m.index));
    parts.push({ label: m[1], href: m[2].startsWith("/") ? SITE + m[2] : m[2] });
    last = m.index + m[0].length;
  }
  if (last < title.length) parts.push(title.slice(last));
  return (
    <>
      {parts.map((p, i) =>
        typeof p === "string" ? (
          <span key={i}>{p}</span>
        ) : (
          <a key={i} href={p.href} target="_blank" rel="noreferrer" className="underline decoration-[var(--border-subtle)] underline-offset-2 hover:decoration-current">
            {p.label}
          </a>
        ),
      )}
    </>
  );
}

/**
 * The checklist on the Beta page (settings surface `beta_checklist`, ADR 0079): one row per item the
 * server lists, in registry order. An item reads as done when the person ticked it or the server
 * measured that they used that part of the app.
 */
export function BetaChecklist({ beta, onTick }: { beta: BetaMember | null; onTick: (item: string, ticked: boolean) => void }) {
  if (!beta || beta.items.length === 0) return null;
  const byId = new Map<string, (typeof BETA_CHECKLIST.items)[number]>(BETA_CHECKLIST.items.map((i) => [i.id, i]));
  const page = BETA_CHECKLIST.page;
  return (
    <div className="py-2">
      <p className="mb-2 text-[11px] text-[var(--text-secondary)]">{page.intro}</p>
      <ul className="divide-y divide-[var(--border-subtle)]">
        {beta.items.map((state) => {
          const item = byId.get(state.id);
          if (!item) return null;
          const done = state.ticked || state.did !== null;
          return (
            <li key={state.id} className="flex items-start gap-2.5 py-2">
              <button
                type="button"
                role="checkbox"
                aria-checked={done}
                aria-label={item.title.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")}
                onClick={() => onTick(state.id, !state.ticked)}
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                  done
                    ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                    : "border-[var(--border-strong,var(--border-subtle))]"
                }`}
              >
                {done && <Check className="h-3 w-3" />}
              </button>
              <span className="min-w-0 text-xs">
                <span className={`block ${done ? "text-[var(--text-secondary)]" : "text-[var(--text-primary)]"}`}>
                  <TitleWithLinks title={item.title} />
                </span>
                <span className="block text-[11px] text-[var(--text-secondary)]">{item.try}</span>
                {state.did !== null && (
                  <span className="mt-0.5 block text-[11px] text-[var(--text-secondary)]">{page.used}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
