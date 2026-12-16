# Review is the decision inbox

Accepted 2026-12-15. This document owns the meaning of agent signals.
[Review](REVIEW_SPEC.md) owns layout and navigation.
[Agent questions](AGENT_QUESTIONS_SPEC.md) owns the form and wire format.
[Task rows](TASK_ROW_LANGUAGE_SPEC.md) owns the checkbox.

## What needs me?

Keep Review directly below Today by default, including when empty. Respect
the user's sidebar choices. Show the decision in the headline. Keep the task
title, agent, project and age available for context. Open the exact request
from the row or notification. A user must be able to leave without answering.

| Event | Where it goes | What resolves it |
| --- | --- | --- |
| Agent asks with options | Questions | Answer the whole set, stop the agent or close the task |
| Agent submits work for verification | Finished work | Accept, send back or close the task |
| Agent writes a note | Conversation | Open it to clear the dot |
| Agent claims work or waits | Status groups | The next state change |
| Agent proposes a task | Today inbox | Keep or dismiss |

Count distinct open tasks in the first two rows. Test the latest turn first.
A provider turn with options on a running or unclaimed task wins over a
handoff. Suppress questions while stopped. Exclude headings, deleted tasks
and closed tasks. Count a set of questions once. Sort questions newest first,
then handoffs newest first. Show the full count even for a limited page. Leave
the count blank at zero. Show the clear state even if other work continues.
Never age out a request, mark it complete on open or infer a decision from silence.

## Reading

Show a dot on an open, committed task outside Review when the last turn
comes from an agent and its sequence exceeds the last sequence read here.
A user reply acknowledges earlier turns. Store the highest provider sequence in the private conversation
as convoSeenSeq. Keep the local cursor for offline use. Taking the maximum prevents an old page from hiding a new
reply. A device without a receipt treats the latest agent reply as unread.
A claim, a handoff without a message and a sync alone never create a dot.
Opening the conversation clears the dot across devices after sync. The Review count
stays until the decision changes. Watch shows the queue directly.

## Acting

Bind an answer to the task and question sequence. Show the recommendation
without choosing for the user. Support labels, multiple choices and a typed
answer. Submit all questions together. Bind a handoff action to its
handoff time. Show the work before Accept. Keep Send back beside it.
Only a human can approve. Preserve attribution when an agent acts through a
confirmed human action.

Hold quick answers for the existing undo interval where supported. On
acknowledgment, advance to the next unresolved item in the original order.
New arrivals must never take focus or change the target of an action.
On failure preserve the draft and restore the row. On stale state refresh
the queue and require a fresh decision. Repeating an identical committed
action must not create another turn. Offline readers keep the last known
queue. Watch submits online and refreshes the list and count after a write.

## Notifications

The default is questions and handoffs. Respect each agent's override before
the account setting. Every comment, daily digest and off affect delivery
only. A notification never owns pending state. Denied permissions, a missed
push, a dismissed alert or opening a digest cannot resolve work.
Use the task and request identity to validate notification actions. Only
offer direct choices for a single question with one selection. Route complex
requests to the complete form. An obsolete notification must never answer a
replacement question. The app badge and queue come from synced state.

## Scope and history

A person must be able to find the original request, answer, actor, time and
outcome after the row leaves Review. Retain the conversation and task
history. A consolidated history needs stable links to these records, with
no second editable copy. Respect project membership and deletion.

Project and area questions need the same queue behavior. A suggestion that
does not block work stays outside the count. The proposed notes format in
[ADR 0048](adr/0048-decisions-and-questions-are-typed-log-entries.md) cannot
authorize an approval. A free-text marker alone must never create a decision
on another person's behalf.

## Coverage and release checks

The task queue, synced receipts and Apple alert path are distinct. The
combined Watch read opts in with `view=review&decisions=1`. Existing
integrations retain the separate review and questions views. Web, Android and desktop receive alerts on incremental sync. They skip
initial downloads and resets. The server checks the latest request and read
cursor before delivery. Only the latest alert per task survives, for at most
24 hours. An inactive client needs a sync before it can notify. Apple uses
push. Android schedules a network job while signed in. Android sets the
wake time. Desktop needs a running process and web needs an active browser
client. Watch acknowledges a displayed question online.

## Decision history and scoped requests

Review opens a newest-first timeline on every client. GET /v1/changes/decisions
uses the same session and device gates as change history. Page with the oldest
rev as before. Join answers to the provider sequence they name. Include each
answer in a batch and show acceptance and send-back transitions. The timeline
uses retained changes and live tasks. Deleted records leave the timeline.
Open the original task from a row except on Watch, which shows the summary.

For a private project or area, tasks_notes_log accepts kind=question with
two to four distinct options, or kind=decision for a nonblocking suggestion.
The store writes the dated log entry and a linked task in one transaction
after checking baseNoteRev. The returned taskId identifies the conversation.
Questions use the ordinary Review queue. Suggestions carry a note with no
options and do not increment the count. The task remains available for follow-up.
A marker is a reference only. The conversation holds the answer. No log text
authorizes work or changes the decision. Shared scopes reject linked requests
until members can see the same conversation.

Before release, check a note followed by a question, a reply while the page
is open, a stopped question, a question overlapping a handoff, a second
handoff after send-back, and an answer on a second device. Verify that a
failed write leaves the decision available, that a stale action cannot
resolve its successor, and that zero decisions is visible with work in flight.
