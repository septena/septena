// Agent questions like Claude's (ADR 0071, docs/AGENT_QUESTIONS_SPEC.md).
// One place reads a provider turn's questions (structured or legacy), builds
// the user turn that answers them, and holds a tapped answer for the undo
// window before it is written.

import { z } from "zod";
import { DOMAIN_RULES, ENTITY_LIMITS } from "./generated/registries.ts";
import type { AgentAnswer, AgentQuestion, TurnRow } from "./types.ts";

const OptionSchema = z.object({
  label: z.string().min(1).max(ENTITY_LIMITS.turnOptionLabelMax),
  description: z.string().max(ENTITY_LIMITS.turnOptionDescriptionMax).nullish(),
  recommended: z.boolean().nullish(),
});

const QuestionSchema = z.object({
  header: z.string().max(ENTITY_LIMITS.turnHeaderMax).nullish(),
  question: z.string().min(1).max(ENTITY_LIMITS.turnQuestionMax),
  multiSelect: z.boolean().nullish(),
  options: z.array(OptionSchema).min(1).max(ENTITY_LIMITS.turnQuestionMaxOptions),
});

const AnswerSchema = z.object({
  chosen: z.array(z.string()).nullish(),
  otherText: z.string().nullish(),
});

/** A JSON column can arrive as text (the server stores JSON text) or already parsed. */
function parsedJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** The turn's `questions`, or null when absent or malformed (fail closed: the legacy fields still show). */
export function decodeQuestions(raw: unknown): AgentQuestion[] | null {
  const parsed = z.array(QuestionSchema).min(1).max(ENTITY_LIMITS.turnMaxQuestions).safeParse(parsedJson(raw));
  if (!parsed.success) return null;
  return parsed.data.map((q) => ({
    header: q.header ?? "",
    question: q.question,
    multiSelect: q.multiSelect === true,
    options: q.options.map((o) => ({
      label: o.label,
      ...(o.description ? { description: o.description } : {}),
      ...(o.recommended ? { recommended: true } : {}),
    })),
  }));
}

/** The turn's `answers`, or null when absent or malformed. */
export function decodeAnswers(raw: unknown): AgentAnswer[] | null {
  const parsed = z.array(AnswerSchema).min(1).safeParse(parsedJson(raw));
  if (!parsed.success) return null;
  return parsed.data.map((a) => ({
    chosen: a.chosen ?? [],
    ...(a.otherText ? { otherText: a.otherText } : {}),
  }));
}

/** True when the provider turn carries structured `questions` (not only the legacy fields). */
export function hasStructuredQuestions(turn: Pick<TurnRow, "questions">): boolean {
  return decodeQuestions(turn.questions) !== null;
}

/**
 * The questions a provider turn asks. A turn with `questions` returns them; a
 * legacy turn (`question` + `options`) is one single-select question with no
 * header and label-only options; a turn with no options asks nothing.
 */
export function turnQuestions(turn: Pick<TurnRow, "questions" | "question" | "options">): AgentQuestion[] {
  const structured = decodeQuestions(turn.questions);
  if (structured) return structured;
  const options = Array.isArray(turn.options) ? turn.options.filter((o) => typeof o === "string" && o.length > 0) : [];
  if (options.length === 0) return [];
  return [
    {
      header: "",
      question: turn.question ?? "",
      multiSelect: false,
      options: options.map((label) => ({ label })),
    },
  ];
}

/**
 * The provider turn with the open question, when the core says there is one
 * (`hasOpenProviderQuestion`): the newest provider turn with options.
 */
export function openQuestionTurn(turns: readonly TurnRow[], hasOpenQuestion: boolean): TurnRow | null {
  if (!hasOpenQuestion) return null;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.role === "provider" && turnQuestions(t).length > 0) return t;
  }
  return null;
}

/**
 * The one question a Questions row answers in place (REVIEW_SPEC §2.1): the newest
 * provider turn when it asks a single, single-select question with options. The
 * row's buttons and the row menu's answers both read it, so the two cannot drift.
 */
export function quickQuestionOf(
  turns: readonly TurnRow[],
): { turn: TurnRow; question: AgentQuestion } | null {
  let turn: TurnRow | null = null;
  for (const t of turns) {
    if (t.role === "provider" && (!turn || t.seq > turn.seq)) turn = t;
  }
  if (!turn) return null;
  const questions = turnQuestions(turn);
  const question = questions[0];
  if (questions.length !== 1 || question.multiSelect || question.options.length === 0) return null;
  return { turn, question };
}

/** An answer counts when it has a picked label or typed text. */
export function isAnswered(answer: AgentAnswer | null | undefined): answer is AgentAnswer {
  return Boolean(answer && (answer.chosen.length > 0 || (answer.otherText ?? "").trim().length > 0));
}

/** One answer as text: the picked labels joined by ", ", then the typed text. */
export function answerText(answer: AgentAnswer | null | undefined): string {
  if (!answer) return "";
  const parts = [...answer.chosen];
  const other = (answer.otherText ?? "").trim();
  if (other) parts.push(other);
  return parts.join(", ");
}

/** The fields of the user turn that answers `questionTurn`. */
export interface AnswerTurnInput {
  inReplyTo: number;
  answers?: AgentAnswer[];
  chosen?: string;
  otherText?: string;
}

/**
 * The user turn for `answers` (spec §1 "User turn"). A turn with `questions`
 * gets `answers` plus the legacy `chosen` (the first answer's labels joined by
 * ", ") and `otherText`, so an agent that reads only `chosen` still works. A
 * legacy turn gets only `chosen` or `otherText`, as before.
 */
export function answerTurnInput(questionTurn: Pick<TurnRow, "seq" | "questions">, answers: AgentAnswer[]): AnswerTurnInput {
  const cleaned = answers.map((a) => {
    const other = (a.otherText ?? "").trim();
    return { chosen: [...a.chosen], ...(other ? { otherText: other } : {}) };
  });
  const first = cleaned[0];
  const legacyChosen = first && first.chosen.length > 0 ? first.chosen.join(", ") : undefined;
  const legacyOther = first?.otherText;
  return {
    inReplyTo: questionTurn.seq,
    ...(hasStructuredQuestions(questionTurn) ? { answers: cleaned } : {}),
    ...(legacyChosen ? { chosen: legacyChosen } : {}),
    ...(legacyOther ? { otherText: legacyOther } : {}),
  };
}

/**
 * The answers a user turn carries, for the thread. A legacy user turn reads as
 * one answer from `chosen` and `otherText`.
 */
export function turnAnswers(turn: Pick<TurnRow, "answers" | "chosen" | "otherText">): AgentAnswer[] {
  const structured = decodeAnswers(turn.answers);
  if (structured) return structured;
  if (!turn.chosen && !turn.otherText) return [];
  return [{ chosen: turn.chosen ? [turn.chosen] : [], ...(turn.otherText ? { otherText: turn.otherText } : {}) }];
}

/**
 * True when one tap answers the whole turn (spec §4): one single-select
 * question. Such an answer waits `answerUndoSeconds` before it is written.
 */
export function tapAnswers(questions: readonly AgentQuestion[]): boolean {
  return questions.length === 1 && !questions[0].multiSelect;
}

/** How long a tapped answer waits for Undo (`rules.json` `answerUndoSeconds`). */
export const ANSWER_UNDO_MS = DOMAIN_RULES.answerUndoSeconds * 1000;

export interface HeldAnswer {
  taskId: string;
  input: AnswerTurnInput;
}

/**
 * The turns of a task as the Review lists read them while its tapped answer waits for Undo
 * (spec §4): the held answer counts as written, so the task leaves Questions at once. Only
 * the list state reads this. The held answer is still written after the window, and Undo
 * drops it. A held answer that no longer targets the last turn (the agent moved on) adds nothing.
 */
export function turnsWithHeldAnswer(turns: TurnRow[], held: HeldAnswer, now: string): TurnRow[] {
  const last = turns.length > 0 ? turns[turns.length - 1] : null;
  if (!last || last.seq !== held.input.inReplyTo) return turns;
  const seq = last.seq + 1;
  const turn: TurnRow = {
    id: `${held.taskId}:${seq}`,
    taskId: held.taskId,
    seq,
    role: "user",
    step: "decide",
    inReplyTo: held.input.inReplyTo,
    ...(held.input.chosen ? { chosen: held.input.chosen } : {}),
    ...(held.input.otherText ? { otherText: held.input.otherText } : {}),
    ...(held.input.answers ? { answers: held.input.answers } : {}),
    ts: now,
  };
  return [...turns, turn];
}

/**
 * Holds one tapped answer for the undo window (spec §4). `hold` starts the
 * window (a held answer already waiting is written first), `undo` drops it,
 * `flush` writes it at once (page change, unload, the tab hidden). The write
 * happens once at most.
 */
export class AnswerHold {
  private held: HeldAnswer | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<(held: HeldAnswer | null) => void>();

  private readonly write: (held: HeldAnswer) => void;
  private readonly delayMs: number;

  constructor(write: (held: HeldAnswer) => void, delayMs: number = ANSWER_UNDO_MS) {
    this.write = write;
    this.delayMs = delayMs;
  }

  current(): HeldAnswer | null {
    return this.held;
  }

  subscribe(fn: (held: HeldAnswer | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  hold(answer: HeldAnswer): void {
    this.flush();
    this.held = answer;
    this.timer = setTimeout(() => this.flush(), this.delayMs);
    this.emit();
  }

  /** Drops the held answer. True when there was one. */
  undo(): boolean {
    if (!this.held) return false;
    this.clearTimer();
    this.held = null;
    this.emit();
    return true;
  }

  /** Writes the held answer now. True when there was one. */
  flush(): boolean {
    const held = this.held;
    if (!held) return false;
    this.clearTimer();
    this.held = null;
    this.write(held);
    this.emit();
    return true;
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.held);
  }
}
