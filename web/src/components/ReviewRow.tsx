import { SelectionMarkControl, TaskCheckboxControl, useCompletionPulse } from "./TaskRowItem";
import { REVIEW_ROW } from "@/lib/reviewRow";
import { LeaveChip, leaveRowAttrs, type RowLeave } from "./LeaveChip";
import type { TrackedLink } from "@/lib/tracked";
import { ExternalLink } from "lucide-react";

// The one Review row (docs/REVIEW_SPEC.md §2, #854, #924), for every Review
// group but Faded: the standard task checkbox, the title, a context line of
// at most `reviewRow.contextMaxLines` lines, a meta line, on Finished work
// Accept and Send back, and on Tracked the issue link. No group icon, no
// chips. A click opens the task page.

export interface ReviewRowProps {
  title: string;
  /** The task is done: the box draws checked while the row settles out. */
  isDone: boolean;
  isProposal: boolean;
  /** An agent just replied after a sync: the corner dot pops (lib/remoteMoments.ts). */
  /** The agent just handed this row back: it slides into Finished work. */
  handBack?: boolean;
  animateCompletion: boolean;
  /** The checkbox: a plain completion, an Accept on Finished work (REVIEW_SPEC §4). */
  onToggleDone: () => void;
  context: string | null;
  meta: string;
  /** Tracked only: the issue the task is filed in (ADR 0066). */
  trackedLink?: TrackedLink | null;
  opacity: number;
  selected: boolean;
  multiSelected: boolean;
  /** Select mode (#841): the selection mark stands in the checkbox column. */
  selectionMarks: boolean;
  selectLabel: string;
  onToggleSelect: () => void;
  onRowClick: (e: React.MouseEvent) => void;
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
}

const CONTEXT_CLAMP = REVIEW_ROW.contextMaxLines;

export function ReviewRow(props: ReviewRowProps) {
  const { actions } = props;
  const justChecked = useCompletionPulse(props.isDone, props.animateCompletion);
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
          role="button"
          tabIndex={0}
          style={{ opacity: props.opacity }}
          onKeyDown={(e) => {
            if (e.key === "Enter") props.onRowClick(e as unknown as React.MouseEvent);
          }}
          className={`group relative flex w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition-colors ${
            props.selected || props.multiSelected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
          }`}
        >
          {props.selectionMarks ? (
            <SelectionMarkControl
              isSelected={props.multiSelected}
              label={props.selectLabel}
              onToggle={(e) => {
                e.stopPropagation();
                props.onToggleSelect();
              }}
            />
          ) : (
            <TaskCheckboxControl
              isDone={props.isDone}
              isCancelled={false}
              isProposal={props.isProposal}
              hasCornerDot={false}
              justChecked={justChecked}
              onToggle={(e) => {
                e.stopPropagation();
                props.onToggleDone();
              }}
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-[15px] leading-[1.3] text-[var(--text-primary)]">{props.title}</p>
            {props.context && (
              <p
                className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]"
                style={{
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: CONTEXT_CLAMP,
                  overflow: "hidden",
                }}
              >
                {props.context}
              </p>
            )}
            <p className="mt-0.5 truncate text-[12px] leading-tight text-[var(--text-secondary)]">{props.meta}</p>
            {props.trackedLink && (
              <a
                href={props.trackedLink.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                className="mt-0.5 inline-flex max-w-full items-center gap-1 text-[12px] leading-tight text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline"
              >
                <span className="truncate">{props.trackedLink.label}</span>
                <ExternalLink className="h-[11px] w-[11px] shrink-0" aria-hidden />
              </a>
            )}
            {actions && (
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onAccept();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium hover:opacity-90"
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
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  {actions.sendBackLabel}
                </button>
              </div>
            )}
          </div>
          {props.leave?.chip && (
            // A Review row has no trailing cluster: the chip stands at the trailing edge (§4.1).
            <LeaveChip chip={props.leave.chip} phase={props.leave.phase} />
          )}
        </div>
      </div>
    </div>
  );
}
