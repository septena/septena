# 0089. Accept agent work with one-tap confirmation outside the app

- Status: accepted
- Date: 2026-12-07
- Deciders: mz
- Amends: [ADR 0044](0044-review-is-one-place.md) (taking an item out of Review),
  [ADR 0050](0050-septena-publishes-its-agent-contract.md) (the agent contract)

## Context

The list belongs to the person, not the agent. `human_accepts` in `TaskStore.agentRefusal` exists so an agent never treats a person's list as its own and never decides unilaterally that a task is done.

The rule is about recording human intent, not forcing automation ceremony or making the person click a checkbox by hand inside the app. When a person tells their assistant in chat that a task is done, it is done; Septena only needs a verifiable record of that decision without forcing the person to open the app and hunt for the checkbox.

## Decision

Keep `human_accepts` enforced on the server so an agent cannot treat the list as its own: bare `tasks_complete` (and `done`, `cancelled`, or delete) from an agent actor still refuses with `human_accepts`. Never accept an agent-supplied override flag such as `force` or `user_confirmed`, because a prompt-injected agent can set any tool parameter.

Save the person's decision from wherever they approve through one-tap human confirmation outside the app, backed by one server primitive: a short-lived, single-use confirmation token hashed at rest (15-minute TTL, bound to `userId`, `taskId`, `rev`, and `action` `complete` or `cancel`):

1. **Push notification action:** An agent calls `tasks_request_accept` with `taskId`, `action`, and a short summary. The server sends an actionable notification (**Accept** and **Send back**) to the person's devices (iPhone, iPad, Mac, Watch, and Android, extending `#539`).
2. **Signed confirmation page:** `tasks_request_accept` returns a confirmation URL. `GET` displays the task title, the agent summary, and one **Accept** button; `GET` never mutates state so link previews cannot trigger acceptance. `POST` requires the person's signed-in session (or opens the native app's one-tap sheet via universal link).
3. **MCP URL-mode elicitation:** When the connected MCP client advertises URL-mode elicitation, the server returns the same confirmation URL as an elicitation so the chat client renders an inline confirmation prompt while approval still flows directly between the person and Septena's server.

Every confirmation records `acceptedVia` (`app`, `notification`, or `confirm_link`) and a timestamp in the task log, completes or cancels the task (spawning the next occurrence when repeating), clears `needs_verify`, and keeps standard Undo.

Documentation and marketing across `/ai`, `/security`, `/agents`, `/help`, and connector documentation lead with ownership and intent (*"It is your list, not the agent's; when you say it is done, Septena records your decision"*), never framing the rule as bureaucracy or mandatory checkbox clicking.

## Consequences

- When the person says a task is done, Septena records their decision in one tap from chat or a notification without making them open the app to click a checkbox.
- Agents stay strictly separated from the list's final judgment: they work tasks, ask, and request confirmation, never deciding completion on their own.
- Docs and marketing reflect the product's intent thesis (*"Your list, your call"*) across `/ai`, `/security`, `/agents`, `/help`, and connector reviews.
- Requires a backend token store, `tasks_request_accept`, the `GET`/`POST` confirmation route, MCP elicitation support, actionable notification handlers on Apple and Android clients, and updated agent specs and site documentation.

## Links

[ADR 0044](0044-review-is-one-place.md), [ADR 0046](0046-agent-work-is-a-review-group.md), [ADR 0050](0050-septena-publishes-its-agent-contract.md), `docs/REVIEW_SPEC.md`, `docs/agent-spec/spec.src.md`, `#539`, `#586`.
