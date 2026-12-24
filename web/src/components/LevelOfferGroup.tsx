"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ACTIONS_CATALOG, AGENT_ACCESS, DESIGN_TOKENS, registryText } from "@/lib/generated/registries";
import { levelOfferCopy } from "@/lib/levelOffer";
import type { LevelOffer } from "@/lib/types";
import { Arrival } from "./Arrival";
import { ReviewRow } from "./ReviewRow";

const LEAVE_MS = DESIGN_TOKENS.motion.completion.fadeOutMs;

export type ShownLevelOffer = LevelOffer & { leaving?: true };

/** The offers to draw: the live ones, and one that just went away, here or on
 *  another device, until its row has folded shut. */
export function useShownLevelOffers(offers: LevelOffer[], lang: string): ShownLevelOffer[] {
  const [gone, setGone] = useState<LevelOffer[]>([]);
  const last = useRef<LevelOffer[]>([]);
  useEffect(() => {
    const live = new Set(offers.map((o) => o.id));
    const left = last.current.filter((o) => !live.has(o.id));
    last.current = offers;
    if (left.length === 0) return;
    const ids = new Set(left.map((o) => o.id));
    setGone((g) => [...g.filter((o) => !ids.has(o.id)), ...left]);
    setTimeout(() => setGone((g) => g.filter((o) => !ids.has(o.id))), LEAVE_MS);
  }, [offers]);
  const live = new Set(offers.map((o) => o.id));
  return [...offers, ...gone.filter((o) => !live.has(o.id)).map((o) => ({ ...o, leaving: true as const }))]
    .filter((o) => levelOfferCopy(o, lang) !== null);
}

/** Review ▸ Your turn ▸ Agent access: one row per offer, with Allow and Not now. */
export function LevelOfferGroup(props: {
  offers: ShownLevelOffer[];
  lang: string;
  live: boolean;
  header: ReactNode;
  cardClass: string;
  onAnswer: (offer: LevelOffer, answer: "allow" | "not_now") => Promise<void>;
}) {
  const { offers, lang } = props;
  const [sending, setSending] = useState<string | null>(null);
  const answer = async (offer: LevelOffer, value: "allow" | "not_now") => {
    if (sending) return;
    setSending(offer.id);
    try {
      await props.onAnswer(offer, value);
    } finally {
      setSending(null);
    }
  };
  return (
    <Arrival live={props.live}>
      <div className="septena-settle-row" data-fading-out={offers.every((o) => o.leaving) ? "true" : undefined}>
        <section className="septena-settle-row-inner">
          {props.header}
          <div className={props.cardClass}>
            {offers.map((offer) => {
              const copy = levelOfferCopy(offer, lang)!;
              return (
                <ReviewRow
                  key={offer.id}
                  taskId={`level-offer-${offer.id}`}
                  title={copy.record}
                  context={copy.next}
                  contextMaxLines={4}
                  meta={copy.now}
                  opacity={sending === offer.id ? 0.6 : 1}
                  selected={false}
                  multiSelected={false}
                  selectionMarks={false}
                  selectLabel={registryText(ACTIONS_CATALOG.actions["task.select"].title, lang)}
                  onToggleSelect={() => {}}
                  isFadingOut={offer.leaving}
                  actions={{
                    acceptLabel: registryText(AGENT_ACCESS.offer.allow, lang),
                    sendBackLabel: registryText(AGENT_ACCESS.offer.dismiss, lang),
                    onAccept: () => void answer(offer, "allow"),
                    onSendBack: () => void answer(offer, "not_now"),
                  }}
                />
              );
            })}
          </div>
        </section>
      </div>
    </Arrival>
  );
}
