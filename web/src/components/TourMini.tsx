"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Inbox, MessagesSquare, NotebookText, Sun } from "lucide-react";
import { DOMAIN_RULES, registryText } from "@/lib/generated/registries";
import type { TourCard } from "@/lib/welcome";
import { TaskCheckboxControl } from "./TaskRowItem";

// The small live views of the shape tour (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.5). Each one draws
// a piece of the app with the app's own checkbox and tokens, from the cast text the registry resolved.
// Not interactive: the view is one image to assistive tech, labelled with the card's `label`. The motion
// plays once per show and stops under reduced motion, where the view draws its last frame.

const STEP_MS = 750;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** The phase of the motion, 0 to `last`. Reduced motion jumps to `last`. */
function usePhase(last: number, reduced: boolean): number {
  const [phase, setPhase] = useState(reduced ? last : 0);
  useEffect(() => {
    if (reduced) {
      setPhase(last);
      return;
    }
    setPhase(0);
    const timers = Array.from({ length: last }, (_, i) => setTimeout(() => setPhase(i + 1), STEP_MS * (i + 1)));
    return () => timers.forEach(clearTimeout);
  }, [last, reduced]);
  return phase;
}

const noop = () => {};
const FADE_MIN = DOMAIN_RULES.fadeMinOpacity;

function Row({
  title,
  lang,
  proposal = false,
  today = false,
  faded = false,
  done = false,
  opacity = 1,
  trailing,
}: {
  title: string;
  lang: string;
  proposal?: boolean;
  today?: boolean;
  faded?: boolean;
  done?: boolean;
  opacity?: number;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-2.5 py-1.5 transition-opacity duration-700" style={{ opacity }}>
      <TaskCheckboxControl
        isDone={done}
        isCancelled={false}
        isProposal={proposal}
        hasCornerDot={false}
        justChecked={false}
        todayMarkColor={today ? "var(--accent)" : undefined}
        fadedMark={faded}
        lang={lang}
        onToggle={noop}
      />
      <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-primary)]">{title}</span>
      {trailing}
    </div>
  );
}

function Heading({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[11px] font-semibold text-[var(--text-secondary)]">
      {icon}
      {title}
    </p>
  );
}

/** Shows its children after `on` turns true, with a short fade and drop. */
function Appear({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div
      className="transition-all duration-500 ease-out"
      style={{ opacity: on ? 1 : 0, transform: on ? "translateY(0)" : "translateY(-6px)", maxHeight: on ? 200 : 0, overflow: "hidden" }}
    >
      {children}
    </div>
  );
}

type Scene<K extends TourCard["mini"]> = Extract<TourCard, { mini: K }>["scene"];

function InboxBand({ scene, lang, reduced }: { scene: Scene<"inboxBand">; lang: string; reduced: boolean }) {
  const phase = usePhase(1, reduced);
  return (
    <div>
      <Heading icon={<Inbox className="h-3 w-3" />} title={registryText("Inbox", lang)} />
      <div className="rounded-lg bg-[var(--bg-card)]">
        {scene.capture && (
          <Appear on={phase >= 1}>
            <Row title={scene.capture} lang={lang} />
          </Appear>
        )}
        {scene.inbox.map((t) => (
          <Row key={t.title} title={t.title} lang={lang} proposal={t.proposal} />
        ))}
      </div>
      <Heading icon={<Sun className="h-3 w-3" style={{ color: "var(--accent)" }} />} title={registryText("Today", lang)} />
      <div className="rounded-lg bg-[var(--bg-card)]">
        {scene.today.map((title) => (
          <Row key={title} title={title} lang={lang} today />
        ))}
      </div>
    </div>
  );
}

function Fade({ scene, lang, reduced }: { scene: Scene<"fade">; lang: string; reduced: boolean }) {
  const phase = usePhase(2, reduced);
  const moved = phase >= 2;
  return (
    <div>
      <div className="rounded-lg bg-[var(--bg-card)]">
        <Row title={scene.before} lang={lang} />
        {!moved && <Row title={scene.faded} lang={lang} faded={phase >= 1} opacity={phase >= 1 ? FADE_MIN : 1} />}
        <Row title={scene.after} lang={lang} />
      </div>
      <Appear on={moved}>
        <Heading icon={null} title={registryText("Faded", lang)} />
        <div className="rounded-lg bg-[var(--bg-card)]">
          <Row title={scene.faded} lang={lang} faded opacity={FADE_MIN} />
        </div>
      </Appear>
    </div>
  );
}

function AgentTurn({ scene, lang, reduced }: { scene: Scene<"agentTurn">; lang: string; reduced: boolean }) {
  const phase = usePhase(3, reduced);
  const chip = "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors duration-500";
  return (
    <div className="rounded-lg bg-[var(--bg-card)] pb-2">
      <Row title={scene.title} lang={lang} />
      <div className="mx-2.5 rounded-lg bg-[var(--bg-sidebar)] p-2.5">
        <p className="flex items-start gap-1.5 text-[12px] font-medium text-[var(--text-primary)]">
          <MessagesSquare className="mt-0.5 h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
          {scene.question}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {scene.options.map((option, i) => {
            const picked = phase >= 1 && i === 0;
            return (
              <span
                key={option}
                className={chip}
                style={
                  picked
                    ? { backgroundColor: "var(--accent)", borderColor: "var(--accent)", color: "var(--accent-check)" }
                    : { borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }
                }
              >
                {option}
              </span>
            );
          })}
        </div>
        <Appear on={phase >= 2}>
          <p className="mt-2 line-clamp-2 text-[12px] text-[var(--text-secondary)]">{scene.answer}</p>
        </Appear>
      </div>
      <Appear on={phase >= 3}>
        <div className="mx-2.5 mt-2 flex items-center justify-between gap-2">
          <span className="truncate text-[11px] font-semibold text-[var(--text-secondary)]">
            {registryText("Review", lang)} · {scene.artifact}
          </span>
          <span className="flex shrink-0 gap-1.5">
            <span className={chip} style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}>
              {registryText("Send back", lang)}
            </span>
            <span className={chip} style={{ backgroundColor: "var(--accent)", borderColor: "var(--accent)", color: "var(--accent-check)" }}>
              {registryText("Accept", lang)}
            </span>
          </span>
        </div>
      </Appear>
    </div>
  );
}

function ProjectNotes({ scene, lang, reduced }: { scene: Scene<"projectNotes">; lang: string; reduced: boolean }) {
  const phase = usePhase(2, reduced);
  return (
    <div>
      <p className="px-2.5 pb-1.5 pt-1 text-[13px] font-semibold text-[var(--text-primary)]">{scene.project}</p>
      <div
        className="mx-1 rounded-lg border p-2.5 transition-colors duration-700"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: phase >= 1 ? "var(--bg-selected)" : "var(--bg-sidebar)",
        }}
      >
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <NotebookText className="h-3 w-3" />
          {registryText("Notes", lang)}
        </p>
        <p className="mt-1 text-[12px] leading-snug text-[var(--text-primary)]">{scene.notes}</p>
      </div>
      <div className="mt-1.5 rounded-lg bg-[var(--bg-card)]">
        {scene.tasks.map((title) => (
          <Row key={title} title={title} lang={lang} />
        ))}
        {scene.agentTitle && <Row title={scene.agentTitle} lang={lang} />}
        <Appear on={phase >= 2}>
          <p className="flex items-center gap-1.5 px-2.5 pb-1.5 pl-[38px] text-[11px] text-[var(--text-secondary)]">
            <MessagesSquare className="h-3 w-3" />
            {scene.say}
          </p>
        </Appear>
      </div>
    </div>
  );
}

/** The mini view of one tour card. `key` it by card id so the motion plays again on each show. */
export function TourMini({ card, lang }: { card: TourCard; lang: string }) {
  const reduced = usePrefersReducedMotion();
  let view: ReactNode = null;
  switch (card.mini) {
    case "inboxBand":
      view = <InboxBand scene={card.scene as Scene<"inboxBand">} lang={lang} reduced={reduced} />;
      break;
    case "fade":
      view = <Fade scene={card.scene as Scene<"fade">} lang={lang} reduced={reduced} />;
      break;
    case "agentTurn":
      view = <AgentTurn scene={card.scene as Scene<"agentTurn">} lang={lang} reduced={reduced} />;
      break;
    case "projectNotes":
      view = <ProjectNotes scene={card.scene as Scene<"projectNotes">} lang={lang} reduced={reduced} />;
      break;
  }
  return (
    <div
      role="img"
      aria-label={registryText(card.label, lang)}
      className="h-[214px] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2"
    >
      <div inert aria-hidden="true" className="pointer-events-none select-none">
        {view}
      </div>
    </div>
  );
}
