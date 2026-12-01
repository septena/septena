"use client";

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { CHANGELOG_URL, registryText } from "@/lib/generated/registries";
import { useEscapeToClose } from "@/lib/useEscapeToClose";

interface ChangelogEntry {
  id: string;
  date: string;
  kind: "new" | "improved" | "fixed" | "removed";
  headline: string;
  detail: string | null;
}

const KIND_LABEL: Record<ChangelogEntry["kind"], string> = {
  new: "Added",
  improved: "Improved",
  fixed: "Fixed",
  removed: "Removed",
};

/** The version history inside the app. Same list as septena.app/changelog (`changelog.json`). */
export function ChangelogModal({ open, language, onClose }: { open: boolean; language: string; onClose: () => void }) {
  useEscapeToClose(open, onClose);
  const [entries, setEntries] = useState<ChangelogEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open || entries) return;
    let live = true;
    setFailed(false);
    fetch(`${CHANGELOG_URL}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((list: ChangelogEntry[]) => live && setEntries(Array.isArray(list) ? list : []))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open, entries, attempt]);

  if (!open) return null;

  const days: Array<{ date: string; items: ChangelogEntry[] }> = [];
  for (const e of entries ?? []) {
    const last = days[days.length - 1];
    if (last?.date === e.date) last.items.push(e);
    else days.push({ date: e.date, items: [e] });
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">{registryText("Version history", language)}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            aria-label={registryText("Close", language)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {failed ? (
            <div className="text-xs text-[var(--text-secondary)]">
              <p>{registryText("Couldn't load the version history.", language)}</p>
              <button type="button" className="mt-2 text-[var(--text-primary)] underline" onClick={() => setAttempt((n) => n + 1)}>
                {registryText("Try again", language)}
              </button>
            </div>
          ) : !entries ? (
            <p className="text-xs text-[var(--text-secondary)]">{registryText("Loading updates…", language)}</p>
          ) : (
            days.map((day) => (
              <section key={day.date}>
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                  {new Date(`${day.date}T00:00:00`).toLocaleDateString(language, { day: "numeric", month: "long", year: "numeric" })}
                </h3>
                <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
                  {day.items.map((e) => (
                    <li key={e.id} className="px-3.5 py-2.5 text-xs">
                      <p className="text-[var(--text-primary)]">
                        <span className="mr-1.5 font-semibold text-[var(--text-secondary)]">{registryText(KIND_LABEL[e.kind], language)}</span>
                        {e.headline}
                      </p>
                      {e.detail ? <p className="mt-1 text-[var(--text-secondary)]">{e.detail}</p> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
