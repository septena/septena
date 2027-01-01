"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { TaskDetailEditor, type TaskRowItemProps } from "./TaskRowItem";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { registryText } from "@/lib/generated/registries";
import type { TaskPageHostMode } from "@/lib/taskPage";

interface TaskPageDrawerProps {
  open: boolean;
  mode: TaskPageHostMode;
  itemProps: TaskRowItemProps | null;
  language: string;
  onClose: () => void;
}

/**
 * Task Page host (ADR 0029, `docs/TASK_PAGE_SPEC.md` §2, ⌥⌘I):
 * - At the wide breakpoint (`mode === "pane"`), renders as a docked trailing
 *   pane beside the list with no backdrop so the list stays interactive and
 *   selection swaps the task in place.
 * - Below the wide breakpoint (`mode === "drawer"`), renders as a modal
 *   slide-over drawer with a backdrop.
 *
 * TaskDetailEditor renders the page depth of `taskPage.blocks`
 * (`src/lib/taskPage.ts`), so the order is the registry's.
 */
export function TaskPageDrawer({ open, mode, itemProps, language, onClose }: TaskPageDrawerProps) {
  const asideRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const handleClose = () => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (active instanceof HTMLElement && asideRef.current?.contains(active)) {
      active.blur();
    }
    onClose();
  };

  useEscapeToClose(open, handleClose);

  const taskId = itemProps?.task.id ?? null;
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [taskId]);

  if (!open || !itemProps) return null;

  const panelContent = (
    <>
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
          <span>{registryText("Task", language)}</span>
          {itemProps.containerLabel && (
            <>
              <span>·</span>
              <span className="truncate font-normal normal-case text-[var(--text-secondary)]">
                {itemProps.containerLabel}
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          aria-label={registryText("Close task page", language)}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-5">
        <TaskDetailEditor key={itemProps.task.id} props={itemProps} isPageMode />
      </div>
    </>
  );

  if (mode === "pane") {
    return (
      <aside
        ref={asideRef}
        aria-label={registryText("Task", language)}
        data-task-page-host="pane"
        className="flex h-full w-96 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] xl:w-[420px]"
      >
        {panelContent}
      </aside>
    );
  }

  return (
    <div
      data-task-page-host="drawer"
      className="fixed inset-0 z-40 flex justify-end bg-black/25"
      onClick={handleClose}
    >
      <aside
        ref={asideRef}
        aria-label={registryText("Task", language)}
        className="flex h-full w-full max-w-lg flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {panelContent}
      </aside>
    </div>
  );
}
