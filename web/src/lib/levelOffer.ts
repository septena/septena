// Level offers in Review (ADR 0098, docs/REVIEW_SPEC.md §2.3): Septena offers
// to move an agent one level up or down from its record. The server decides
// and sends them on every pull; the web client shows the row and sends the
// person's answer. Copy is registry/agent-access.json `offer`.

import { AGENT_ACCESS, registryText } from "./generated/registries.ts";
import type { LevelOffer } from "./types";

const OFFER = AGENT_ACCESS.offer;
const levelById = (id: string) => AGENT_ACCESS.levels.find((l) => l.id === id);

/** The row's lines, or null for a level or direction this build does not know. */
export function levelOfferCopy(offer: LevelOffer, lang: string): { record: string; next: string; now: string } | null {
  const from = levelById(offer.from);
  const to = levelById(offer.to);
  if (!from || !to || (offer.direction !== "up" && offer.direction !== "down")) return null;
  const up = offer.direction === "up";
  return {
    record: registryText(up ? OFFER.up : OFFER.down, lang, {
      agent: offer.agent, count: offer.count, days: String(offer.days),
    }),
    next: registryText(up ? OFFER.upNext : OFFER.downNext, lang, {
      level: registryText(to.title, lang), detail: registryText(to.detail, lang),
    }),
    now: registryText(OFFER.now, lang, { level: registryText(from.title, lang) }),
  };
}
