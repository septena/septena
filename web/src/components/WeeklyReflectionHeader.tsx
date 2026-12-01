"use client";

import { SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import type { WeeklyReflection } from "@/lib/reflection";

interface WeeklyReflectionHeaderProps {
  reflection: WeeklyReflection;
  language: string;
  className?: string;
}

/**
 * Done and Let go as two equal numbers, then at most one quiet note
 * (docs/USER_STATS_SPEC.md §6). Same weight and color for both numbers: no
 * red, no arrows, no comparison with last week. Zeros render as calm zeros.
 */
export function WeeklyReflectionHeader({ reflection, language, className = "" }: WeeklyReflectionHeaderProps) {
  const surface = SURFACES_CATALOG.weeklyReflection;
  const metrics = [
    { id: "done", label: registryText(surface.doneLabel, language), value: reflection.done },
    { id: "letGo", label: registryText(surface.letGoLabel, language), value: reflection.letGo },
  ];
  return (
    <section className={className} data-weekly-reflection="">
      <dl className="grid grid-cols-2 gap-4">
        {metrics.map((m) => (
          <div key={m.id} className="flex flex-col-reverse">
            <dt className="text-xs text-[var(--text-secondary)]">{m.label}</dt>
            <dd className="font-hero-metric text-3xl text-[var(--text-primary)]">{m.value}</dd>
          </div>
        ))}
      </dl>
      {reflection.note && (
        <p className="mt-2 text-xs text-[var(--text-secondary)]">{reflection.note}</p>
      )}
    </section>
  );
}
