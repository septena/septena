"use client";

// What one agent may do (ADR 0096, docs/AGENT_PERMISSIONS_SPEC.md §7): its
// level, its lists and its activity, on the agent's panel in Settings ▸ Agents.
// Every word comes from registry/agent-access.json (`AGENT_ACCESS`).

import { useCallback, useEffect, useMemo, useState } from "react";
import { AGENT_ACCESS, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import type { SeptenaApiClient } from "@/lib/api/client";
import type { AccessSummary, AgentActivityEntry, AreaRow } from "@/lib/types";
import { orderByPosition } from "@/lib/listOrder";
import { ToggleRow } from "./ToggleRow";

type Connection = AccessSummary["connections"][number];

const SAVE_FAILED = SURFACES_CATALOG.prompts.items.find((p) => p.id === "changeNotSaved");
const NO_AREA = AGENT_ACCESS.lists.none;

/** ISO date and 24-hour time in local time: 2026-12-19 17:17. */
function isoDateTime(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function stateTitle(state: string | undefined, lang: string): string {
  // A missing or unknown state reads as off (spec §2: fail closed).
  const def = AGENT_ACCESS.states.find((s) => s.id === state) ?? AGENT_ACCESS.states.find((s) => s.id === "off");
  return registryText(def?.title ?? "", lang);
}

/** The Activity word for a held change (#1817). */
function heldTitle(state: "pending" | "expired" | "applied" | "dismissed", lang: string): string {
  const words = AGENT_ACCESS.activity;
  const text = state === "pending" ? words.waiting : state === "expired" ? words.expired : state === "applied" ? words.applied : words.dismissed;
  return registryText(text, lang);
}

function SectionHeader({ title }: { title: string }) {
  return <p className="px-1 text-[11px] font-medium uppercase tracking-wide text-[var(--text-secondary)]">{title}</p>;
}

export function AgentAccessPanel({
  conn,
  api,
  areas,
  lang,
  readOnly,
  allAgentsPaused = false,
  onChanged,
}: {
  conn: Connection;
  api: SeptenaApiClient;
  areas: readonly AreaRow[];
  lang: string;
  /** The plan preview and its sample agents: show, never write. */
  readOnly: boolean;
  /** True while Pause all agents is on; that state shows first (#1916). */
  allAgentsPaused?: boolean;
  /** Reloads GET /v1/access after a change. */
  onChanged: () => Promise<void> | void;
}) {
  const access = conn.access;
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // "All lists" off with nothing picked yet: the checklist shows, nothing is sent
  // until the first tick (an empty list would hide every list from the agent).
  const [choosing, setChoosing] = useState(false);
  const [activity, setActivity] = useState<AgentActivityEntry[] | null>(null);
  const [activityError, setActivityError] = useState<string | null>(null);
  // The line under Activity after an Undo: undone, or changed since.
  const [undoNote, setUndoNote] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<number | null>(null);

  const loadActivity = useCallback(async () => {
    if (readOnly) {
      setActivity([]);
      return;
    }
    setActivityError(null);
    try {
      setActivity(await api.getAgentActivity(conn.id, 100));
    } catch (err) {
      setActivityError(err instanceof Error ? err.message : registryText(SAVE_FAILED?.title ?? "", lang));
    }
  }, [api, conn.id, lang, readOnly]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  // Undo one agent change (ADR 0097): the server writes the old values as the
  // person, sync brings them to every device, and the list reloads.
  const undo = async (rev: number) => {
    setUndoing(rev);
    setUndoNote(null);
    try {
      const r = await api.undoAgentChange(conn.id, rev);
      setUndoNote(registryText(r === "undone" ? AGENT_ACCESS.activity.undone : AGENT_ACCESS.activity.changed, lang));
    } catch (err) {
      setUndoNote(err instanceof Error ? err.message : registryText(SAVE_FAILED?.title ?? "", lang));
    } finally {
      setUndoing(null);
      void loadActivity();
    }
  };

  const save = async (patch: Parameters<SeptenaApiClient["setAgentAccess"]>[1]): Promise<boolean> => {
    if (readOnly) return false;
    setSaving(true);
    setSaveFailed(false);
    try {
      await api.setAgentAccess(conn.id, patch);
      await onChanged();
      return true;
    } catch {
      setSaveFailed(true);
      return false;
    } finally {
      setSaving(false);
    }
  };

  // The sidebar's areas, in sidebar order, then the Inbox and tasks with no area.
  const listChoices = useMemo(
    () => [
      ...orderByPosition(areas.filter((a) => !a.deletedAt)).map((a) => ({
        id: a.id,
        title: [a.emoji, a.title].filter(Boolean).join(" "),
      })),
      { id: NO_AREA.id, title: registryText(NO_AREA.title, lang) },
    ],
    [areas, lang],
  );

  if (!access) return null;

  const knownLevel = AGENT_ACCESS.levels.find((l) => l.id === conn.level);
  const allLists = access.areas === null && !choosing;
  const chosen = new Set(access.areas ?? []);

  const toggleArea = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    // Keep the sidebar order on the wire too.
    const ordered = listChoices.map((c) => c.id).filter((x) => next.has(x));
    void save({ areas: ordered }).then((ok) => {
      if (ok) setChoosing(false);
    });
  };

  const primitiveTitle = (id: string | null | undefined) => {
    const p = AGENT_ACCESS.primitives.find((x) => x.id === id);
    return p ? registryText(p.title, lang) : "";
  };

  return (
    <div className="space-y-4" aria-busy={saving}>
      {saveFailed && SAVE_FAILED ? (
        <p role="alert" className="text-[11px] text-[var(--overdue-red)]">
          {registryText(SAVE_FAILED.title, lang)}
        </p>
      ) : null}

      {/* Pause one agent (#1916): when all agents are paused, that state shows first. */}
      <div className="space-y-1">
        {allAgentsPaused ? (
          <p className="px-1 text-[11px] text-[var(--text-secondary)]">
            {registryText(AGENT_ACCESS.pause.allPaused, lang)}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="font-medium text-[var(--text-primary)]">
            {conn.paused ? registryText(AGENT_ACCESS.pause.paused, lang) : ""}
          </span>
          <button
            type="button"
            disabled={saving || readOnly}
            onClick={() => void save({ paused: !conn.paused })}
            className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            {registryText(conn.paused ? AGENT_ACCESS.pause.resume : AGENT_ACCESS.pause.pause, lang)}
          </button>
        </div>
        <p className="px-1 text-[11px] text-[var(--text-secondary)]">{registryText(AGENT_ACCESS.pause.detail, lang)}</p>
      </div>

      {/* Access: the level picker, then the states of the current set. */}
      <div className="space-y-1.5">
        <SectionHeader title={registryText(AGENT_ACCESS.accessTitle, lang)} />
        <div role="radiogroup" aria-label={registryText(AGENT_ACCESS.accessTitle, lang)} className="space-y-0.5">
          {AGENT_ACCESS.levels.map((level) => (
            <label
              key={level.id}
              className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-[var(--bg-hover)]"
            >
              <input
                type="radio"
                name={`agent-level-${conn.id}`}
                checked={conn.level === level.id}
                disabled={saving || readOnly}
                onChange={() => void save({ level: level.id })}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block font-medium text-[var(--text-primary)]">{registryText(level.title, lang)}</span>
                <span className="block text-[11px] text-[var(--text-secondary)]">{registryText(level.detail, lang)}</span>
              </span>
            </label>
          ))}
          {!knownLevel ? (
            <label className="flex items-start gap-2 px-1 py-1">
              <input
                type="radio"
                name={`agent-level-${conn.id}`}
                checked
                readOnly
                disabled
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block font-medium text-[var(--text-primary)]">
                  {registryText(AGENT_ACCESS.custom.title, lang)}
                </span>
                <span className="block text-[11px] text-[var(--text-secondary)]">
                  {registryText(AGENT_ACCESS.custom.detail, lang)}
                </span>
              </span>
            </label>
          ) : null}
        </div>
        <div className="divide-y divide-[var(--border-subtle)] rounded border border-[var(--border-subtle)]">
          {AGENT_ACCESS.primitives.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 px-2 py-1">
              <span className="text-[var(--text-primary)]">{registryText(p.title, lang)}</span>
              <span className="text-[11px] text-[var(--text-secondary)]">{stateTitle(access.states[p.id], lang)}</span>
            </div>
          ))}
        </div>
        <p className="px-1 text-[11px] text-[var(--text-secondary)]">{registryText(AGENT_ACCESS.accessFooter, lang)}</p>
      </div>

      {/* Lists: every list, or the areas the person picks. */}
      <div className="space-y-1">
        <SectionHeader title={registryText(AGENT_ACCESS.lists.title, lang)} />
        <div className="px-1">
          <ToggleRow
            label={registryText(AGENT_ACCESS.lists.all, lang)}
            checked={allLists}
            onChange={(on) => {
              if (readOnly || saving) return;
              if (on) {
                setChoosing(false);
                if (access.areas !== null) void save({ areas: null });
              } else {
                // Chosen lists start from every list, as on every platform: nothing hides until the person unticks one.
                setChoosing(true);
                void save({ areas: listChoices.map((c) => c.id) }).then((ok) => {
                  if (ok) setChoosing(false);
                });
              }
            }}
          />
        </div>
        {!allLists ? (
          <div className="space-y-0.5">
            <p className="px-1 text-[11px] font-medium text-[var(--text-secondary)]">
              {registryText(AGENT_ACCESS.lists.chosen, lang)}
            </p>
            {listChoices.map((choice) => (
              <label
                key={choice.id}
                className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-[var(--bg-hover)]"
              >
                <input
                  type="checkbox"
                  checked={chosen.has(choice.id)}
                  disabled={saving || readOnly}
                  onChange={(e) => toggleArea(choice.id, e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                />
                <span className="min-w-0 truncate text-[var(--text-primary)]">{choice.title}</span>
              </label>
            ))}
          </div>
        ) : null}
        <p className="px-1 text-[11px] text-[var(--text-secondary)]">{registryText(AGENT_ACCESS.lists.detail, lang)}</p>
      </div>

      {/* Activity: every change the agent made and every refusal, newest first. */}
      <div className="space-y-1">
        <SectionHeader title={registryText(AGENT_ACCESS.activity.title, lang)} />
        {activityError ? (
          <p className="px-1 text-[11px] text-[var(--overdue-red)]">{activityError}</p>
        ) : activity === null ? null : activity.length === 0 ? (
          <p className="px-1 text-[11px] text-[var(--text-secondary)]">{registryText(AGENT_ACCESS.activity.empty, lang)}</p>
        ) : (
          <ul className="max-h-64 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded border border-[var(--border-subtle)]">
            {activity.map((entry, i) => (
              <li key={`${entry.at}-${entry.id}-${i}`} className="flex items-baseline justify-between gap-2 px-2 py-1">
                <span className="min-w-0">
                  <span className="block truncate text-[var(--text-primary)]">{entry.title || entry.id}</span>
                  {entry.kind === "refused" ? (
                    <span className="block text-[11px] text-[var(--overdue-red)]">
                      {[registryText(AGENT_ACCESS.activity.refused, lang), primitiveTitle(entry.primitive)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : entry.kind === "held" ? (
                    <span className="block text-[11px] text-[var(--text-secondary)]">{heldTitle(entry.state, lang)}</span>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-baseline gap-2">
                  {entry.kind === "change" && entry.undoable && entry.rev !== undefined && !readOnly ? (
                    <button
                      type="button"
                      className="text-[11px] text-[var(--accent)] hover:underline disabled:opacity-50"
                      disabled={undoing !== null}
                      onClick={() => void undo(entry.rev!)}
                    >
                      {registryText(AGENT_ACCESS.activity.undo, lang)}
                    </button>
                  ) : null}
                  <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {isoDateTime(entry.at)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {undoNote ? <p className="px-1 text-[11px] text-[var(--text-secondary)]" role="status">{undoNote}</p> : null}
        <p className="px-1 text-[11px] text-[var(--text-secondary)]">{registryText(AGENT_ACCESS.activity.detail, lang)}</p>
      </div>
    </div>
  );
}
