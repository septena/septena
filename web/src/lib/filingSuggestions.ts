// Inbox filing suggestions (feature `edit.filing-suggestion`, #368): "where does
// this task go?". The web twin of Apple `SeptenaCore/SuggestionEngine.swift` and
// Android `FilingSuggestionEngine.kt`, with the same model, the same constants and
// the same gate (`Septena/Shell/Tasks/TaskFilingSuggestions.swift`).
//
// Multinomial Naive Bayes with Laplace smoothing over the user's own filed tasks
// plus the area and project titles. It names a list ONLY when the winner shares a
// word with the task (MIN_MATCHED_TOKENS) AND beats the runner-up by MARGIN_FLOOR.
// It runs on the device: no task text leaves the browser.

import type { AreaRow, ProjectRow, TaskRow } from "./types.ts";

export type FilingKind = "area" | "project";

export interface FilingSuggestion {
  kind: FilingKind;
  id: string;
  title: string;
  score: number;
}

const MIN_MATCHED_TOKENS = 1;
const MARGIN_FLOOR = 0.15;
const ALT_FLOOR = 0.15;
const REJECTION_PENALTY = 4.0;
const MAX_REJECTIONS_PER_TARGET = 50;
const STOPWORDS = new Set([
  "the", "a", "an", "to", "of", "and", "or", "for", "in", "on", "at",
  "with", "my", "me", "is", "be", "do", "this", "that", "it",
]);
const NON_WORD = /[^\p{L}\p{N}]+/u;

/** localStorage key of the "not this list" memory (device scope, like Apple's UserDefaults). */
export const FILING_REJECTIONS_KEY = "septena.tasks.filingRejections";

export type FilingRejections = Record<string, string[]>;

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(NON_WORD)
    .filter((t) => [...t].length > 1 && !STOPWORDS.has(t));
}

function composite(title: string, notes?: string | null): string {
  const clean = notes?.trim() ?? "";
  return clean ? `${title}. ${clean}` : title;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function softmax(xs: number[]): number[] {
  if (xs.length === 0) return [];
  const m = Math.max(...xs);
  const exps = xs.map((x) => Math.exp(x - m));
  const sum = exps.reduce((s, x) => s + x, 0);
  return sum === 0 ? exps : exps.map((x) => x / sum);
}

export interface FilingModel {
  tokenCount: Map<string, Map<string, number>>;
  classTokens: Map<string, number>;
  docCount: Map<string, number>;
  labels: Map<string, { kind: FilingKind; title: string }>;
  keys: string[];
  vocabSize: number;
  totalDocs: number;
  rejectedSets: Map<string, Set<string>[]>;
}

const keyOf = (kind: FilingKind, id: string) => (kind === "area" ? "a:" : "p:") + id;

/**
 * Train the model. `areas` and `projects` are the active targets; `tasks` is
 * every task, and only live, filed, not-cancelled tasks that are not headings
 * train it (`LocalCache.trainingTasks`).
 */
export function buildFilingModel(
  tasks: readonly TaskRow[],
  areas: readonly AreaRow[],
  projects: readonly ProjectRow[],
  rejections: FilingRejections = {},
): FilingModel {
  const tokenCount = new Map<string, Map<string, number>>();
  const classTokens = new Map<string, number>();
  const docCount = new Map<string, number>();
  const labels = new Map<string, { kind: FilingKind; title: string }>();
  const vocab = new Set<string>();

  const train = (key: string, tokens: string[], isDoc: boolean) => {
    if (isDoc) docCount.set(key, (docCount.get(key) ?? 0) + 1);
    let bucket = tokenCount.get(key);
    if (!bucket) tokenCount.set(key, (bucket = new Map()));
    for (const tok of tokens) {
      bucket.set(tok, (bucket.get(tok) ?? 0) + 1);
      classTokens.set(key, (classTokens.get(key) ?? 0) + 1);
      vocab.add(tok);
    }
  };

  // Seed every target with its title, so a new project with no tasks can win.
  for (const a of areas) {
    const key = keyOf("area", a.id);
    labels.set(key, { kind: "area", title: a.title });
    train(key, tokenize(a.title), false);
  }
  for (const p of projects) {
    const key = keyOf("project", p.id);
    labels.set(key, { kind: "project", title: p.title });
    train(key, tokenize(composite(p.title, p.notes)), false);
  }
  for (const t of tasks) {
    if (t.deletedAt || t.kind === "heading" || t.status === "cancelled") continue;
    if (!t.area && !t.project) continue;
    const toks = tokenize(composite(t.title, t.notes));
    if (t.area && labels.has(keyOf("area", t.area))) train(keyOf("area", t.area), toks, true);
    if (t.project && labels.has(keyOf("project", t.project))) train(keyOf("project", t.project), toks, true);
  }

  const rejectedSets = new Map<string, Set<string>[]>();
  for (const [key, texts] of Object.entries(rejections)) {
    rejectedSets.set(key, texts.map((text) => new Set(tokenize(text))));
  }

  let totalDocs = 0;
  for (const n of docCount.values()) totalDocs += n;
  return {
    tokenCount,
    classTokens,
    docCount,
    labels,
    keys: [...labels.keys()],
    vocabSize: Math.max(vocab.size, 1),
    totalDocs,
    rejectedSets,
  };
}

/**
 * The gated picks for one text, best first (at most three), or none.
 * `projectScope` limits the race to those projects (an area page ranks only its
 * own projects, Apple `SuggestionScope.projects`).
 */
export function rankFiling(
  model: FilingModel,
  title: string,
  notes?: string | null,
  projectScope?: ReadonlySet<string>,
): FilingSuggestion[] {
  const taskTokens = tokenize(composite(title, notes));
  const keys = projectScope
    ? model.keys.filter((k) => k.startsWith("p:") && projectScope.has(k.slice(2)))
    : model.keys;
  if (taskTokens.length === 0 || keys.length === 0) return [];
  const taskSet = new Set(taskTokens);

  const logScore = new Map<string, number>();
  const matched = new Map<string, number>();
  for (const key of keys) {
    const counts = model.tokenCount.get(key);
    const denom = (model.classTokens.get(key) ?? 0) + model.vocabSize;
    let lp = Math.log(((model.docCount.get(key) ?? 0) + 1) / (model.totalDocs + keys.length));
    let hits = 0;
    for (const tok of taskTokens) {
      const c = counts?.get(tok) ?? 0;
      if (c > 0) hits += 1;
      lp += Math.log((c + 1) / denom);
    }
    const rsets = model.rejectedSets.get(key);
    if (rsets && rsets.length > 0) {
      const overlap = Math.max(...rsets.map((s) => jaccard(taskSet, s)));
      lp -= REJECTION_PENALTY * overlap;
    }
    logScore.set(key, lp);
    matched.set(key, hits);
  }

  // A stable sort keeps registration order on a tie, like Swift and Kotlin.
  const ordered = [...keys].sort((a, b) => logScore.get(b)! - logScore.get(a)!);
  const probs = softmax(ordered.map((k) => logScore.get(k)!));
  const [topKey] = ordered;
  const topP = probs[0] ?? 0;
  const secondP = probs[1] ?? 0;
  if ((matched.get(topKey) ?? 0) < MIN_MATCHED_TOKENS || topP - secondP < MARGIN_FLOOR) return [];

  const out: FilingSuggestion[] = [];
  for (let i = 0; i < ordered.length && out.length < 3; i++) {
    if (i > 0 && probs[i] < ALT_FLOOR) continue;
    const label = model.labels.get(ordered[i]);
    if (!label) continue;
    out.push({ kind: label.kind, id: ordered[i].slice(2), title: label.title, score: probs[i] });
  }
  return out;
}

/**
 * Whether a row draws the inline pill: strictly on Inbox rows (the Today Inbox
 * band), the same gate as Apple `TaskFilingSuggestions.showsInlineCapsule` for
 * `.today`: an agent proposal in the triage band, or a loose capture on Today
 * with no date and no list.
 */
export function showsFilingPill(
  task: TaskRow,
  membership: { inTriageBand: boolean; isUnfiled: boolean },
  onTodayList: boolean,
): boolean {
  if (!onTodayList || task.status !== "open" || task.project) return false;
  const looseTodayCapture =
    !task.scheduled && !task.deadline && membership.isUnfiled && Boolean(task.today);
  return membership.inTriageBand || looseTodayCapture;
}

/** The top pick for a row, or null. Never the list the task is already in. */
export function filingPick(
  model: FilingModel,
  task: TaskRow,
  projectScope?: ReadonlySet<string>,
): FilingSuggestion | null {
  const [top] = rankFiling(model, task.title, task.notes, projectScope);
  if (!top) return null;
  if ((top.kind === "area" && task.area === top.id) || (top.kind === "project" && task.project === top.id)) {
    return null;
  }
  return top;
}

/**
 * The Move submenu's "Suggested" pick on an area page: a task filed straight in
 * the area gets its best project of that area (Apple `TaskFilingSuggestions.ranked`).
 */
export function areaProjectPick(
  model: FilingModel,
  task: TaskRow,
  areaId: string,
  projects: readonly ProjectRow[],
): FilingSuggestion | null {
  if (task.status !== "open" || task.project || task.area !== areaId) return null;
  const scope = new Set(projects.filter((p) => p.area === areaId).map((p) => p.id));
  return scope.size ? filingPick(model, task, scope) : null;
}

export function loadFilingRejections(storage: Pick<Storage, "getItem"> | null): FilingRejections {
  try {
    const raw = storage?.getItem(FILING_REJECTIONS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: FilingRejections = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!/^[ap]:/.test(key) || !Array.isArray(value)) continue;
      const texts = value.filter((v): v is string => typeof v === "string");
      if (texts.length) out[key] = texts.slice(-MAX_REJECTIONS_PER_TARGET);
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * "Not this list": the user filed `taskText` somewhere other than the pick.
 * Returns the new memory (at most 50 texts per target, newest kept).
 */
export function withFilingRejection(
  rejections: FilingRejections,
  taskText: string,
  target: { kind: FilingKind; id: string },
): FilingRejections {
  const key = keyOf(target.kind, target.id);
  const list = [...(rejections[key] ?? []), taskText].slice(-MAX_REJECTIONS_PER_TARGET);
  return { ...rejections, [key]: list };
}
