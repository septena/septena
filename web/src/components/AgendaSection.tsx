"use client";

import type { DragEvent, ReactNode } from "react";
import { registryText } from "@/lib/generated/registries";
import {
  eventDisplayTitle,
  eventHasEnded,
  formatEventStartTime,
  type AgendaEntry,
  type CalendarEvent,
} from "@/lib/calendar";
import type { CalendarSourceError } from "@/lib/types";

export interface AgendaDropState {
  day: string;
  gap: number;
}

interface AgendaCardProps<T> {
  day: string;
  entries: readonly AgendaEntry<T>[];
  nowMs: number;
  lang: string;
  cardClass: string;
  /** True when a dragged task can drop onto Agenda time gaps. */
  canAcceptDrop: boolean;
  activeDrop: AgendaDropState | null;
  onDragGapChange: (next: AgendaDropState | null) => void;
  onDropGap: (day: string, gap: number) => void;
  getTaskId: (task: T) => string;
  renderTask: (task: T) => ReactNode;
  errors?: readonly CalendarSourceError[];
}

function gapForPointer(e: DragEvent<HTMLElement>, index: number): number {
  const rect = e.currentTarget.getBoundingClientRect();
  const midpoint = rect.top + rect.height / 2;
  return e.clientY < midpoint ? index : index + 1;
}

/**
 * One read-only calendar event row inside the Today or Upcoming Agenda card.
 * Mirrors Apple `CalendarEventRow` and `TaskRowItem`: same height, same title
 * font and title X alignment, struck through once ended.
 */
function CalendarEventRow({
  event,
  nowMs,
  lang,
}: {
  event: CalendarEvent;
  nowMs: number;
  lang: string;
}) {
  const timeLabel = formatEventStartTime(event);
  const title = eventDisplayTitle(event, registryText("Event", lang));
  const ended = eventHasEnded(event, nowMs);
  const allDayLabel = registryText("All day", lang);
  const ariaLabel = timeLabel ? `${timeLabel}, ${title}` : `${allDayLabel}, ${title}`;

  return (
    <div
      role="listitem"
      aria-label={ariaLabel}
      title={event.calendarTitle}
      className="flex w-full items-center gap-1 py-2.5 pl-1.5 pr-3 text-left select-none"
    >
      <span className="font-mono-tabular flex h-[22px] w-[34px] shrink-0 items-center justify-center text-[11.5px] leading-none text-[var(--text-secondary)]">
        {timeLabel ?? ""}
      </span>
      <span
        className={`min-w-0 flex-1 truncate text-[15px] leading-[22px] ${
          ended
            ? "line-through text-[var(--text-secondary)] opacity-50"
            : event.allDay
              ? "text-[var(--text-secondary)]"
              : "text-[var(--text-primary)]"
        }`}
      >
        {title}
      </span>
    </div>
  );
}

/**
 * Agenda card combining read-only calendar events and timed tasks in one time order,
 * with gap drop targets for scheduling tasks (`docs/AGENDA_SCHEDULING_SPEC.md` §4–§5).
 */
export function AgendaCard<T>({
  day,
  entries,
  nowMs,
  lang,
  cardClass,
  canAcceptDrop,
  activeDrop,
  onDragGapChange,
  onDropGap,
  getTaskId,
  renderTask,
  errors,
}: AgendaCardProps<T>) {
  const showGapLine = (gap: number) =>
    activeDrop !== null && activeDrop.day === day && activeDrop.gap === gap;

  return (
    <div>
      {entries.length > 0 && (
        <div
          role="list"
          className={cardClass}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              if (activeDrop?.day === day) onDragGapChange(null);
            }
          }}
        >
          {entries.map((entry, index) => {
            const key =
              entry.kind === "event"
                ? `${day}:evt:${entry.event.id}`
                : `${day}:task:${getTaskId(entry.task)}`;
            const topMark = showGapLine(index);
            const bottomMark = index === entries.length - 1 && showGapLine(entries.length);

            const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
              if (!canAcceptDrop) return;
              e.preventDefault();
              e.stopPropagation();
              const gap = gapForPointer(e, index);
              if (activeDrop?.day !== day || activeDrop.gap !== gap) {
                onDragGapChange({ day, gap });
              }
            };

            const handleDrop = (e: DragEvent<HTMLDivElement>) => {
              if (!canAcceptDrop) return;
              e.preventDefault();
              e.stopPropagation();
              const gap = gapForPointer(e, index);
              onDragGapChange(null);
              onDropGap(day, gap);
            };

            return (
              <div
                key={key}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
                className={`relative ${
                  topMark ? "border-t-2 border-t-[var(--insertion-mark)]" : ""
                } ${bottomMark ? "border-b-2 border-b-[var(--insertion-mark)]" : ""}`}
              >
                {entry.kind === "event" ? (
                  <CalendarEventRow event={entry.event} nowMs={nowMs} lang={lang} />
                ) : (
                  renderTask(entry.task)
                )}
              </div>
            );
          })}
        </div>
      )}

      {errors && errors.length > 0 && (
        <div className="mt-1.5 space-y-0.5 px-3">
          {errors.map((err) => (
            <p
              key={err.sourceId}
              className="text-[11px] text-[var(--text-secondary)]"
              title={err.message}
            >
              {registryText("Could not load {calendar}.", lang, { calendar: err.calendarTitle })}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
