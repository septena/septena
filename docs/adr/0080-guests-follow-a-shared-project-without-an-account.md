# 0080. Guests follow a shared project without an account

- Status: accepted (2026-12-04): direction decided; build after launch
- Date: 2026-12-04
- Deciders: mz (product), agent (mechanism)
- Amends: [ADR 0047](0047-every-way-in-creates-an-account.md) (every way in
  creates an account: a guest link is a way in that does not)
- Extends: [ADR 0004](0004-shared-projects-own-store.md),
  [ADR 0042](0042-members-keep-replicas-of-a-shared-project.md),
  [PROJECT_SHARING_SPEC.md](../PROJECT_SHARING_SPEC.md), public links PL1/PL2
  (#469, #470)

## Context

On 2026-12-04 a beta tester who trains teams in task tools described a case he
meets in every team: ten people share a project, and one refuses to make an
account. Reasons he has seen: distrust of providers, or a job that needs
anonymity (a probation officer who would not make a Trello account). Today a
Septena share needs an account on both sides. The owner then manages that
person outside Septena, and the person is left out.

Every person has an email address and a browser. Microsoft To Do, which is
closing, is used a lot for sharing with people outside the owner's team.

## Decision

1. **A member can add a guest by email.** The guest gets one mail with a
   private link (a magic link, no password, no account). The link opens the
   shared project on `web.septena.app` as a full member view: read, add, tick,
   comment.
2. **A guest is a member row with no account.** The row holds the email, a
   display name and a link token. The token gives access to that one project
   only. The owner can take it back, as for any member. A guest who later makes
   an account with the same verified email becomes a normal member of the same
   row.
3. **Mail is how a guest hears.** Defaults (mz may change them before the
   spec):
   - a task assigned to the guest sends one mail at once;
   - no other mail by default; the guest can turn on one daily digest of the
     project from the guest page;
   - every mail carries the link, so a lost link comes back with the next mail,
     and the guest page has "send me my link again".
4. **A reply to a task mail acts on that task.** The reply text becomes a
   comment on the task, by the guest. A reply that says done (the first word
   "done") ticks the task. The backend matches the reply to the guest by the
   reply address token, not by the From header alone. This uses the inbound
   mail path of task references (R3, #389); it connects no outside source, so
   ADR 0038 holds.
5. **Build after launch.** No code before the public launch. The work is filed
   as issues under milestone M4 Sharing and Starlings.

## Consequences

- The backend stores a guest's email readable, to send to it. The privacy page
  needs a "Guests" block before the first guest invite.
- A guest link is a credential. It must be long, revocable, rate limited, and
  never put in a URL that the page logs.
- Guests count toward a project's people limit (ADR 0075), so the plan limits
  stay one rule.
- Abuse: an owner can mail any address. Guest invites need a per-account daily
  cap and an unsubscribe link that ends all mail from that project.

## Links

Session notes: Granola, 2026-12-04. Issues: filed with this ADR.
