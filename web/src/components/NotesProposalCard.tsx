"use client";

import { useMemo } from "react";
import { diffNotesLines, hasLog, proposalDisplayAgent } from "@/lib/containerNotes";
import { SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { relativeAgo } from "@/lib/reviewRow";
import type { NotesProposal } from "@/lib/types";
import { RegistryIcon } from "./RegistryIcon";

interface NotesProposalCardProps {
  proposal: NotesProposal;
  currentNotes: string;
  lang: string;
  onAccept: () => void;
  onReject: () => void;
}

/**
 * Review card rendered directly above a project's or area's notes when an agent
 * has proposed a new brief via `tasks_notes_propose` (ADR 0012,
 * docs/PROJECT_NOTES_SPEC.md §6, #1024).
 */
export function NotesProposalCard({
  proposal,
  currentNotes,
  lang,
  onAccept,
  onReject,
}: NotesProposalCardProps) {
  const copy = SURFACES_CATALOG.placeNotes.proposal;
  const diffLines = useMemo(
    () => diffNotesLines(currentNotes, proposal.body),
    [currentNotes, proposal.body],
  );
  const showLogHint = useMemo(() => hasLog(currentNotes), [currentNotes]);
  const timeLabel = useMemo(
    () => relativeAgo(proposal.at, Date.now(), lang),
    [proposal.at, lang],
  );
  const why = proposal.why?.trim() ?? "";
  const heading = registryText(copy.heading.title, lang, {
    agent: proposalDisplayAgent(proposal.agent),
  });

  return (
    <div className="mb-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 shadow-xs">
      <div className="flex items-baseline gap-1.5">
        <RegistryIcon
          token="notice.get_started"
          className="h-3.5 w-3.5 shrink-0 self-center text-[var(--accent)]"
        />
        <p className="text-xs font-semibold text-[var(--text-primary)]">{heading}</p>
        <div className="flex-1" />
        {timeLabel && (
          <span className="shrink-0 text-xs text-[var(--text-secondary)]">{timeLabel}</span>
        )}
      </div>

      {why.length > 0 && (
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-primary)]">
          {why}
        </p>
      )}

      <div className="mt-2.5">
        {diffLines.length === 0 ? (
          <p className="py-1 text-xs text-[var(--text-secondary)]">
            {registryText(copy.noChanges.title, lang)}
          </p>
        ) : (
          <div className="max-h-44 overflow-y-auto rounded-lg bg-[var(--bg-sidebar)] px-2 py-1.5">
            <div className="space-y-0.5">
              {diffLines.map((line) => {
                if (line.kind === "added") {
                  return (
                    <div
                      key={line.id}
                      className="flex items-baseline gap-1.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs"
                    >
                      <span className="shrink-0 font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        +
                      </span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {line.text || " "}
                      </span>
                    </div>
                  );
                }
                if (line.kind === "removed") {
                  return (
                    <div
                      key={line.id}
                      className="flex items-baseline gap-1.5 rounded bg-[var(--overdue-red)]/10 px-1.5 py-0.5 text-xs"
                    >
                      <span className="shrink-0 font-mono font-semibold text-[var(--overdue-red)]">
                        −
                      </span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[var(--text-secondary)] line-through decoration-[var(--overdue-red)]/60">
                        {line.text || " "}
                      </span>
                    </div>
                  );
                }
                if (line.kind === "separator") {
                  return (
                    <div
                      key={line.id}
                      className="px-3.5 py-0.5 text-xs text-[var(--text-secondary)]"
                    >
                      {line.text}
                    </div>
                  );
                }
                return (
                  <div key={line.id} className="flex items-baseline gap-1.5 px-1.5 text-xs">
                    <span className="shrink-0 font-mono text-transparent"> </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                      {line.text || " "}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {showLogHint && (
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          {registryText(copy.logPreservedHint.title, lang)}
        </p>
      )}

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onAccept}
          className="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium transition-opacity hover:opacity-90"
          style={{ color: "var(--accent-check)" }}
        >
          {registryText(copy.accept.title, lang)}
        </button>
        <button
          type="button"
          onClick={onReject}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-hover)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-selected)]"
        >
          {registryText(copy.reject.title, lang)}
        </button>
      </div>
    </div>
  );
}
