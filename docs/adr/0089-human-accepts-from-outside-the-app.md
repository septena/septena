# 0089. Accept agent work with one-tap confirmation outside the app

- Status: accepted
- Date: 2026-12-07
- Deciders: mz
- Amends: [ADR 0044](0044-review-is-one-place.md) (taking an item out of Review),
  [ADR 0050](0050-septena-publishes-its-agent-contract.md) (the agent contract)

## Context

`TaskStore.agentRefusal` blocks every agent actor from completing, cancelling, or deleting an agent-worked task (`human_accepts`). That server rule stops an autonomous or prompt-injected agent from silently closing its own work.

Today, accepting a task in Review requires opening Septena and tapping Accept in the app. When a person already reviewed the result in chat with their agent and asked the agent to close the task, the server refuses and forces the person to open the app and find the checkbox.

## Decision

Keep `human_accepts` enforced on the server: bare `tasks_complete` (and `done`, `cancelled`, or delete) from an agent actor still refuses with `human_accepts`. Never accept an agent-supplied override flag such as `force` or `user_confirmed`, because a prompt-injected agent can set any tool parameter.

Add one-tap human confirmation outside the app through three channels backed by one server primitive: a short-lived, single-use confirmation token hashed at rest (15-minute TTL, bound to `userId`, `taskId`, `rev`, and `action` `complete` or `cancel`):

1. **Push notification action:** An agent calls `tasks_request_accept` with `taskId`, `action`, and a short summary. The server sends an actionable notification (**Accept** and **Send back**) to the person's devices (iPhone, iPad, Mac, Watch, and Android, extending `#539`).
2. **Signed confirmation page:** `tasks_request_accept` returns a confirmation URL. `GET` displays the task title, the agent summary, and one **Accept** button; `GET` never mutates state so link previews cannot trigger acceptance. `POST` requires the person's signed-in session (or opens the native app's one-tap sheet via universal link).
3. **MCP URL-mode elicitation:** When the connected MCP client advertises URL-mode elicitation, the server returns the same confirmation URL as an elicitation so the chat client renders an inline confirmation prompt while approval still flows directly between the person and Septena's server.

Every confirmation records `acceptedVia` (`app`, `notification`, or `confirm_link`) in the task log, completes or cancels the task (spawning the next occurrence when repeating), clears `needs_verify`, and keeps standard Undo.

## Consequences

- A person can close a Review task from a chat thread or a notification in one tap without hunting for the checkbox inside the app.
- The server guarantee (*"Agents do the work. You call it done."*) stays true across `/ai`, `/security`, `spec.md`, and connector directory reviews.
- Requires a backend token store, `tasks_request_accept`, the `GET`/`POST` confirmation route, MCP elicitation support, actionable notification handlers on Apple and Android clients, and updated agent specs and site documentation.

## Links

[ADR 0044](0044-review-is-one-place.md), [ADR 0046](0046-agent-work-is-a-review-group.md), [ADR 0050](0050-septena-publishes-its-agent-contract.md), `docs/REVIEW_SPEC.md`, `docs/agent-spec/spec.src.md`, `#539`, `#586`.
