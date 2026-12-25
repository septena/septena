# Agent questions: spec

**Status:** accepted 2026-11-30 ([ADR 0071](adr/0071-agent-questions-like-claude.md)).
Amends [AGENT_PROMPT_SPEC.md](AGENT_PROMPT_SPEC.md) for the open question and
[REVIEW_SPEC.md](REVIEW_SPEC.md) for opening a Question. Details the agent
proposed are marked *(default)*.

Model: the questions Claude asks in Claude Code. Each question has a short
header chip and 2 to 4 options. Each option has a label and a one-line
description, and the first option can be marked Recommended when a fact
makes it better (ADR 0097: never for a question of taste). The person can
also choose "Other" and type an answer. Several questions come as one set,
and the person submits them together.

## 1. Data

### Provider turn: `questions`

A provider turn can carry `questions`, a list of 1 to 4 questions.

| Field | Type | Rule |
|---|---|---|
| `header` | text | Required. At most 12 characters. The chip above the question ("Auth method"). |
| `question` | text | Required. At most `turnQuestionMax`. Ends with a question mark *(default: not enforced)*. |
| `multiSelect` | boolean | Optional, false by default. True: the person can pick more than one option. |
| `kind` | text | Optional, only from an agent over MCP. A short stable name for the type of decision (§8): at most 40 characters, `[a-z0-9-]`. The store keeps it next to the turn, so no client gets it. |
| `options` | list | Required. 2 to 4 items. |
| `options[].label` | text | Required. At most 80 characters. Unique inside the question. Never "Other": the client adds Other. |
| `options[].description` | text | Optional. At most 300 characters. One line that says what the choice means or costs. |
| `options[].recommended` | boolean | Optional. At most one option in a question. The client shows a "Recommended" mark on it. Agents set it only when a fact makes the option better, never for a question of taste (ADR 0097). |

The server checks these rules and refuses a turn that breaks them
(`invalid_input`, with the field in the message). A provider turn has either
`questions` or the legacy `question` with `options`, never both. When a turn
has `questions`, the server writes the legacy fields too:

- `question` = the first question's text. When there are several questions,
  the text is `"{first question} (+{n} more)"` *(default)*.
- `options` = the first question's labels.

An older client then still shows the first question and can answer it.

### User turn: `answers`

A user turn that answers a turn with `questions` carries `answers`, one for
each question, in the same order. It carries `inReplyTo` as before.

| Field | Type | Rule |
|---|---|---|
| `answers[].chosen` | list of text | The picked labels. Exactly one for a single-select question; one or more for multi-select. Empty when the person typed Other instead. |
| `answers[].otherText` | text | Optional. What the person typed in Other. At most `turnOtherTextMax`. |

Each answer has at least one `chosen` label or an `otherText`. A label must be
one of that question's labels. The server writes the legacy fields from the
first answer: `chosen` = its labels joined by ", ", `otherText` = its
`otherText`.

A legacy answer (only `chosen` or `otherText`) to a turn with `questions`
stays valid: an older client sends it. It answers the first question. The
agent reads it as before.

### Legacy turns

A provider turn with `question` and `options` and no `questions` is shown as
one single-select question with no header and label-only options. Its answer
is a legacy user turn (`chosen` or `otherText`), as today. Agents can go on
sending the legacy shape.

### Storage and sync

- `turns` gets the columns `questions` and `answers`, JSON text, null when
  absent. `registry/entities.json` lists them in `turnFields`.
- Every client decodes both fields and ignores them when absent. An older
  client ignores them when present.
- The core (`core/crates/septena-core/src/convo.rs`) keeps the rule for an
  open question: the last turn is a provider turn with options and no answer
  yet. The legacy `options` that the server writes keep this rule true for
  turns with `questions`.

## 2. The Answer page

A task whose conversation has an open question opens at the `review` depth of
the task page (ADR 0029), the same depth as Finished work.

- **Order:** the title, the list line ("Area › Project"), then the question
  card, then the notes, then the rest of the conversation, then Added by. At
  the `review` depth the conversation block comes right after the header
  (`surfaces.json` `taskPage.blocks`, `leadsAt: ["review"]`).
- **No edit chrome:** no edit rows, no Do button, no Save or Cancel. On iPad
  and Mac the inspector shows the same depth. The toolbar has a ••• menu with
  Edit Task, which opens the task at the `page` depth.
- **Do is hidden** on any task that has an open question or that waits in
  Review. Do starts work the person does. It never answers an agent.
- Edit Details… (the row menu) on a task with an open question opens the
  Answer page *(default)*. Edit Task in its ••• menu goes on to the editor.

## 3. The question card

One card for each turn with an open question. It replaces the old option
pills.

1. **Kicker:** "Your agent asks" and the age ("· 2 hours ago"), as today
   (`askKicker`).
2. **Progress** (only with 2 or more questions): one chip for each question,
   with its `header`, then a Submit chip. The current chip is filled. A
   question with an answer shows a check mark on its chip. A tap on a chip
   goes to that question.
3. **Header chip:** the question's `header`, small, in a tinted capsule.
   Shown only when there is one question and it has a header. With several
   questions the progress row holds the headers *(default)*.
4. **Question:** the full text, at task-title size, never cut.
5. **Options:** a vertical list. Each option is a full-width row:
   - Single-select: the label (body weight), the description under it in
     secondary ink, and a "Recommended" mark after the label when set.
   - Multi-select: the same, with a checkbox at the start of the row.
   - Mac and web number the rows (1, 2, 3, 4). On web the digit key picks
     that option and Return confirms while the card has focus. The Mac does
     not bind the digits: the list holds key focus, and a key without a
     modifier would take digits from every text field *(default)*.
6. **Other:** the last row, "Other…". A tap turns it in place into the
   multi-line field (`AgentReplyField`, prompt `conversationOther`). Its
   button confirms the typed text as the answer for this question.

## 4. Answering

- **One single-select question:** a tap on an option is the answer. The card
  shows the chosen option, and a toast says "Answered" with Undo. The client
  holds the answer for `rules.json` `answerUndoSeconds` (5) and then writes
  the user turn. Undo in that window drops the held answer, and the card
  opens again. The write waits because the server only appends turns: an
  answer that reached the agent could not be taken back. The lists do not
  wait: from the tap, a held answer counts as written in the Review list
  and the Today band (the task leaves Questions and shows under Queued), so
  the tap reads as saved at once. Undo puts the task back. The Apple sidebars
  (iPhone, iPad and Mac) count it the same way and recount when the hold
  changes (`septenaAnswerHoldChanged`).
- **Several questions, or a multi-select question:** on a single-select
  question a tap picks and moves on to the next question that has no
  answer. On a multi-select question a tap toggles and stays; a primary
  button moves on, titled with the next question's header or Submit. After the last
  question the card shows the Submit step: each header with its answer, and
  the buttons Submit (primary) and Cancel. Submit writes the user turn at
  once: this step is the review, so there is no undo window. Cancel keeps
  the picks and goes back to the first question.
- **The held answer is never lost.** When the page closes, the app goes to
  the background or the person opens another task, the client writes a held
  answer at once.
- **After the answer:** the card collapses into the conversation as the
  question and the answer. The task leaves Review ▸ Questions when the turn
  is written (the core rule). On iPhone the page stays open *(default)*.
- An answer stamps `touchedAt`, as today (fade spec §3).

## 5. Copy

New registry strings (`surfaces.json`, the `taskPage.conversation` block,
translated in every language):

- `recommendedLabel`: "Recommended"
- `submitTitle`: "Submit"
- `answeredToast`: "Answered"
- `otherLabel`: "Other…" (`prompts.text.conversationOther`, as today)

## 6. Agents

- MCP `tasks_thread_append`: the input schema documents `questions` and
  `answers`, and the tool description says to prefer `questions`.
- `backend/skill.md`, `TasksSkill.swift`, `skills/ask-the-person/SKILL.md`
  and `docs/agent-spec/spec.src.md` describe the new shape: 1 to 4
  questions, a header of at most 12 characters, 2 to 4 options, each with a
  label and a description, a recommended option first with
  `recommended: true` only when a fact makes it better (ADR 0097),
  `multiSelect` when choices combine, and no "Other"
  option.
- An agent reads `answers` when present, and the legacy `chosen` and
  `otherText` when absent.

## 7. Every platform

iPhone, iPad, Mac (AppKit), Android, Windows and web ship sections 2 to 4 in
the same change. Watch Review shows every question and submits the set together.
A multi-select or multi-question alert opens the form without quick choices.

## 8. A question the person always answers the same way stops *(ADR 0097)*

A Recommended mark is a default, and people take defaults. When the person
takes the recommended option for one kind of question again and again, the
question costs attention and decides nothing. The agent then acts and says so.
Every rule below is a *(default)*; mz can overrule it.

- **Kind.** A question can carry `kind`: a short stable key the agent picks
  for a type of decision (`file-meeting-task`, `book-venue`), at most 40
  characters, `[a-z0-9-]`. A question without `kind` is never counted.
- **Counts.** The store counts per connection and kind, over 90 days: asked,
  recommended taken, another option taken, Other typed, and acted-on changes
  the person undid. Counts only, no text (ADR 0063). The account's own agents
  read them; admin never does.
- **Streak.** A kind has a streak when its last 5 answers took the
  recommended option, with no Other and no undo in between.
- **Act.** For a kind with a streak, the agent does the recommended thing
  itself, when its access allows it (ADR 0096), and writes one provider turn:
  what it did, and that the person picked this the last 5 times. It never
  acts on a streak for an outward action, money or deletion: those always
  ask.
- **Reset.** An undo of such a change, or an answer other than the
  recommended one, sets the streak back to 0, and the agent asks again.
- **Where.** `tasks_orientation` and `tasks_claim` return `askStreaks`: the
  kinds with a streak for this connection. Storage, shapes and phases:
  `AGENT_SURFACE_SPEC.md`, "Outcomes" (ADR 0099, #1037).

