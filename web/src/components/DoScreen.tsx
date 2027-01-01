"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { ACTIONS_CATALOG, DESTINATIONS, SURFACES_CATALOG, registryText } from "@/lib/generated/registries";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import {
  doCountForTask,
  doMinutes,
  doRingFill,
  formatDoLength,
  hasChecklist,
  lastDoNote,
  type DoState,
} from "@/lib/doing";
import type { ChecklistItemRow, DoSessionRow, TaskRow } from "@/lib/types";
import { anchorOf, type DateBoardAnchor } from "./DateBoard";
import { RegistryIcon } from "./RegistryIcon";
import { TaskDetailEditor, type TaskRowItemProps } from "./TaskRowItem";
import { formatShortcutKeycaps } from "./KeyboardShortcutsModal";
import type { TaskPageBlockKind } from "@/lib/taskPage";

// The Do screen (docs/DO_SPEC.md §4, issue #522): one task now, the list away.
// Every word comes from the registry (`surfaces.json` `doing`, `actions.json` `do.*`).

const DOING = SURFACES_CATALOG.doing;
const ACTIONS = ACTIONS_CATALOG.actions;
const REVIEW_DESTINATION = DESTINATIONS.find((d) => d.id === "review")!;
/** The task page blocks of the Details, in order (`doing.screen.details.blocks`). */
const DETAIL_KINDS = DOING.screen.details.blocks as readonly TaskPageBlockKind[];

function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

function actionTitle(id: keyof typeof ACTIONS, lang: string): string {
  return registryText(ACTIONS[id].title, lang);
}

/** A clock that moves the shown minute and the ring. Whole minutes only, so a slow tick is enough. */
function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** The overlay that holds the Do screen and the two short panels after an exit. It fades in, never jumps. */
function DoLayer({ children }: { children: ReactNode }) {
  return (
    <div className="septena-do-in fixed inset-0 z-40 flex flex-col overflow-y-auto bg-[var(--bg-canvas)]">
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-6 py-6 md:py-10">{children}</div>
    </div>
  );
}

// surface-part: doing.showList (the button; Escape is useEscapeToClose in each panel)
function ShowListButton({ lang, onShowList }: { lang: string; onShowList: () => void }) {
  return (
    <div className="flex">
      <button
        type="button"
        onClick={onShowList}
        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <RegistryIcon token={ACTIONS["do.showList"].icon} className="h-3.5 w-3.5" />
        {actionTitle("do.showList", lang)}
      </button>
    </div>
  );
}

/** The thin ring around the time. It empties over a planned length, or fills once an hour. Never red. */
function TimeRing({ fill, children, onClick, label }: { fill: number; children: ReactNode; onClick: () => void; label: string }) {
  const r = 46;
  const circumference = 2 * Math.PI * r;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="relative mx-auto flex h-48 w-48 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--border-subtle)" strokeWidth="1.5" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fill)}
          style={{ transition: "stroke-dashoffset 900ms linear" }}
        />
      </svg>
      {children}
    </button>
  );
}

export interface DoScreenProps {
  doing: DoState;
  task: TaskRow | null;
  /** The task page's own props, for the Details (its blocks render through `TaskDetailEditor`). */
  details: TaskRowItemProps | null;
  lang: string;
  checklistItems: readonly ChecklistItemRow[];
  doSessions: readonly DoSessionRow[];
  onDone: () => void;
  onStop: () => void;
  onLater: (anchor: DateBoardAnchor) => void;
  onShowList: () => void;
  onSetLength: (minutes: number | null) => void;
  onAddStep: (title: string) => void;
  onCapture: (text: string) => void;
}

export function DoScreen(props: DoScreenProps) {
  const { doing, task, lang } = props;
  // Show List (Esc) leaves the screen, not the Do (§4).
  useEscapeToClose(true, props.onShowList);
  const now = useNow();
  const [lengthsOpen, setLengthsOpen] = useState(doing.plannedMinutes === null);
  const [stepDraft, setStepDraft] = useState("");
  const [capture, setCapture] = useState("");
  // Details (#1509): closed each time a Do starts (the screen is keyed by the
  // session), never kept.
  const [detailsOpen, setDetailsOpen] = useState(false);

  // do.toggleDetails (⌥⌘J, Ctrl+Alt+J): the global key handler stands down
  // while the Do screen shows, so the screen binds its own key.
  useEffect(() => {
    const shortcut = ACTIONS["do.toggleDetails"].shortcut;
    const onKeyDown = (e: KeyboardEvent) => {
      const primary = e.metaKey || e.ctrlKey;
      if (!primary || !e.altKey || e.shiftKey || e.code !== `Key${shortcut.key.toUpperCase()}`) return;
      e.preventDefault();
      setDetailsOpen((open) => !open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // A length picked on another device closes the chips here too.
  useEffect(() => {
    if (doing.plannedMinutes !== null) setLengthsOpen(false);
  }, [doing.plannedMinutes]);

  const minutes = doMinutes(doing, now);
  const noChecklist = !hasChecklist(props.checklistItems, doing.taskId);
  const note = lastDoNote(props.doSessions, doing.taskId);
  const count = doCountForTask(props.doSessions, doing.taskId);
  const own = task?.durationMinutes;
  const lengths = [...DOING.lengths] as number[];
  if (typeof own === "number" && own >= 1 && own <= 240 && !lengths.includes(own)) lengths.push(own);
  lengths.sort((a, b) => a - b);

  const pickLength = (value: number | null) => {
    props.onSetLength(value);
    setLengthsOpen(false);
  };

  return (
    <DoLayer>
      <ShowListButton lang={lang} onShowList={props.onShowList} />

      <div className="mt-6 flex flex-1 flex-col gap-6">
        {/* surface-part: doing.title */}
        <div className="flex flex-col items-start gap-2">
          <h1 className="text-2xl font-semibold leading-tight text-[var(--text-primary)] md:text-3xl">{doing.title}</h1>
          {/* surface-part: doing.details (the control; the key is do.toggleDetails above) */}
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
            title={`${registryText(detailsOpen ? ACTIONS["do.toggleDetails"].activeTitle : ACTIONS["do.toggleDetails"].title, lang)} (${formatShortcutKeycaps(ACTIONS["do.toggleDetails"].shortcut, isMacPlatform()).join(isMacPlatform() ? "" : "+")})`}
            className="-ml-2 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {registryText(DOING.screen.details.title, lang)}
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${detailsOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4 py-2">
          {/* surface-part: doing.time */}
          <TimeRing
            fill={doRingFill(doing, now)}
            onClick={() => setLengthsOpen((open) => !open)}
            label={registryText(DOING.screen.length.title, lang)}
          >
            <span className="text-3xl font-light tabular-nums text-[var(--text-primary)]">{formatDoLength(minutes, lang)}</span>
          </TimeRing>
          {/* surface-part: doing.lengths */}
          <div
            className="grid w-full transition-[grid-template-rows,opacity] duration-200 ease-out"
            style={{ gridTemplateRows: lengthsOpen ? "1fr" : "0fr", opacity: lengthsOpen ? 1 : 0 }}
          >
            <div className="overflow-hidden">
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {lengths.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => pickLength(value)}
                    className={`rounded-full px-3 py-1 text-sm ${
                      doing.plannedMinutes === value
                        ? "bg-[var(--bg-selected)] text-[var(--text-primary)]"
                        : "bg-[var(--bg-pill)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {registryText(DOING.screen.length.option.format, lang, { count: value })}
                  </button>
                ))}
                {doing.plannedMinutes !== null && (
                  <button
                    type="button"
                    onClick={() => pickLength(null)}
                    className="rounded-full bg-[var(--bg-pill)] px-3 py-1 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {registryText(DOING.screen.length.noneTitle.title, lang)}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* The details open in place under the time, so the time stays in view. */}
        <div
          className="grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
          style={{ gridTemplateRows: detailsOpen ? "1fr" : "0fr", opacity: detailsOpen ? 1 : 0 }}
          aria-hidden={!detailsOpen}
          inert={!detailsOpen}
        >
          <div className="overflow-hidden">
            <div className="flex flex-col gap-4">
              {/* surface-part: doing.lastTime */}
              {note ? (
                <div className="text-sm text-[var(--text-secondary)]">
                  <div className="text-xs font-medium uppercase tracking-wide">{registryText(DOING.screen.lastTime.title, lang)}</div>
                  <p className="mt-1 text-[var(--text-primary)]">{note}</p>
                </div>
              ) : count >= 2 ? (
                <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">
                  {registryText(DOING.screen.count.format.other, lang, { count })}
                </p>
              ) : null}

              {/* surface-part: doing.firstStep (with no checklist, in place of the checklist block) */}
              {noChecklist && (
                <input
                  value={stepDraft}
                  onChange={(e) => setStepDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    const title = stepDraft.trim();
                    if (!title) return;
                    props.onAddStep(title);
                    setStepDraft("");
                  }}
                  placeholder={registryText(DOING.screen.firstStep.title, lang)}
                  className="w-full bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
                />
              )}

              {/* surface-part: doing.detailsBlocks (the task page's own blocks, in registry order) */}
              {props.details && (
                <TaskDetailEditor
                  props={props.details}
                  isPageMode
                  onlyKinds={DETAIL_KINDS.filter((kind) => kind !== "checklist" || !noChecklist)}
                />
              )}
            </div>
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-3">
          {/* surface-part: doing.capture */}
          <input
            value={capture}
            onChange={(e) => setCapture(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              const text = capture.trim();
              if (!text) return;
              props.onCapture(text);
              setCapture("");
            }}
            placeholder={registryText(DOING.screen.capture.placeholder, lang)}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)]"
          />
          {/* surface-part: doing.done */}
          <button
            type="button"
            onClick={props.onDone}
            className="w-full rounded-xl bg-[var(--accent)] py-3 text-base font-semibold"
            style={{ color: "var(--accent-check)" }}
          >
            {actionTitle("do.done", lang)}
          </button>
          <div className="grid grid-cols-2 gap-3">
            {/* surface-part: doing.stop */}
            <button
              type="button"
              onClick={props.onStop}
              className="rounded-xl bg-[var(--bg-pill)] py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {actionTitle("do.stop", lang)}
            </button>
            {/* surface-part: doing.later */}
            <button
              type="button"
              onClick={(e: MouseEvent<HTMLButtonElement>) => props.onLater(anchorOf(e.currentTarget))}
              className="rounded-xl bg-[var(--bg-pill)] py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {actionTitle("do.later", lang)}
            </button>
          </div>
        </div>
      </div>
    </DoLayer>
  );
}

// surface-part: doing.afterDone
/** After Done: one line, then one next task from Today, not started (issue #522 item 7). */
export function DoAfterDone({
  next,
  lang,
  onDoNext,
  onShowList,
}: {
  next: TaskRow | null;
  lang: string;
  onDoNext: (task: TaskRow) => void;
  onShowList: () => void;
}) {
  useEscapeToClose(true, onShowList);
  return (
    <DoLayer>
      <ShowListButton lang={lang} onShowList={onShowList} />
      <div className="mt-16 flex flex-col gap-5">
        <p className="text-lg text-[var(--text-primary)]">
          {registryText(next ? DOING.screen.afterDone.title : DOING.screen.afterDone.empty.title, lang)}
        </p>
        {next && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3">
            <span className="min-w-0 truncate text-base text-[var(--text-primary)]">{next.title}</span>
            <button
              type="button"
              onClick={() => onDoNext(next)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--bg-pill)] px-3 py-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RegistryIcon token={ACTIONS["task.do"].icon} className="h-4 w-4" />
              {actionTitle("task.do", lang)}
            </button>
          </div>
        )}
      </div>
    </DoLayer>
  );
}

// surface-part: doing.stopNote
/** After Stop for Now: one optional field, "Where did you stop?". Closing it is fine (§4). */
export function DoStopNote({ lang, onAnswer }: { lang: string; onAnswer: (note: string | null) => void }) {
  const [note, setNote] = useState("");
  useEscapeToClose(true, () => onAnswer(null));
  return (
    <DoLayer>
      <div className="mt-16 flex flex-col gap-4">
        <label className="text-lg text-[var(--text-primary)]" htmlFor="do-stop-note">
          {registryText(DOING.stopNote.title, lang)}
        </label>
        <textarea
          id="do-stop-note"
          autoFocus
          rows={3}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-base text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onAnswer(null)}
            className="rounded-lg px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            {registryText(DOING.stopNote.dismissTitle, lang)}
          </button>
          <button
            type="button"
            onClick={() => onAnswer(note)}
            className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium"
            style={{ color: "var(--accent-check)" }}
          >
            {registryText(DOING.stopNote.confirmTitle, lang)}
          </button>
        </div>
      </div>
    </DoLayer>
  );
}

/**
 * The notice (§5): one line at the top of every list while a Do is open and
 * this tab does not show the Do screen. No pulse, no color, no dismissal. A
 * stale Do asks once instead (§2.2).
 */
export function DoNotice({
  doing,
  lang,
  onOpenMenu,
}: {
  doing: DoState;
  lang: string;
  onOpenMenu: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const now = useNow(5000);
  // surface-part: doing.notice doing.noticeStale (the menu with the exits is in SeptenaApp.tsx)
  const line = doing.isStale
    ? registryText(DOING.stale.format, lang, { title: doing.title })
    : registryText(DOING.notice.format, lang, { title: doing.title });
  return (
    <button
      type="button"
      onClick={onOpenMenu}
      className="mb-4 flex w-full items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 px-4 py-2.5 text-left text-xs hover:bg-[var(--bg-hover)]"
    >
      <RegistryIcon token={ACTIONS["task.do"].icon} className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
      <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">{line}</span>
      {!doing.isStale && (
        <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">{formatDoLength(doMinutes(doing, now), lang)}</span>
      )}
    </button>
  );
}

// surface-part: doing.needsYou
/**
 * After any exit from a Do, when agent requests came in during it (docs/DO_SPEC.md §4):
 * one line in the notice slot that opens Review, and can be dismissed.
 */
export function DoNeedsYouNotice({
  count,
  lang,
  onOpenReview,
  onDismiss,
}: {
  count: number;
  lang: string;
  onOpenReview: () => void;
  onDismiss: () => void;
}) {
  if (count <= 0) return null;
  const line = registryText(DOING.needsYou.format.other, lang, { count });
  const reviewLabel = registryText(REVIEW_DESTINATION.title, lang);
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 px-4 py-2.5 text-xs">
      <button
        type="button"
        onClick={onOpenReview}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:opacity-80"
      >
        <RegistryIcon token={REVIEW_DESTINATION.icon} className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
        <span className="truncate font-medium text-[var(--text-primary)]">{line}</span>
      </button>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenReview}
          className="rounded-md bg-[var(--bg-selected)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          {reviewLabel}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-label={registryText(SURFACES_CATALOG.notices.dismissTitle, lang)}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
