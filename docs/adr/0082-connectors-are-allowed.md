# 0082. Connectors are allowed; agents stay one way in

- Status: accepted (2026-12-05)
- Date: 2026-12-05
- Deciders: mz ("connectors are fine")
- Supersedes: [ADR 0038](0038-agents-are-the-integrations.md)
- Amends: [ADR 0033](0033-no-github-integration-issue-links-are-references.md)
  (the ban on a GitHub integration is lifted; issue links stay references),
  [ADR 0003](0003-external-links-run-server-side.md) (capture feeds are
  allowed again),
  [ADR 0051](0051-clients-in-other-apps-are-septena-surfaces.md) (source
  integrations are no longer banned; client rules stay)
- Extends: [ADR 0081](0081-open-standards-first.md)

## Context

ADR 0038 said Septena connects to no source: the user's agent reads Slack,
mail and issue trackers and proposes tasks. The reasons were upkeep (app
registrations, tokens, webhooks) and judgment (an agent decides what is a
task, a button does not).

ADR 0081 sets a wider goal: Septena is the best option for most people because
it works with the platforms they already use. Many people have no agent, and
a connector gives them the same result. A ban on connectors works against that
goal. It also leaves open questions such as #1347 (two-way sync with a user's
own CalDAV server) hanging on a rule that does not serve the product.

## Decision

1. **Septena may connect to other services.** A connector (a sync, a capture
   feed, a "send to Septena" action in another product) is judged like any
   feature: user value against upkeep. No connector is planned by this ADR;
   each one is an issue.
2. **Agents stay a way in.** The source prompts in
   `registry/source-prompts.json` stay. A person with an agent and a person
   with a connector get the same result.
3. **One set of safety rules for both.** A connector writes through the same
   store rules as an agent: the reference to the item it came from, the
   duplicate check, the memory of what the person turned down, and the Inbox
   where the person accepts (ADR 0039 expiry included).
4. **Prefer a standard.** Where a service speaks an open protocol (CalDAV,
   IMAP, iCalendar), the connector uses it (ADR 0081).

## Consequences

- #1347 (CalDAV client) is no longer blocked by a rule.
- Connectors bring third-party tokens. They live in the backend's secret
  store or on the device, with read-only scopes where the service has them,
  and the privacy text names each one.
- Closed issues from ADR 0038 (#15 capture feeds, Gmail first) and ADR 0033
  can be reopened when someone picks them up. They are not reopened by this
  ADR.

## Links

ADR 0038, ADR 0033, ADR 0081, `docs/LINKED_PROJECTS_SPEC.md`,
`docs/TASK_REFERENCES_SPEC.md`, #1347
