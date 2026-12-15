# ADR 0094 — Personal Brief ("Compass"), turn-based Review, and schema restraint

- **Status:** Accepted
- **Date:** 2026-12-15
- **Owner:** mz
- **Issues:** #1747, #1751, #1752
- **Strategy source:** Starlings `/strategy/north-star-the-personal-layer-above-your-ais`, `/house/language`

## Context

Septena's purpose is to be **your personal, vendor-neutral layer above your AIs and tools** — protecting your creative attention from your reactive attention.

AI-native operators currently hack fragile "2nd Brains" inside individual chat windows (Claude Memory, ChatGPT Memory, dozens of custom prompt rules) to track whose turn it is and explain their focus to each model. Those hacks break across models and trap personal intent inside one AI vendor's silo.

At the same time, productivity apps routinely bloat their task schemas with rigid methodology fields (1-3-5 sizing, energy levels, confidence scores, custom rules engines) that turn capture into administration.

## Decision

1. **Account-level Personal Brief ("Compass"):** Add one lightweight, plain-text Personal Brief at the account level sitting above Area and Project notes, served automatically on agent orientation (`tasks_orientation`) via MCP (`docs/PERSONAL_BRIEF_SPEC.md`, #1751). It travels across Claude, ChatGPT, Codex, and Gemini, and serves as a quiet reflection lens for Weekly Chapters (ADR 0070: *reflect before advising; imbalance is information, not failure*).
2. **Schema guardrail (binding):** Do **not** add rigid productivity-methodology fields (1-3-5 sizing, energy buckets, confidence scores, priority levels, or a custom rules engine) to the core task schema. Keep the core model tiny. Enforce only universal server invariants (`human_accepts`, `Stop`/`Pause all`, `Fade`), and let personal operating systems live as plain prose in the Personal Brief and Area/Project notes.
3. **Turn-based `Review` (sorting, not prioritising):** Keep the name `Review` (permanent in the sidebar since #1745) and organize its 8 groups around **whose turn it is** (`docs/REVIEW_SPEC.md`, #1752):
   - **Your turn:** `Questions`, `Finished work`, `Faded`
   - **Agent's turn:** `Working`, `Queued`, `Stopped`
   - **Others / Elsewhere:** `Waiting`, `Tracked`
   The badge rule stays unchanged (`Questions` + `Finished work` only).
4. **Live calls before Today:** Surface a compact **"Needs your call"** band (`Questions` + `Finished work`) at the top of `Today` alongside the Inbox band whenever items wait on the user (`docs/TODAY_CALLS_BAND_SPEC.md`, #1747).

## Consequences

- Every connected AI starts with the user's current focus, values, and ground rules without per-vendor prompt maintenance.
- The task model stays small, fast, and open-standard friendly (JSCalendar / JSON export).
- Clearing live agent calls happens before Today's work without displacing `Today` as `#0`.
