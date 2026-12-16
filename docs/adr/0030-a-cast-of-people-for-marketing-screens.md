# 0030. A cast of people for marketing screens

- Status: accepted
- Date: 2026-11-24
- Deciders: mz

## Context

Every marketing screen showed one sample world: a website launch, a landlord
and a dentist. It drove the website scenes, the App Store panels, the share
cards, the promo images and the press kit. Nobody owned the list: Maya, the
only name on it, is the person who receives the update. Four copies of sample
content drifted beside it (the agent mini-chats on the site, the App Store
message card, `tools/3d-studio/make_demo_screens.swift` and
`SeptenaCore/DemoSeed.swift`, which builds titles from random verbs and nouns).

A to-do app is for people with different lives, and the screenshots must show
that. Generated text reads fake, so the variety cannot come from a generator.

## Decision

Marketing screens show **a cast**: fictional people whose lists are written by
hand. Four layers stay apart:

1. **Person** (`registry/cast/<id>.json`): areas, projects, the two people who
   recur in their life (named by role, such as "the bookkeeper" or "my sister"), and their look (accent, texture, light or dark).
2. **Moment** (inside the person): what happens this week, with the tasks,
   drafts and answers every scene needs. Dates are day offsets and
   `{weekday+n}`, so a moment has no fixed date.
3. **Story**: what the feature does. Scenes and captions live in the site
   (`lib/task-ui/model.ts`) and name no task of any person.
4. **Casting**: which person a surface shows. Live pages can vary it. Stills
   (App Store, share cards, press kit) are fixed, at 9:41.

Every person fits every story, so a new person needs no new scene and a new
scene needs no new content.

Rules for the content:

- The cast follows the ICPs (Starlings `/strategy/icps-and-market-size-septena-the-task-app`,
  mz 2026-11-28). Each person says whether they are the core ICP (a
  multi-area operator who uses AI every day) and which acquisition cohort
  they come from (`icp`). Since 2026-12-02 every person is core: the cast is
  AI-native operators only. The site draws the home page's first person from
  the core people.

- People are unnamed and faceless. The list is the portrait, and no screen may
  read as a testimonial. The people around them are named by role, never by an
  invented first name (mz, 2026-12-15: a role tells the viewer who the person
  is; a name tells them nothing and points at one culture).
- A person carries several areas, whatever their job is.
- A list is connected (a recurring person appears three times or more), uneven
  (short and long titles), and has no sample-data cliché, real company, illness
  or debt.
- A person shows only what ships. The schema has no field for tags, checklists
  or priority.

`scripts/registry-cast.mjs` enforces the format and these rules, as far as a
script can, in `gen-registries.mjs --check`. The cast has no generated
bindings and no translations: another language gets a person of its own, not a
translated one.

## Consequences

- One source feeds the site, the App Store panels, the 3D device render and
  the native demo seed. The last two still hold their own copies until they
  read the cast.
- `studio.json` was the first sample world as a `legacy` person, exempt from
  the content rules. It left when the site was cast (2026-11-28, septena/site#21).
- Each person wears an accent and texture pair of their own (mz, 2026-11-28):
  their screens look like their own app. Ten people share nine accents, so one
  accent repeats, with another texture and appearance. The registry gate
  refuses a repeated pair.
- A still is captured only for the person cast in it. Every other combination
  renders live.
- `/house/language` (Starlings) owns who the examples show; it follows this ADR.

## Links

- Review page: `septena.app/scenes/cast` (septena-site `components/scenes/cast-gallery.tsx`)
- ADR 0015 (registries), ADR 0022 (rejected: the site draws scenes in code)
- 2026-11-28: the cast was redone for the ICPs. The allotment chair, the
  farmer, the vet nurse and the PhD student left. A studio principal, an
  engineering manager, an indie app maker and a part-time finance lead
  joined. Founder, tech lead, restaurant owner, photographer, potter and
  translator stayed.
- 2026-12-02: the cast is operators only (mz). Septena writes for one reader,
  the AI-native operator: one person who runs several areas of work and life
  and hands real work to an agent every day. Every person in the cast is core
  (`icp.core` true). Each one hands real work to an agent and carries a life
  area. The photographer, the potter and the translator left. An online tea
  shop owner (`shop`), an independent energy analyst (`analyst`) and a head of
  operations at a cargo bike company (`ops`) joined. They wear the accents of
  the people they replaced, so the scenes with an accent keep their colour.
