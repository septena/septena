"use client";

import { useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { DESIGN_TOKENS, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import {
  logbookRhythm,
  rhythmStartLabel,
  type LogbookRhythm,
  type RhythmCounts,
  type WeeklyReflection,
} from "@/lib/reflection";
import type { StatRow } from "@/lib/types";
import { WeeklyReflectionHeader } from "./WeeklyReflectionHeader";

interface LogbookRhythmCardProps {
  reflection: WeeklyReflection;
  statDays: StatRow[];
  today: string;
  language: string;
}

const RHYTHM = SURFACES_CATALOG.logbookRhythm;
const REFLECTION = SURFACES_CATALOG.weeklyReflection;

/**
 * The fill of one Recent weeks series: the registry names the fruit and which
 * side of it each appearance draws; `light-dark()` follows `color-scheme`.
 */
function markColor(metric: "done" | "let_go"): string {
  const mark = RHYTHM.marks.find((m) => m.metric === metric);
  const fruit = DESIGN_TOKENS.fruitAccents.find((f) => f.id === mark?.fruit);
  if (!mark || !fruit) return "var(--text-secondary)";
  return `light-dark(${fruit[mark.lightVariant as "light" | "dark"]}, ${fruit[mark.darkVariant as "light" | "dark"]})`;
}

const DONE_COLOR = markColor("done");
const LET_GO_COLOR = markColor("let_go");

/**
 * The Logbook's Weekly Reflection card (docs/USER_STATS_SPEC.md §6.2, #818).
 * Collapsed, it is the ST2 card. A tap on it opens Foundations, Recent weeks
 * and a Details disclosure. No streak, no target, no red, no comparison.
 */
export function LogbookRhythmCard({ reflection, statDays, today, language }: LogbookRhythmCardProps) {
  const [open, setOpen] = useState(false);
  const rhythm = useMemo<LogbookRhythm | null>(() => {
    if (!open) return null;
    try {
      return logbookRhythm(statDays, today, language);
    } catch {
      return null;
    }
  }, [open, statDays, today, language]);

  const toggleTitle = registryText(open ? RHYTHM.collapseTitle : RHYTHM.expandTitle, language);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen((v) => !v);
    }
  };

  return (
    <section
      className="mb-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
      data-logbook-rhythm=""
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={toggleTitle}
        title={toggleTitle}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onKeyDown}
        className="relative cursor-pointer rounded-xl px-4 py-3 hover:bg-[var(--bg-hover)]"
      >
        <WeeklyReflectionHeader reflection={reflection} language={language} />
        <ChevronDown
          aria-hidden
          className={`absolute right-3 top-3 h-4 w-4 text-[var(--text-tertiary)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </div>
      {open && rhythm && <RhythmBody rhythm={rhythm} language={language} />}
    </section>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mb-2 text-xs font-medium text-[var(--text-secondary)]">{children}</h3>;
}

function RhythmBody({ rhythm, language }: { rhythm: LogbookRhythm; language: string }) {
  const f = rhythm.foundations;
  const foundations = [
    { id: "done", label: registryText(REFLECTION.doneLabel, language), value: f.done, note: null as string | null },
    { id: "letGo", label: registryText(REFLECTION.letGoLabel, language), value: f.letGo, note: null },
    {
      id: "sweeps",
      label: registryText(RHYTHM.foundations.sweepsLabel, language),
      value: f.sweeps,
      note: registryText(RHYTHM.foundations.recentSweeps, language, {
        count: f.recentSweeps.count,
        weeks: f.recentSweeps.weeks,
      }),
    },
    ...(f.wrapUps > 0
      ? [{ id: "wrapUps", label: registryText(RHYTHM.foundations.wrapUpsLabel, language), value: f.wrapUps, note: null }]
      : []),
  ];
  return (
    <div className="space-y-5 border-t border-[var(--border-subtle)] px-4 pb-4 pt-3">
      <section>
        <SectionTitle>{registryText(RHYTHM.foundations.title, language)}</SectionTitle>
        <dl className={`grid gap-4 ${foundations.length > 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
          {foundations.map((m) => (
            <div key={m.id} className="flex flex-col-reverse">
              {m.note && <dd className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">{m.note}</dd>}
              <dt className="text-xs text-[var(--text-secondary)]">{m.label}</dt>
              <dd className="font-hero-metric text-xl text-[var(--text-primary)]">{m.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
          {registryText(RHYTHM.foundations.footer, language)}
        </p>
      </section>

      <section>
        <SectionTitle>{registryText(RHYTHM.recentWeeks.title, language)}</SectionTitle>
        <RecentWeeksChart rhythm={rhythm} language={language} />
      </section>

      <Details rhythm={rhythm} language={language} />
    </div>
  );
}

// Chart geometry (viewBox units; the SVG scales to the card width).
const BAR_W = 7;
const PAIR_GAP = 2;
const PLOT_H = 56;
const MIN_BAR_H = 2;
const RADIUS = 2;

/**
 * Done and Let go per week as paired thin bars on one shared scale. No axis,
 * no grid, no average or target line. An empty week shows only the faint
 * baseline that runs under every week.
 */
function RecentWeeksChart({ rhythm, language }: { rhythm: LogbookRhythm; language: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = rhythm.weeks.length;
  const slot = 2 * BAR_W + PAIR_GAP + 10;
  const width = n * slot;
  const barH = (v: number) =>
    v <= 0 || rhythm.scaleMax <= 0 ? 0 : Math.max(MIN_BAR_H, (v / rhythm.scaleMax) * PLOT_H);
  const doneLabel = registryText(REFLECTION.doneLabel, language);
  const letGoLabel = registryText(REFLECTION.letGoLabel, language);
  const chartLabel = registryText(RHYTHM.recentWeeks.chartLabel, language, { count: n });

  return (
    <div>
      <svg
        role="img"
        aria-label={chartLabel}
        viewBox={`0 0 ${width} ${PLOT_H + 1}`}
        preserveAspectRatio="none"
        className="block h-16 w-full overflow-visible"
        onMouseLeave={() => setHover(null)}
      >
        <line
          x1={0}
          x2={width}
          y1={PLOT_H + 0.5}
          y2={PLOT_H + 0.5}
          stroke="var(--border-subtle)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {rhythm.weeks.map((w, i) => {
          const x = i * slot + (slot - (2 * BAR_W + PAIR_GAP)) / 2;
          const bars = [
            { key: "done", v: w.done, x, color: DONE_COLOR },
            { key: "letGo", v: w.letGo, x: x + BAR_W + PAIR_GAP, color: LET_GO_COLOR },
          ];
          const dim = hover !== null && hover !== i;
          return (
            <g key={w.start} onMouseEnter={() => setHover(i)} opacity={dim ? 0.45 : 1}>
              <title>{w.label}</title>
              {/* Hit target: the whole week column, wider than the bars. */}
              <rect x={i * slot} y={0} width={slot} height={PLOT_H + 1} fill="transparent" />
              {bars.map((b) => {
                const h = barH(b.v);
                if (h === 0) return null;
                return (
                  <path
                    key={b.key}
                    d={roundedTop(b.x, PLOT_H - h, BAR_W, h, Math.min(RADIUS, h))}
                    style={{ fill: b.color } as CSSProperties}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-[var(--text-tertiary)]">
        <span>{rhythmStartLabel(rhythm, language)}</span>
        <span>{registryText(RHYTHM.recentWeeks.thisWeek, language)}</span>
      </div>
      <div className="mt-2 min-h-4 text-[11px] text-[var(--text-secondary)]" aria-hidden>
        {hover !== null ? (
          <span className="tabular-nums">{rhythm.weeks[hover]?.label}</span>
        ) : (
          <span className="flex items-center gap-4">
            <Swatch color={DONE_COLOR} label={doneLabel} />
            <Swatch color={LET_GO_COLOR} label={letGoLabel} />
          </span>
        )}
      </div>
      {/* The table view of the chart, for screen readers. */}
      <table className="sr-only">
        <caption>{chartLabel}</caption>
        <tbody>
          {rhythm.weeks.map((w) => (
            <tr key={w.start}>
              <td>{w.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-2 w-2 rounded-[2px]" style={{ background: color }} />
      {label}
    </span>
  );
}

/** A bar anchored to the baseline with rounded top corners only. */
function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function Details({ rhythm, language }: { rhythm: LogbookRhythm; language: string }) {
  const [open, setOpen] = useState(false);
  const d = RHYTHM.details;
  const rows: Array<{ id: keyof RhythmCounts; label: string }> = [
    { id: "capturedByYou", label: registryText(d.capturedByYou, language) },
    { id: "capturedByAgents", label: registryText(d.capturedByAgents, language) },
    { id: "moved", label: registryText(d.moved, language) },
  ];
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        {registryText(d.title, language)}
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <table className="mt-2 w-full text-xs">
          <thead>
            <tr className="text-[11px] text-[var(--text-tertiary)]">
              <th className="py-1 text-left font-normal">
                <span className="sr-only">{registryText(d.title, language)}</span>
              </th>
              <th className="py-1 text-right font-normal">{registryText(d.thisWeek, language)}</th>
              <th className="py-1 text-right font-normal">{registryText(d.thisMonth, language)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row" className="py-1.5 text-left font-normal text-[var(--text-primary)]">
                  {r.label}
                </th>
                <td className="py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                  {rhythm.details.week[r.id]}
                </td>
                <td className="py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                  {rhythm.details.month[r.id]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
