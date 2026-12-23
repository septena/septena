# 0071. Agent questions work like Claude's: structured questions and an Answer page

- Status: accepted (2026-11-30); amended by [ADR 0097](0097-act-on-the-reversible-ask-for-the-rest.md)
- Date: 2026-11-30
- Deciders: mz (agent proposed the details, marked *(default)* in the spec)
- Amends: [AGENT_PROMPT_SPEC.md](../AGENT_PROMPT_SPEC.md) (the open question),
  [ADR 0029](0029-one-task-page-two-depths.md) (the task page depths),
  [REVIEW_SPEC.md](../REVIEW_SPEC.md) (opening a Question)
- Spec: [AGENT_QUESTIONS_SPEC.md](../AGENT_QUESTIONS_SPEC.md)

## Context

An agent asks the person a question with a provider turn: one `question` and
a list of plain-text `options`. On 2026-11-30 mz opened a task from Review ▸
Questions and found the generic task editor. Its toolbar had Save and Do (a
play button that starts focus on the task). Neither one answers the agent.
mz called this "our most delicate and important ux" and asked for it to work
like the questions Claude asks in Claude Code: a short header, the question,
2 to 4 options that each have a label and a one-line description, a
Recommended mark, multi-select where it fits, several questions at once, and
a free-text "Other".

The data cannot carry this. An option is a string, a turn has one question,
and an answer is one `chosen` string or one `otherText`.

## Decision

mz decided (2026-11-30):

1. **Answer page.** A task with an open question opens at the `review` depth
   (the depth that a Finished work task already uses). The question comes
   first. The page has no edit rows and no Do or Save button. Answering is
   the only commit. Edit Task is in the page's ••• menu.
2. **Full parity with Claude's questions.** A provider turn can carry
   `questions`: 1 to 4 questions. Each question has a `header` (a short chip),
   the `question` text, `multiSelect`, and 2 to 4 `options`. Each option has a
   `label`, an optional `description` and an optional `recommended` mark (at
   most one for each question). Every question also offers "Other", which the
   client draws and the agent does not send.
3. **A tap sends, and Undo takes it back.** With one single-select question,
   a tap on an option is the answer. The client holds the answer for a short
   undo window and then writes it. Several questions or a multi-select
   question end with a Submit step that shows every answer.

The change is additive. The legacy `question` and `options` fields stay. The
server fills them from the first question, so an older client still shows the
question and its options and can still answer it. A user turn carries
`answers`, one for each question. The server also fills the legacy `chosen`
and `otherText` from the first answer, so an agent that reads only `chosen`
still works.

## Consequences

- The `turns` table gets two JSON columns, `questions` and `answers`. Every
  client decodes them and ignores them when absent. Agent spec v0 documents
  the fields under "Changes".
- An agent that sends only `question` and `options` still works. Clients draw
  that turn as one question with label-only options.
- The answer reaches the agent only after the undo window. When the person
  leaves the page or the app, the client writes the held answer at once. The
  Review lists count a held answer as written from the tap, so the row does
  not wait for the write (#1772).
- The Do button is not shown on the Answer page. Do is for work the person
  does, not for a question an agent asks.
