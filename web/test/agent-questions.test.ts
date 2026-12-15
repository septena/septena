// Agent questions like Claude's (ADR 0071, docs/AGENT_QUESTIONS_SPEC.md):
// reading a provider turn's questions, building the answer turn, holding a
// one-tap answer for Undo.

import assert from "node:assert/strict";
import test from "node:test";
import {
  AnswerHold,
  answerText,
  answerTurnInput,
  decodeQuestions,
  openQuestionTurn,
  quickQuestionOf,
  tapAnswers,
  turnAnswers,
  turnQuestions,
  turnsWithHeldAnswer,
} from "../src/lib/agentQuestions.ts";
import type { TurnRow } from "../src/lib/types.ts";

const base = { taskId: "t1", ts: "2026-11-30T10:00:00Z" };

const legacyTurn: TurnRow = {
  ...base, id: "t1:1", seq: 1, role: "provider", step: "decide",
  question: "Which day?", options: ["Monday", "Friday"],
};

const structured = [
  {
    header: "Auth method",
    question: "How should people sign in?",
    multiSelect: false,
    options: [
      { label: "Passkeys", description: "No passwords to leak.", recommended: true },
      { label: "Email link" },
    ],
  },
  {
    header: "Platforms",
    question: "Which clients first?",
    multiSelect: true,
    options: [{ label: "Web" }, { label: "Desktop" }, { label: "Phone" }],
  },
];

const structuredTurn: TurnRow = {
  ...base, id: "t1:2", seq: 2, role: "provider", step: "decide",
  question: "How should people sign in? (+1 more)", options: ["Passkeys", "Email link"],
  questions: structured,
};

test("a legacy turn reads as one single-select question with no header and label-only options", () => {
  assert.deepEqual(turnQuestions(legacyTurn), [
    { header: "", question: "Which day?", multiSelect: false, options: [{ label: "Monday" }, { label: "Friday" }] },
  ]);
  assert.equal(tapAnswers(turnQuestions(legacyTurn)), true);
});

test("a turn with no options asks nothing", () => {
  assert.deepEqual(turnQuestions({ question: "Note only", options: null }), []);
});

test("structured questions decode from an array and from JSON text", () => {
  assert.deepEqual(turnQuestions(structuredTurn), structured);
  assert.deepEqual(decodeQuestions(JSON.stringify(structured)), structured);
  assert.equal(tapAnswers(structured), false);
});

test("malformed questions fail closed to the legacy fields", () => {
  const bad = { ...structuredTurn, questions: [{ header: "x", question: "", multiSelect: false, options: [] }] };
  assert.equal(decodeQuestions(bad.questions), null);
  assert.equal(turnQuestions(bad)[0].question, structuredTurn.question);
  assert.equal(decodeQuestions("{not json"), null);
});

test("the open question is the newest provider turn with options, only when the core says one is open", () => {
  const answer: TurnRow = { ...base, id: "t1:3", seq: 3, role: "user", step: "decide", chosen: "Monday", inReplyTo: 1 };
  assert.equal(openQuestionTurn([legacyTurn, structuredTurn], true)?.seq, 2);
  assert.equal(openQuestionTurn([legacyTurn, structuredTurn, answer], false), null);
});

test("an answer to structured questions carries answers plus the legacy chosen and otherText", () => {
  const input = answerTurnInput(structuredTurn, [
    { chosen: ["Passkeys"] },
    { chosen: ["Web", "Phone"], otherText: "  " },
  ]);
  assert.deepEqual(input, {
    inReplyTo: 2,
    answers: [{ chosen: ["Passkeys"] }, { chosen: ["Web", "Phone"] }],
    chosen: "Passkeys",
  });
});

test("the legacy chosen joins the first answer's labels; Other fills otherText", () => {
  const multiFirst: TurnRow = { ...structuredTurn, questions: [structured[1]] };
  assert.equal(answerTurnInput(multiFirst, [{ chosen: ["Web", "Desktop"] }]).chosen, "Web, Desktop");
  assert.deepEqual(answerTurnInput(structuredTurn, [{ chosen: [], otherText: " Both " }, { chosen: ["Web"] }]), {
    inReplyTo: 2,
    answers: [{ chosen: [], otherText: "Both" }, { chosen: ["Web"] }],
    otherText: "Both",
  });
});

test("an answer to a legacy turn is a legacy user turn: chosen or otherText, no answers", () => {
  assert.deepEqual(answerTurnInput(legacyTurn, [{ chosen: ["Friday"] }]), { inReplyTo: 1, chosen: "Friday" });
  assert.deepEqual(answerTurnInput(legacyTurn, [{ chosen: [], otherText: "Neither" }]), { inReplyTo: 1, otherText: "Neither" });
});

test("the thread reads answers, and a legacy user turn as one answer", () => {
  assert.deepEqual(turnAnswers({ answers: [{ chosen: ["A", "B"] }], chosen: "A, B" }), [{ chosen: ["A", "B"] }]);
  assert.deepEqual(turnAnswers({ chosen: "Monday" }), [{ chosen: ["Monday"] }]);
  assert.deepEqual(turnAnswers({ otherText: "Later" }), [{ chosen: [], otherText: "Later" }]);
  assert.equal(answerText({ chosen: ["Web", "Phone"], otherText: "and the watch" }), "Web, Phone, and the watch");
});

test("a held answer is written after the window, once; Undo drops it; flush writes it at once", async () => {
  const written: string[] = [];
  const hold = new AnswerHold((h) => written.push(h.input.chosen ?? ""), 20);
  hold.hold({ taskId: "t1", input: { inReplyTo: 1, chosen: "Monday" } });
  assert.equal(written.length, 0);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(written, ["Monday"]);
  assert.equal(hold.flush(), false);

  hold.hold({ taskId: "t1", input: { inReplyTo: 1, chosen: "Friday" } });
  assert.equal(hold.undo(), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(written, ["Monday"]);

  hold.hold({ taskId: "t1", input: { inReplyTo: 1, chosen: "Tuesday" } });
  assert.equal(hold.flush(), true);
  assert.deepEqual(written, ["Monday", "Tuesday"]);
  // A second hold writes the first one before it starts its own window.
  hold.hold({ taskId: "t1", input: { inReplyTo: 1, chosen: "W" } });
  hold.hold({ taskId: "t2", input: { inReplyTo: 1, chosen: "X" } });
  assert.deepEqual(written, ["Monday", "Tuesday", "W"]);
  hold.undo();
});

test("quickQuestionOf reads the one single-select question a Review row answers in place", () => {
  const picked = quickQuestionOf([legacyTurn]);
  assert.equal(picked?.turn.seq, 1);
  assert.deepEqual(picked?.question.options.map((o) => o.label), ["Monday", "Friday"]);
  assert.equal(quickQuestionOf([]), null);
  const noOptions: TurnRow = { ...base, id: "t1:2", seq: 2, role: "provider", step: "decide", question: "Anything?" };
  assert.equal(quickQuestionOf([noOptions]), null);
});

test("turnsWithHeldAnswer counts a held answer as written for the lists", () => {
  const held = { taskId: "t1", input: { inReplyTo: 1, chosen: "Monday" } };
  const out = turnsWithHeldAnswer([legacyTurn], held, "2026-11-30T10:00:05Z");
  assert.equal(out.length, 2);
  assert.equal(out[1].role, "user");
  assert.equal(out[1].seq, 2);
  assert.equal(out[1].inReplyTo, 1);
  assert.equal(out[1].chosen, "Monday");
  // The stored turns stay as they were.
  assert.equal(turnsWithHeldAnswer([legacyTurn], held, "x")[0], legacyTurn);
  // An answer that no longer targets the last turn adds nothing.
  const moved: TurnRow = { ...base, id: "t1:2", seq: 2, role: "provider", step: "work", note: "Working" };
  const same = [legacyTurn, moved];
  assert.equal(turnsWithHeldAnswer(same, held, "x"), same);
  assert.deepEqual(turnsWithHeldAnswer([], held, "x"), []);
});
