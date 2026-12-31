import type { ReactNode } from "react";
import { SelectionMarkControl } from "./TaskRowItem";
import { REVIEW_ROW } from "@/lib/reviewRow";
import { LeaveChip, leaveRowAttrs, type RowLeave } from "./LeaveChip";
import type { TrackedLink } from "@/lib/tracked";
import { ChevronRight, ExternalLink, FileText, Star } from "lucide-react";

// The decision-first Review row (docs/REVIEW_SPEC.md §2.1, #854, v2), for every
// Review group except Faded: NO leading checkbox (except Select mode), top
// metadata pill strip (text-only agent pill, question header, urgent deadline,
// star), unwrapped decision headline on Questions & Finished work, tappable
// URL/ref links, artifact cue, and inline row actions.

export interface ReviewInlineOption {
  label: string;
  description?: string | null;
  recommended?: boolean;
  onSelect: () => void;
}

export interface ReviewRowProps {
  /** Primary headline: the question or hand-off note when inverted, else task title. */
  title: string;
  /** True when the headline is a decision (question / hand-off note): never truncated. */
  decisionHeadline?: boolean;
  /** Secondary line: task title when inverted, else context line. */
  context: string | null;
  /** Lines the context may take; the registry's number when omitted. */
  contextMaxLines?: number;
  meta: string;
  /** Text-only agent pill (e.g. "Claude Code", "From your Claude"). No sparkles. */
  agentLabel?: string | null;
  /** Short header chip on a Question ("Auth method"). */
  questionHeader?: string | null;
  /** Red deadline pill when due today or overdue. */
  urgentDeadline?: string | null;
  starred?: boolean;
  /** The agent just handed this row back: it slides into Finished work. */
  handBack?: boolean;
  /** Issue / PR reference link (Tracked, Finished work, Questions) or bare URL. */
  trackedLink?: TrackedLink | null;
  /** Finished work artifact title cue; clicking opens the task page. */
  artifactTitle?: string | null;
  /** Finished work attached image preview rendered between the note and Accept (#1915). */
  imagePreview?: ReactNode;
  opacity: number;
  selected: boolean;
  multiSelected: boolean;
  /** Select mode (#841): the selection mark stands in the leading column. */
  selectionMarks: boolean;
  selectLabel: string;
  onToggleSelect: () => void;
  /** A row with no page to open (a level offer) has none: only its buttons act. */
  onRowClick?: (e: React.MouseEvent) => void;
  /** A double-click opens the task; a single mouse click only selects it (#1414). */
  onRowDoubleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  isFadingOut?: boolean;
  /** The row is leaving Review (docs/TASK_LEAVE_MOTION_SPEC.md §4). */
  leave?: RowLeave | null;
  taskId: string;
  /** Finished work only: Accept, then Send back. */
  actions?: {
    acceptLabel: string;
    sendBackLabel: string;
    onAccept: () => void;
    onSendBack: () => void;
  };
  /** Single-select Questions: full-width inline option buttons + full-size Other…. */
  inlineOptions?: {
    recommendedLabel: string;
    otherLabel: string;
    options: ReviewInlineOption[];
    onOther: () => void;
  };
  /** Waiting (Got It Back), Stopped (Resume), or multi-question (Answer). */
  singleAction?: {
    label: string;
    prominent?: boolean;
    onClick: () => void;
  };
}

const CONTEXT_CLAMP = REVIEW_ROW.contextMaxLines;

export function ReviewRow(props: ReviewRowProps) {
  const { actions, inlineOptions, singleAction } = props;
  const hasTopPills = Boolean(props.agentLabel || props.questionHeader || props.urgentDeadline || props.starred);

  return (
    <div
      className="septena-settle-row"
      data-fading-out={props.isFadingOut ? "true" : undefined}
      data-hand-back={props.handBack ? "true" : undefined}
      {...leaveRowAttrs(props.leave)}
    >
      <div className="septena-settle-row-inner">
        <div
          data-task-id={props.taskId}
          onClick={props.onRowClick}
          onDoubleClick={props.onRowDoubleClick}
          onContextMenu={props.onContextMenu}
          role={props.onRowClick ? "button" : undefined}
          tabIndex={props.onRowClick ? 0 : undefined}
          style={{ opacity: props.opacity }}
          onKeyDown={(e) => {
            if (e.key === "Enter") props.onRowClick?.(e as unknown as React.MouseEvent);
          }}
          className={`group relative flex w-full items-start gap-2.5 px-3.5 py-3.5 text-left transition-colors ${
            props.onRowClick ? "cursor-pointer" : ""
          } ${
            props.selected || props.multiSelected
              ? "bg-[var(--bg-selected)]"
              : props.onRowClick
                ? "hover:bg-[var(--bg-hover)]"
                : ""
          }`}
        >
          {props.selectionMarks && (
            <SelectionMarkControl
              isSelected={props.multiSelected}
              label={props.selectLabel}
              onToggle={(e) => {
                e.stopPropagation();
                props.onToggleSelect();
              }}
            />
          )}
          <div className="min-w-0 flex-1">
            {hasTopPills && (
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                {props.agentLabel && (
                  <span className="rounded-full bg-[var(--bg-hover)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {props.agentLabel}
                  </span>
                )}
                {props.questionHeader && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
                    style={{ backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)" }}
                  >
                    {props.questionHeader}
                  </span>
                )}
                {props.urgentDeadline && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      color: "var(--overdue-red)",
                      backgroundColor: "color-mix(in srgb, var(--overdue-red) 12%, transparent)",
                    }}
                  >
                    {props.urgentDeadline}
                  </span>
                )}
                {props.starred && (
                  <Star
                    className="h-3 w-3"
                    style={{ color: "var(--today-accent)", fill: "var(--today-accent)" }}
                    aria-hidden
                  />
                )}
              </div>
            )}

            <p
              className={`text-[15px] leading-[1.35] text-[var(--text-primary)] ${
                props.decisionHeadline ? "" : "line-clamp-2"
              }`}
            >
              {props.title}
            </p>

            {props.context && (
              <p
                className={`mt-1 text-[13px] leading-snug text-[var(--text-secondary)] ${
                  props.decisionHeadline ? "truncate" : ""
                }`}
                style={
                  props.decisionHeadline
                    ? undefined
                    : {
                        display: "-webkit-box",
                        WebkitBoxOrient: "vertical",
                        WebkitLineClamp: props.contextMaxLines ?? CONTEXT_CLAMP,
                        overflow: "hidden",
                      }
                }
              >
                {props.context}
              </p>
            )}

            <p className="mt-1 truncate text-[12px] leading-tight text-[var(--text-secondary)] opacity-85">
              {props.meta}
            </p>

            {props.trackedLink && (
              <a
                href={props.trackedLink.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                className="mt-1.5 inline-flex max-w-full items-center gap-1 text-[12px] leading-tight text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline"
              >
                <span className="truncate">{props.trackedLink.label}</span>
                <ExternalLink className="h-[11px] w-[11px] shrink-0" aria-hidden />
              </a>
            )}

            {props.artifactTitle && (
              <div className="mt-2">
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-[var(--bg-hover)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]">
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{props.artifactTitle}</span>
                </span>
              </div>
            )}

            {props.imagePreview}

            {actions && (
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onAccept();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium hover:opacity-90"
                  style={{ color: "var(--accent-check)" }}
                >
                  {actions.acceptLabel}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onSendBack();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {actions.sendBackLabel}
                </button>
              </div>
            )}

            {inlineOptions && (
              <div className="mt-3 flex flex-col gap-2">
                {inlineOptions.options.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      opt.onSelect();
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                    className={`w-full rounded-[11px] border px-3.5 py-3 text-left transition-colors ${
                      opt.recommended
                        ? "border-[var(--accent)]/45 text-[var(--accent)] hover:opacity-95"
                        : "border-[var(--border-subtle)] bg-[var(--bg-hover)]/50 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                    style={
                      opt.recommended
                        ? { backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" }
                        : undefined
                    }
                  >
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className="text-[13px] font-medium leading-snug">{opt.label}</span>
                      {opt.recommended && (
                        <span className="text-[11px] opacity-80">{inlineOptions.recommendedLabel}</span>
                      )}
                    </div>
                    {opt.description && (
                      <p className="mt-1 text-[12px] leading-snug opacity-80">{opt.description}</p>
                    )}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    inlineOptions.onOther();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="flex w-full items-center justify-between rounded-[11px] border border-[var(--border-subtle)] px-3.5 py-3 text-left text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <span>{inlineOptions.otherLabel}</span>
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden />
                </button>
              </div>
            )}

            {singleAction && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    singleAction.onClick();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className={
                    singleAction.prominent
                      ? "rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium hover:opacity-90"
                      : "rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }
                  style={singleAction.prominent ? { color: "var(--accent-check)" } : undefined}
                >
                  {singleAction.label}
                </button>
              </div>
            )}
          </div>
          {props.leave?.chip && (
            <LeaveChip chip={props.leave.chip} phase={props.leave.phase} />
          )}
        </div>
      </div>
    </div>
  );
}
