import { z } from "zod";
import { ENTITY_LIMITS } from "../generated/registries.js";
import { QUESTION_KIND } from "./agentOutcomes.js";

// Structured agent questions on a conversation turn (ADR 0071,
// docs/AGENT_QUESTIONS_SPEC.md §1). A provider turn carries `questions`, a
// user turn carries `answers`. The server writes the legacy `question`,
// `options`, `chosen` and `otherText` from them, so a client or an agent that
// reads only the legacy fields still works.

/// "Other" is the client's own row. An agent never sends it.
function isOtherLabel(label: string): boolean {
  return /^other\s*(…|\.\.\.)?$/i.test(label.trim());
}

export const zTurnQuestionOption = z.object({
  label: z.string().trim().min(1).max(ENTITY_LIMITS.turnOptionLabelMax),
  description: z.string().max(ENTITY_LIMITS.turnOptionDescriptionMax).nullable().optional(),
  recommended: z.boolean().nullable().optional(),
}).strict();

const questionShape = z.object({
  header: z.string().trim().min(1).max(ENTITY_LIMITS.turnHeaderMax),
  question: z.string().trim().min(1).max(ENTITY_LIMITS.turnQuestionMax),
  multiSelect: z.boolean().nullable().optional(),
  options: z.array(zTurnQuestionOption)
    .min(ENTITY_LIMITS.turnQuestionMinOptions)
    .max(ENTITY_LIMITS.turnQuestionMaxOptions),
}).strict();

function refineQuestion(q: z.infer<typeof questionShape>, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  q.options.forEach((o, i) => {
    const key = o.label.trim().toLowerCase();
    if (seen.has(key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options", i, "label"], message: `label "${o.label}" is used twice in this question` });
    }
    seen.add(key);
    if (isOtherLabel(o.label)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options", i, "label"], message: `label "Other" is not allowed: the client adds Other` });
    }
  });
  if (q.options.filter((o) => o.recommended === true).length > 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "at most one option in a question is recommended" });
  }
}

/// A question as the store keeps it and every client reads it.
export const zTurnQuestion = questionShape.superRefine(refineQuestion);
export const zTurnQuestions = z.array(zTurnQuestion).min(1).max(ENTITY_LIMITS.turnMaxQuestions);

/// A question kind: the type of decision, never a person or a company
/// (docs/AGENT_QUESTIONS_SPEC.md §8).
export const zQuestionKind = z.string().regex(QUESTION_KIND, "expected 1 to 40 characters of a-z, 0-9 and -");
/// A question as an agent asks it. The connector takes `kind` off and gives
/// it to the store next to the turn, so no client ever gets the field.
export const zAskedQuestions = z.array(questionShape.extend({ kind: zQuestionKind.nullable().optional() }).superRefine(refineQuestion))
  .min(1).max(ENTITY_LIMITS.turnMaxQuestions);
export type AskedQuestion = z.infer<typeof zAskedQuestions>[number];

export const zTurnAnswer = z.object({
  chosen: z.array(z.string().trim().min(1).max(ENTITY_LIMITS.turnOptionLabelMax))
    .max(ENTITY_LIMITS.turnQuestionMaxOptions).nullable().optional(),
  otherText: z.string().max(ENTITY_LIMITS.turnOtherTextMax).nullable().optional(),
}).strict().refine(
  (a) => (a.chosen?.length ?? 0) > 0 || !!a.otherText?.trim(),
  "each answer has at least one chosen label or an otherText",
);

export const zTurnAnswers = z.array(zTurnAnswer).min(1).max(ENTITY_LIMITS.turnMaxQuestions);

export type TurnQuestion = z.infer<typeof zTurnQuestion>;
export type TurnAnswer = z.infer<typeof zTurnAnswer>;

/// The fields of a turn these rules read.
export interface QuestionTurnFields {
  role: string;
  question?: string | null;
  options?: string[] | null;
  questions?: TurnQuestion[] | null;
  answers?: TurnAnswer[] | null;
  inReplyTo?: number | null;
}

/// The rules between a turn's own fields (no other turn needed). Returns the
/// issues as [path, message] pairs. Shared by the push schema and the MCP
/// tool's argument schema.
export function turnQuestionIssues(t: QuestionTurnFields): Array<[string, string]> {
  const issues: Array<[string, string]> = [];
  if (t.questions != null) {
    if (t.role !== "provider") issues.push(["questions", "questions is only on a provider turn"]);
    if (t.question != null || t.options != null) {
      issues.push(["questions", "a provider turn has questions or the legacy question with options, never both"]);
    }
  }
  if (t.answers != null) {
    if (t.role !== "user") issues.push(["answers", "answers is only on a user turn"]);
    if (t.inReplyTo == null) issues.push(["inReplyTo", "answers needs inReplyTo: the seq of the turn it answers"]);
  }
  return issues;
}

/// Adds `turnQuestionIssues` to a zod refinement.
export function refineTurnQuestions(t: QuestionTurnFields, ctx: z.RefinementCtx): void {
  for (const [path, message] of turnQuestionIssues(t)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
}

/// The questions a provider turn asks: its `questions`, or its legacy
/// `question` and `options` as one single-select question. Null when the
/// turn asks nothing.
export function askedQuestions(asked: { role?: unknown; question?: unknown; options?: unknown; questions?: unknown }): TurnQuestion[] | null {
  if (asked.role !== "provider") return null;
  if (Array.isArray(asked.questions) && asked.questions.length > 0) return asked.questions as TurnQuestion[];
  if (Array.isArray(asked.options) && asked.options.length > 0) {
    return [{
      header: "",
      question: typeof asked.question === "string" ? asked.question : "",
      multiSelect: false,
      options: (asked.options as unknown[]).filter((o): o is string => typeof o === "string").map((label) => ({ label })),
    }];
  }
  return null;
}

/// Checks `answers` against the questions of the turn they answer. Returns a
/// message that names the field, or null when the answers fit.
export function answersIssue(answers: TurnAnswer[], questions: TurnQuestion[] | null): string | null {
  if (!questions) return "answers: the turn in inReplyTo asks no question";
  if (answers.length !== questions.length) {
    return `answers: ${answers.length} answer(s) for ${questions.length} question(s); send one answer for each question, in order`;
  }
  for (let i = 0; i < answers.length; i++) {
    const a = answers[i];
    const q = questions[i];
    const labels = new Set(q.options.map((o) => o.label));
    const chosen = a.chosen ?? [];
    for (const label of chosen) {
      if (!labels.has(label)) return `answers.${i}.chosen: "${label}" is not an option of question ${i + 1}`;
    }
    if (new Set(chosen).size !== chosen.length) return `answers.${i}.chosen: a label is chosen twice`;
    if (!q.multiSelect && chosen.length > 1) {
      return `answers.${i}.chosen: question ${i + 1} is single-select; choose exactly one label`;
    }
  }
  return null;
}

/// The legacy fields the server writes for a provider turn with `questions`
/// (spec §1).
export function legacyAsk(questions: TurnQuestion[]): { question: string; options: string[] } {
  const first = questions[0];
  const more = questions.length - 1;
  return {
    question: more > 0 ? `${first.question} (+${more} more)` : first.question,
    options: first.options.map((o) => o.label),
  };
}

/// The legacy fields the server writes for a user turn with `answers`: the
/// first answer's labels joined by ", " and its otherText.
export function legacyAnswer(answers: TurnAnswer[]): { chosen: string | null; otherText: string | null } {
  const first = answers[0];
  const chosen = (first.chosen ?? []).join(", ");
  const other = first.otherText?.trim() ? first.otherText : null;
  return { chosen: chosen || null, otherText: other };
}

/// A zod failure as one refusal line: `questions.0.header: ...; ...`.
export function zodMessage(field: string, error: z.ZodError): string {
  return error.issues.slice(0, 5).map((i) => `${[field, ...i.path].join(".")}: ${i.message}`).join("; ");
}
