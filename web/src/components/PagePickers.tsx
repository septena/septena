"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  CircleX,
  Clock,
  Minus,
  Pause,
  Play,
  Plus,
} from "lucide-react";
import {
  calendarValueLabel,
  dateBoardRows,
  dayNumber,
  formatDayLong,
  formatWeekday,
  isWeekend,
  stripDays,
  todayLabel,
} from "@/lib/dateBoard";
import { ACTIONS_CATALOG, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import {
  clampRepeatInterval,
  combineLocalDateTime,
  localDateTimeParts,
  reminderPresets,
  taskDetailControl,
  taskDetailField,
} from "@/lib/taskPage";
import type { AreaRow, MissedRepeatBehavior, ProjectRow, TagRow, TaskRow } from "@/lib/types";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { MonthCalendar, cellGround } from "./DateBoard";

const REPEAT_UNIT_LABELS: ReadonlyArray<{ unit: "day" | "week" | "month" | "year"; title: string }> = [
  { unit: "day", title: "Daily" },
  { unit: "week", title: "Weekly" },
  { unit: "month", title: "Monthly" },
  { unit: "year", title: "Yearly" },
];

/**
 * One attribute row on the task page (docs/TASK_PAGE_SPEC.md §3): tapping it
 * folds its embedded picker open under the row, a second tap folds it closed.
 */
export function AttributeFoldRow({
  attributeId,
  icon,
  label,
  value,
  valueTone = "muted",
  expanded,
  onToggle,
  children,
}: {
  attributeId: string;
  icon: ReactNode;
  label: string;
  value: string;
  valueTone?: "accent" | "primary" | "red" | "muted";
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const toneClass =
    valueTone === "red"
      ? "text-[var(--overdue-red)]"
      : valueTone === "accent"
        ? "text-[var(--accent)]"
        : valueTone === "primary"
          ? "text-[var(--text-primary)]"
          : "text-[var(--text-secondary)]";

  return (
    <div data-page-attribute={attributeId}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
      >
        <span className="flex w-[18px] shrink-0 justify-center text-[var(--text-secondary)]">{icon}</span>
        <span className="shrink-0 text-xs font-medium text-[var(--text-primary)]">{label}</span>
        <span className={`min-w-0 flex-1 truncate text-right text-xs ${toneClass}`}>{value}</span>
        <span className="shrink-0 text-[var(--text-secondary)]">
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>
      {expanded && (
        <div
          data-embedded-picker={attributeId}
          className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
        >
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Embedded Reminder picker on the task page (docs/TASK_PAGE_SPEC.md §3):
 * quick presets, 7-day strip + expandable month calendar, time field, fixed
 * time zone toggle, Clear and Set Reminder. Uses the same controls and tokens
 * as `DateBoard` instead of native date-time or select controls.
 */
export function EmbeddedReminderPicker({
  reminderAt,
  reminderMode,
  today,
  lang,
  onSet,
  onClear,
  onClose,
}: {
  reminderAt: string | null | undefined;
  reminderMode: string | null | undefined;
  today: string;
  lang: string;
  onSet: (iso: string, mode: "floating" | "fixed") => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const presets = useMemo(() => reminderPresets(new Date(), lang), [lang]);
  const initial = useMemo(() => {
    const fallback = presets[0]?.date ?? new Date(Date.now() + 60 * 60_000);
    return localDateTimeParts(reminderAt, fallback);
  }, [presets, reminderAt]);

  const [selectedDay, setSelectedDay] = useState(initial.day);
  const [time, setTime] = useState(initial.time);
  const [fixed, setFixed] = useState(reminderMode === "fixed");
  const [calendarDay, setCalendarDay] = useState<string | null>(null);

  // Escape closes the expanded month calendar first, then the parent closes the picker.
  useEscapeToClose(Boolean(calendarDay), () => setCalendarDay(null));

  const days = useMemo(() => stripDays(today, false), [today]);
  const beyondStrip = !days.includes(selectedDay);
  const calendarRowLabel = useMemo(
    () => dateBoardRows("when", lang).find((r) => r.kind === "calendar")?.label ?? registryText("Choose a date", lang),
    [lang],
  );

  const commit = (iso: string) => {
    onSet(iso, fixed ? "fixed" : "floating");
    onClose();
  };

  const commitCustom = () => {
    const iso = combineLocalDateTime(selectedDay, time);
    if (!iso) return;
    commit(iso);
  };

  return (
    <div className="space-y-2.5 p-2.5 text-sm">
      <div className="flex flex-wrap gap-1.5">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => commit(preset.date.toISOString())}
            className="rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="border-t border-[var(--border-subtle)] pt-2">
        <div className="grid grid-cols-7 gap-1">
          {days.map((day) => {
            const isCurrent = day === selectedDay;
            return (
              <button
                key={day}
                type="button"
                aria-label={formatDayLong(day, lang)}
                aria-pressed={isCurrent}
                onClick={() => {
                  setSelectedDay(day);
                  setCalendarDay(null);
                }}
                className={`flex min-w-0 flex-col items-center gap-0.5 rounded-[10px] py-2 ${cellGround(
                  isCurrent,
                  isWeekend(day),
                )}`}
              >
                <span
                  className={`max-w-full truncate text-[11px] ${
                    isCurrent ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"
                  }`}
                >
                  {day === today ? todayLabel(lang) : formatWeekday(day, lang)}
                </span>
                <span
                  className={`text-base tabular-nums ${
                    isCurrent ? "font-semibold text-[var(--accent)]" : "text-[var(--text-primary)]"
                  }`}
                >
                  {dayNumber(day)}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-expanded={Boolean(calendarDay)}
          onClick={() => setCalendarDay((open) => (open ? null : selectedDay))}
          className={`mt-1 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm ${cellGround(
            false,
            beyondStrip,
          )} hover:bg-[var(--bg-hover)]`}
        >
          <span className="flex w-[22px] shrink-0 justify-center text-[var(--text-secondary)]">
            <Calendar className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
            {beyondStrip ? calendarValueLabel(selectedDay, lang) : calendarRowLabel}
          </span>
        </button>

        {calendarDay && (
          <MonthCalendar
            day={calendarDay}
            value={selectedDay}
            today={today}
            lang={lang}
            onMove={setCalendarDay}
            onPick={(day) => {
              setSelectedDay(day);
              setCalendarDay(null);
            }}
          />
        )}
      </div>

      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2">
        <div className="flex items-center gap-2.5 px-2.5 py-1">
          <span className="flex w-[22px] shrink-0 justify-center text-[var(--text-secondary)]">
            <Clock className="h-4 w-4" />
          </span>
          <span className="flex-1 text-xs text-[var(--text-primary)]">
            {taskDetailControl("reminderRemindAt", lang)}
          </span>
          <input
            type="time"
            aria-label={taskDetailControl("reminderRemindAt", lang)}
            value={time}
            onChange={(e) => e.target.value && setTime(e.target.value)}
            className="font-mono-tabular rounded-lg bg-[var(--bg-hover)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
          />
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={fixed}
          onClick={() => setFixed((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <span>{taskDetailControl("reminderFixedTimeZone", lang)}</span>
          <span
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              fixed ? "bg-[var(--accent)]" : "bg-[var(--bg-hover)] border border-[var(--border-subtle)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-[var(--bg-elevated)] shadow-sm transition-transform ${
                fixed ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </span>
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
        {reminderAt ? (
          <button
            type="button"
            onClick={() => {
              onClear();
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <CircleX className="h-3.5 w-3.5" />
            {taskDetailControl("reminderClear", lang)}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={commitCustom}
          className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium hover:opacity-90"
          style={{ color: "var(--accent-check)" }}
        >
          {taskDetailControl("reminderSet", lang)}
        </button>
      </div>
    </div>
  );
}

/**
 * Embedded Repeat picker on the task page (docs/TASK_PAGE_SPEC.md §3):
 * unit pills, interval stepper, schedule mode pills, missed-repeat options,
 * pause/resume and clear. Uses the same controls and tokens as `DateBoard`
 * (no native `select`).
 */
export function EmbeddedRepeatPicker({
  task,
  lang,
  onSetRecurrence,
  onClose,
}: {
  task: TaskRow;
  lang: string;
  onSetRecurrence: (rule: {
    unit: "day" | "week" | "month" | "year" | null;
    interval?: number;
    afterCompletion?: boolean;
    missed?: MissedRepeatBehavior | null;
    paused?: boolean;
  }) => void;
  onClose: () => void;
}) {
  const unit = task.recurrenceUnit as "day" | "week" | "month" | "year" | null | undefined;
  const interval = clampRepeatInterval(task.recurrenceInterval ?? 1);
  const afterCompletion = Boolean(task.recurrenceAfterCompletion);
  const missed = (task.recurrenceMissed ?? "keepOneOpen") as MissedRepeatBehavior;
  const paused = Boolean(task.recurrencePaused);
  const pauseAction = ACTIONS_CATALOG.actions["task.pauseResumeRepeat"];

  const update = (patch: {
    unit?: "day" | "week" | "month" | "year" | null;
    interval?: number;
    afterCompletion?: boolean;
    missed?: MissedRepeatBehavior | null;
    paused?: boolean;
  }) => {
    const nextUnit = patch.unit !== undefined ? patch.unit : (unit ?? null);
    if (!nextUnit) {
      onSetRecurrence({ unit: null });
      return;
    }
    onSetRecurrence({
      unit: nextUnit,
      interval: patch.interval ?? interval,
      afterCompletion: patch.afterCompletion ?? afterCompletion,
      missed: patch.missed !== undefined ? patch.missed : missed,
      paused: patch.paused ?? paused,
    });
  };

  return (
    <div className="space-y-2.5 p-2.5 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {REPEAT_UNIT_LABELS.map((option) => {
          const active = unit === option.unit;
          return (
            <button
              key={option.unit}
              type="button"
              aria-pressed={active}
              onClick={() => update({ unit: option.unit })}
              className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                active
                  ? "border-transparent bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {registryText(option.title, lang)}
            </button>
          );
        })}
      </div>

      {unit && (
        <>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
            <span className="text-[var(--text-primary)]">{taskDetailField("interval", lang)}</span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={interval <= 1}
                aria-label="-"
                onClick={() => update({ interval: clampRepeatInterval(interval - 1) })}
                className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--bg-hover)] text-[var(--text-primary)] disabled:opacity-40"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="font-mono-tabular min-w-[2ch] text-center text-xs font-medium text-[var(--text-primary)]">
                {interval}
              </span>
              <button
                type="button"
                disabled={interval >= 99}
                aria-label="+"
                onClick={() => update({ interval: clampRepeatInterval(interval + 1) })}
                className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--bg-hover)] text-[var(--text-primary)] disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
            {task.scheduled ? (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={!afterCompletion}
                  onClick={() => update({ afterCompletion: false })}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    !afterCompletion
                      ? "border-transparent bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {registryText("On scheduled date", lang)}
                </button>
                <button
                  type="button"
                  aria-pressed={afterCompletion}
                  onClick={() => update({ afterCompletion: true })}
                  className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                    afterCompletion
                      ? "border-transparent bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {registryText("After completion", lang)}
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-[var(--text-secondary)]">
                {taskDetailControl("noScheduleForFixed", lang)}
              </p>
            )}
          </div>

          {!afterCompletion && (
            <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
              <p className="px-1 text-[11px] font-medium text-[var(--text-secondary)]">
                {registryText(SURFACES_CATALOG.missedRepeat.label, lang)}
              </p>
              <div className="space-y-0.5">
                {SURFACES_CATALOG.missedRepeat.options.map((option) => {
                  const active = missed === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ afterCompletion: false, missed: option.id as MissedRepeatBehavior })}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left ${cellGround(
                        active,
                        false,
                      )} hover:bg-[var(--bg-hover)]`}
                    >
                      <span className="text-[var(--text-primary)]">{registryText(option.title, lang)}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5">
            <button
              type="button"
              onClick={() => update({ paused: !paused })}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <span className="flex w-[18px] shrink-0 justify-center text-[var(--text-secondary)]">
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </span>
              <span>{registryText(paused ? pauseAction.activeTitle : pauseAction.title, lang)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSetRecurrence({ unit: null });
                onClose();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <span className="flex w-[18px] shrink-0 justify-center">
                <CircleX className="h-3.5 w-3.5" />
              </span>
              <span>{registryText("No repeat", lang)}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Embedded List picker on the task page: checkmark choice rows for Inbox,
 * Areas, and Projects (no native `select`). Picking a list commits and folds.
 */
export function EmbeddedListPicker({
  task,
  areas,
  projects,
  lang,
  onMoveTask,
  onClose,
}: {
  task: TaskRow;
  areas: AreaRow[];
  projects: ProjectRow[];
  lang: string;
  onMoveTask: (target: { area: string | null; project: string | null }) => void;
  onClose: () => void;
}) {
  const isInbox = !task.area && !task.project;
  const pick = (target: { area: string | null; project: string | null }) => {
    onMoveTask(target);
    onClose();
  };

  return (
    <div className="max-h-56 space-y-0.5 overflow-y-auto p-1.5 text-xs">
      <button
        type="button"
        onClick={() => pick({ area: null, project: null })}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left ${cellGround(
          isInbox,
          false,
        )} hover:bg-[var(--bg-hover)]`}
      >
        <span className="truncate text-[var(--text-primary)]">{registryText("Inbox (top of Today)", lang)}</span>
        {isInbox && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
      </button>

      {areas.map((area) => {
        const selected = !task.project && task.area === area.id;
        return (
          <button
            key={area.id}
            type="button"
            onClick={() => pick({ area: area.id, project: null })}
            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left ${cellGround(
              selected,
              false,
            )} hover:bg-[var(--bg-hover)]`}
          >
            <span className="truncate text-[var(--text-primary)]">
              {area.emoji ? `${area.emoji} ` : ""}
              {area.title}
            </span>
            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
          </button>
        );
      })}

      {projects.map((project) => {
        const selected = task.project === project.id;
        return (
          <button
            key={project.id}
            type="button"
            onClick={() => pick({ area: project.area ?? null, project: project.id })}
            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left ${cellGround(
              selected,
              false,
            )} hover:bg-[var(--bg-hover)]`}
          >
            <span className="truncate text-[var(--text-primary)]">○ {project.title}</span>
            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
          </button>
        );
      })}
    </div>
  );
}

/** Embedded Tags picker on the task page: toggle pills + inline new-tag input. */
export function EmbeddedTagsPicker({
  allTags,
  selectedTagIds,
  lang,
  onToggleTag,
  onCreateAndToggleTag,
}: {
  allTags: TagRow[];
  selectedTagIds: readonly string[];
  lang: string;
  onToggleTag: (tagId: string) => void;
  onCreateAndToggleTag: (name: string) => void;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-1.5 p-2.5 text-xs">
      {allTags.map((t) => {
        const active = selectedTagIds.includes(t.id);
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={active}
            onClick={() => onToggleTag(t.id)}
            className={`rounded-full border px-2.5 py-0.5 transition-colors ${
              active
                ? "border-transparent bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.name}
          </button>
        );
      })}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          onCreateAndToggleTag(draft);
          setDraft("");
        }}
        className="inline-flex"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={registryText("+ tag", lang)}
          className="w-24 rounded-md bg-[var(--bg-hover)] px-2 py-0.5 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
        />
      </form>
    </div>
  );
}
