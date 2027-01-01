"use client";

// The question card (docs/AGENT_QUESTIONS_SPEC.md §3, §4): one card for the
// turn with the open question. It replaces the old option pills.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { answerText, isAnswered, tapAnswers, turnQuestions } from "@/lib/agentQuestions";
import { taskPageBlockText } from "@/lib/taskPage";
import type { AgentAnswer, TurnRow } from "@/lib/types";
import { CodeRichText } from "./CodeText";

const OTHER_PROMPT = SURFACES_CATALOG.prompts.text.find((p) => p.id === "conversationOther");
const MAX_NUMBERED = 4;

export interface QuestionCardProps {
  turn: TurnRow;
  lang: string;
  /** "2 hours ago", or null when the turn has no usable stamp. */
  age: string | null;
  /** The answer held for the undo window, when it answers this turn. */
  held: AgentAnswer[] | null;
  /** Takes focus on mount (the Answer page), so the digit keys work at once. */
  autoFocus?: boolean;
  /** `hold`: a one-tap answer that waits for Undo; otherwise it is written at once (Submit). */
  onAnswer: (answers: AgentAnswer[], hold: boolean) => void;
}

export function QuestionCard({ turn, lang, age, held, autoFocus = false, onAnswer }: QuestionCardProps) {
  const questions = useMemo(() => turnQuestions(turn), [turn]);
  const oneTap = tapAnswers(questions);
  const count = questions.length;
  const [step, setStep] = useState(0); // 0..count-1: a question; count: the Submit step.
  const [picks, setPicks] = useState<AgentAnswer[]>(() => questions.map(() => ({ chosen: [] })));
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherDraft, setOtherDraft] = useState("");
  const cardRef = useRef<HTMLDivElement | null>(null);
  const otherRef = useRef<HTMLTextAreaElement | null>(null);

  // A new question turn starts over.
  useEffect(() => {
    setStep(0);
    setPicks(questions.map(() => ({ chosen: [] })));
    setOtherOpen(false);
    setOtherDraft("");
  }, [turn.seq, questions]);

  useEffect(() => {
    if (autoFocus) cardRef.current?.focus({ preventScroll: true });
  }, [autoFocus, turn.seq]);

  useEffect(() => {
    if (otherOpen) otherRef.current?.focus();
  }, [otherOpen]);

  if (count === 0) return null;

  const kicker = taskPageBlockText("conversation", "askKicker", lang);
  const recommended = taskPageBlockText("conversation", "recommendedLabel", lang);
  const submitTitle = taskPageBlockText("conversation", "submitTitle", lang);
  const otherTitle = OTHER_PROMPT ? registryText(OTHER_PROMPT.title, lang) : "Other…";
  const otherPlaceholder = OTHER_PROMPT ? registryText(OTHER_PROMPT.placeholder, lang) : "";
  const otherConfirm = OTHER_PROMPT ? registryText(OTHER_PROMPT.confirmTitle, lang) : "Send";
  const cancelTitle = registryText("Cancel", lang);
  const isHeld = held !== null;
  const allAnswered = picks.every((p) => isAnswered(p));
  const onSubmitStep = step >= count;
  const current = onSubmitStep ? null : questions[step];

  /** The next question with no answer after `from`, or the Submit step. */
  const nextStep = (from: number, next: AgentAnswer[]) => {
    for (let i = from + 1; i < count; i++) if (!isAnswered(next[i])) return i;
    for (let i = 0; i <= from; i++) if (!isAnswered(next[i])) return i;
    return count;
  };

  const setAnswer = (index: number, answer: AgentAnswer, advance: boolean) => {
    const next = picks.map((p, i) => (i === index ? answer : p));
    setPicks(next);
    setOtherOpen(false);
    setOtherDraft("");
    if (advance) setStep(nextStep(index, next));
  };

  const pick = (label: string) => {
    if (isHeld || !current) return;
    if (oneTap) {
      // One single-select question: the tap is the answer (spec §4).
      onAnswer([{ chosen: [label] }], true);
      return;
    }
    if (current.multiSelect) {
      const had = picks[step].chosen.includes(label);
      const chosen = had ? picks[step].chosen.filter((l) => l !== label) : [...picks[step].chosen, label];
      // Keep the options' order, whatever the tap order was.
      const ordered = current.options.map((o) => o.label).filter((l) => chosen.includes(l));
      setAnswer(step, { chosen: ordered }, false);
      return;
    }
    setAnswer(step, { chosen: [label] }, true);
  };

  const confirmOther = () => {
    const text = otherDraft.trim();
    if (!text || isHeld) return;
    if (oneTap) {
      onAnswer([{ chosen: [], otherText: text }], true);
      setOtherOpen(false);
      setOtherDraft("");
      return;
    }
    setAnswer(step, { chosen: [], otherText: text }, true);
  };

  const submit = () => {
    if (!allAnswered || isHeld) return;
    onAnswer(picks, false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== cardRef.current || e.metaKey || e.ctrlKey || e.altKey || isHeld) return;
    if (current && /^[1-9]$/.test(e.key)) {
      const index = Number(e.key) - 1;
      if (index < Math.min(current.options.length, MAX_NUMBERED)) {
        e.preventDefault();
        pick(current.options[index].label);
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (onSubmitStep) submit();
      else if (current && isAnswered(picks[step])) setStep(nextStep(step, picks));
    }
  };

  const heldLabels = held?.[0]?.chosen ?? [];

  return (
    <div
      ref={cardRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-question-card=""
      className="space-y-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--bg-elevated)] p-3 outline-none focus-visible:border-[var(--accent)]"
    >
      <p className="text-[11px] text-[var(--text-muted)]">
        {kicker}
        {age ? ` · ${age}` : ""}
      </p>

      {count > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {questions.map((q, i) => (
            <button
              key={i}
              type="button"
              disabled={isHeld}
              onClick={() => {
                setOtherOpen(false);
                setStep(i);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                step === i
                  ? "bg-[var(--accent)]"
                  : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
              style={step === i ? { color: "var(--accent-check)" } : undefined}
            >
              {isAnswered(picks[i]) && <Check className="h-3 w-3" />}
              {q.header || `${i + 1}`}
            </button>
          ))}
          <button
            type="button"
            disabled={!allAnswered || isHeld}
            onClick={() => setStep(count)}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium disabled:opacity-40 ${
              onSubmitStep
                ? "bg-[var(--accent)]"
                : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
            style={onSubmitStep ? { color: "var(--accent-check)" } : undefined}
          >
            {submitTitle}
          </button>
        </div>
      )}

      {current && (
        <>
          {current.question && (
            <CodeRichText
              text={current.question}
              lang={lang}
              className="text-[15px] font-medium whitespace-pre-wrap text-[var(--text-primary)] select-text"
            />
          )}

          <div className="space-y-1.5" role={current.multiSelect ? "group" : "radiogroup"}>
            {current.options.map((option, i) => {
              const picked = isHeld ? heldLabels.includes(option.label) : picks[step].chosen.includes(option.label);
              return (
                <button
                  key={option.label}
                  type="button"
                  disabled={isHeld}
                  role={current.multiSelect ? "checkbox" : "radio"}
                  aria-checked={picked}
                  onClick={() => pick(option.label)}
                  className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                    picked
                      ? "border-[var(--accent)] bg-[var(--bg-selected)]"
                      : "border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                  } ${isHeld && !picked ? "opacity-50" : ""}`}
                >
                  {i < MAX_NUMBERED && (
                    <span className="font-mono-tabular mt-0.5 w-3 shrink-0 text-[11px] text-[var(--text-muted)]">{i + 1}</span>
                  )}
                  {current.multiSelect && (
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        picked ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--checkbox-stroke)]"
                      }`}
                      style={picked ? { color: "var(--accent-check)" } : undefined}
                    >
                      {picked && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-primary)]">
                      {option.label}
                      {option.recommended && (
                        <span className="rounded-full bg-[var(--accent)]/15 px-1.5 py-px text-[10px] font-medium text-[var(--accent)]">
                          {recommended}
                        </span>
                      )}
                    </span>
                    {option.description && (
                      <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">{option.description}</span>
                    )}
                  </span>
                  {!current.multiSelect && picked && <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />}
                </button>
              );
            })}

            {otherOpen ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  confirmOther();
                }}
                className="space-y-1.5 rounded-lg border border-[var(--accent)] p-2"
              >
                <textarea
                  ref={otherRef}
                  value={otherDraft}
                  onChange={(e) => setOtherDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      confirmOther();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setOtherOpen(false);
                      cardRef.current?.focus();
                    }
                  }}
                  rows={3}
                  placeholder={otherPlaceholder}
                  className="max-h-40 w-full resize-y bg-transparent text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
                <div className="flex justify-end gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setOtherOpen(false);
                      cardRef.current?.focus();
                    }}
                    className="rounded-md px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    {cancelTitle}
                  </button>
                  <button
                    type="submit"
                    disabled={!otherDraft.trim()}
                    className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-medium disabled:opacity-40"
                    style={{ color: "var(--accent-check)" }}
                  >
                    {otherConfirm}
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                disabled={isHeld}
                onClick={() => {
                  setOtherDraft(picks[step].otherText ?? "");
                  setOtherOpen(true);
                }}
                className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-sm ${
                  picks[step].otherText
                    ? "border-[var(--accent)] bg-[var(--bg-selected)] text-[var(--text-primary)]"
                    : "border-dashed border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                } ${isHeld ? "opacity-50" : ""}`}
              >
                <span className="min-w-0 flex-1">
                  {otherTitle}
                  {picks[step].otherText && (
                    <span className="mt-0.5 block text-xs whitespace-pre-wrap text-[var(--text-secondary)]">
                      {picks[step].otherText}
                    </span>
                  )}
                </span>
              </button>
            )}
          </div>

          {current.multiSelect && !isHeld && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={!isAnswered(picks[step])}
                onClick={() => setStep(nextStep(step, picks))}
                className="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-medium disabled:opacity-40"
                style={{ color: "var(--accent-check)" }}
              >
                {nextStep(step, picks) >= count ? submitTitle : questions[nextStep(step, picks)].header || submitTitle} →
              </button>
            </div>
          )}
        </>
      )}

      {onSubmitStep && (
        <div className="space-y-2">
          <dl className="space-y-1.5 text-sm">
            {questions.map((q, i) => (
              <div key={i} className="flex gap-2">
                <dt className="w-24 shrink-0 truncate text-[var(--text-muted)]">{q.header || q.question}</dt>
                <dd className="min-w-0 flex-1 whitespace-pre-wrap text-[var(--text-primary)]">{answerText(picks[i])}</dd>
              </div>
            ))}
          </dl>
          <div className="flex justify-end gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                // Cancel keeps the picks and goes back to the first question.
                setStep(0);
                cardRef.current?.focus();
              }}
              className="rounded-md px-3 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {cancelTitle}
            </button>
            <button
              type="button"
              disabled={!allAnswered}
              onClick={submit}
              className="rounded-md bg-[var(--accent)] px-3 py-1 font-medium disabled:opacity-40"
              style={{ color: "var(--accent-check)" }}
            >
              {submitTitle}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
