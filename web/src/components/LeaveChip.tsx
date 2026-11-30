import type { ReactNode } from "react";
import type { LeaveExit, LeavePhase } from "@/lib/leave";

// The leave mark (docs/TASK_LEAVE_MOTION_SPEC.md §4.1): the destination chip
// that takes the place of a row's trailing cluster while the row holds and
// exits. globals.css animates it from `data-leave-travel` and the row phase.

export interface RowLeaveChip {
  /** The destination's registry icon, or the project or area glyph as the sidebar draws it. */
  icon: ReactNode;
  label: string;
  /** Where the chip travels in from: forward chips come from the leading side, Today chips the reverse. */
  travel: "forward" | "back" | "none";
}

/** A row that is leaving its list: the exit shape, the beat, and the chip when the row is marked. */
export interface RowLeave {
  exit: LeaveExit;
  phase: LeavePhase;
  chip: RowLeaveChip | null;
}

/** The data attributes the settle row wrapper carries for a leave (globals.css reads them). */
export function leaveRowAttrs(leave: RowLeave | null | undefined): Record<string, string> {
  if (!leave) return {};
  return { "data-leave-exit": leave.exit, "data-leave-phase": leave.phase };
}

export function LeaveChip({ chip, phase }: { chip: RowLeaveChip; phase: LeavePhase }): ReactNode {
  return (
    <span
      className="septena-leave-chip inline-flex min-w-0 max-w-[14rem] shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]"
      data-leave-travel={chip.travel}
      data-leave-phase={phase}
      aria-hidden="true"
    >
      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">{chip.icon}</span>
      <span className="truncate">{chip.label}</span>
    </span>
  );
}
