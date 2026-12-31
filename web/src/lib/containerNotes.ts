// Project and area notes brief/log split, replacement, and diffing.
// Mirrors Apple `SeptenaCore/ContainerNotes.swift` and backend `splitNotes`
// (`backend/src/store/TaskStore.ts`, ADR 0012, docs/PROJECT_NOTES_SPEC.md).

import { SURFACES_CATALOG } from "./generated/registries.ts";

/** The line that starts the agent log. Never localized: the backend matches it byte for byte. */
export const LOG_HEADING = "## Log";

const LOG_LINE_RE = /^## Log[ \t]*(?=\r?$)/m;

export type NotesDiffLineKind = "context" | "added" | "removed" | "separator";

export interface NotesDiffLine {
  id: number;
  kind: NotesDiffLineKind;
  text: string;
}

/**
 * Splits a note into its brief (everything above the first exact `## Log` line,
 * allowing trailing spaces or tabs) and its log (everything after that heading).
 * No such line means the whole note is brief and `log` is null.
 */
export function splitNotes(body: string | null | undefined): { brief: string; log: string | null } {
  if (!body) return { brief: "", log: null };
  const match = LOG_LINE_RE.exec(body);
  if (!match) return { brief: body, log: null };
  return {
    brief: body.slice(0, match.index),
    log: body.slice(match.index + match[0].length),
  };
}

/** True when the note contains a `## Log` section. */
export function hasLog(body: string | null | undefined): boolean {
  return splitNotes(body).log !== null;
}

/**
 * Replaces only the brief (everything above `## Log`) with `proposedBrief`,
 * preserving the `## Log` heading and every log entry below it verbatim.
 */
export function replacingBrief(current: string | null | undefined, proposedBrief: string): string {
  const { log } = splitNotes(current);
  const cleanBrief = proposedBrief.replace(/\r\n/g, "\n").trimEnd();
  if (log === null) return cleanBrief;
  if (cleanBrief.length === 0) return `${LOG_HEADING}${log}`;
  return `${cleanBrief}\n\n${LOG_HEADING}${log}`;
}

/**
 * Compact line diff comparing the current brief (text above `## Log`) to a
 * proposed brief. Shows changed lines with `contextRadius` surrounding context
 * lines and collapses long unchanged runs into `separator`.
 */
export function diffNotesLines(
  currentNotes: string | null | undefined,
  proposedBrief: string,
  contextRadius = 1,
): NotesDiffLine[] {
  const currentBrief = splitNotes(currentNotes).brief.replace(/\r\n/g, "\n").trimEnd();
  const targetBrief = proposedBrief.replace(/\r\n/g, "\n").trimEnd();

  const oldLines = currentBrief.length === 0 ? [] : currentBrief.split("\n");
  const newLines = targetBrief.length === 0 ? [] : targetBrief.split("\n");
  if (oldLines.length === newLines.length && oldLines.every((line, idx) => line === newLines[idx])) {
    return [];
  }

  let raw: Array<[NotesDiffLineKind, string]>;
  if (oldLines.length * newLines.length > 160_000) {
    raw = [
      ...oldLines.map((line): [NotesDiffLineKind, string] => ["removed", line]),
      ...newLines.map((line): [NotesDiffLineKind, string] => ["added", line]),
    ];
  } else {
    raw = lcsDiff(oldLines, newLines);
  }

  const keep = new Array<boolean>(raw.length).fill(false);
  for (let idx = 0; idx < raw.length; idx++) {
    if (raw[idx][0] !== "context") {
      const lo = Math.max(0, idx - contextRadius);
      const hi = Math.min(raw.length - 1, idx + contextRadius);
      for (let j = lo; j <= hi; j++) keep[j] = true;
    }
  }

  const out: NotesDiffLine[] = [];
  let skipping = false;
  for (let idx = 0; idx < raw.length; idx++) {
    if (keep[idx]) {
      if (skipping) {
        out.push({ id: out.length, kind: "separator", text: "…" });
        skipping = false;
      }
      out.push({ id: out.length, kind: raw[idx][0], text: raw[idx][1] });
    } else if (out.length > 0) {
      skipping = true;
    }
  }
  return out;
}

function lcsDiff(a: string[], b: string[]): Array<[NotesDiffLineKind, string]> {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }
  const result: Array<[NotesDiffLineKind, string]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push(["context", a[i]]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push(["removed", a[i]]);
      i++;
    } else {
      result.push(["added", b[j]]);
      j++;
    }
  }
  while (i < m) {
    result.push(["removed", a[i]]);
    i++;
  }
  while (j < n) {
    result.push(["added", b[j]]);
    j++;
  }
  return result;
}

const PROVENANCE_AGENT_FALLBACK =
  SURFACES_CATALOG.taskPage.blocks.find((b) => b.kind === "provenance")?.agentFallbackName ?? "Claude";

/** Friendly agent label shown on a notes proposal card (mirrors Swift `NotesProposal.displayAgent`). */
export function proposalDisplayAgent(agent: string | null | undefined): string {
  const trimmed = (agent ?? "").trim();
  if (!trimmed || trimmed.toLowerCase() === "claude") {
    return PROVENANCE_AGENT_FALLBACK;
  }
  return trimmed;
}
