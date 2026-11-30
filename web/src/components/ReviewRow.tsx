import { RegistryIcon } from "./RegistryIcon";
import { SelectionMarkControl } from "./TaskRowItem";
import { REVIEW_ROW } from "@/lib/reviewRow";
import { LeaveChip, leaveRowAttrs, type RowLeave } from "./LeaveChip";

// The one Review row (docs/REVIEW_SPEC.md §2, #854), for every Review group
// but Faded: the group's icon in the checkbox column, the title, a context
// line of at most `reviewRow.contextMaxLines` lines, a meta line, and on
// Finished work Accept and Send back. No chips. A click opens the task page.

export interface ReviewRowProps {
  title: string;
  /** The group's registry icon token (`destinations.json` review groups). */
  icon: string;
  context: string | null;
  meta: string;
  opacity: number;
  selected: boolean;
  multiSelected: boolean;
  /** Select mode (#841): the selection mark stands in the icon column. */
  selectionMarks: boolean;
  selectLabel: string;
  onToggleSelect: () => void;
  onRowClick: (e: React.MouseEvent) => void;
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
  return (
    <div
      className="septena-settle-row"
      data-fading-out={props.isFadingOut ? "true" : undefined}
      {...leaveRowAttrs(props.leave)}
    >
      <div className="septena-settle-row-inner">
        <div
          data-task-id={props.taskId}
          onClick={props.onRowClick}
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
            <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[var(--text-secondary)]">
              <RegistryIcon token={props.icon} className="h-4 w-4" aria-hidden />
            </span>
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
            <p className="mt-0.5 truncate text-[12px] leading-tight text-[var(--text-muted)]">{props.meta}</p>
            {actions && (
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onAccept();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-[12px] font-medium hover:opacity-90"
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
                  className="rounded-md bg-[var(--bg-hover)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)]"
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
