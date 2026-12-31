"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Inbox } from "lucide-react";
import { DESIGN_TOKENS } from "@/lib/generated/registries";
import { useEscapeToClose } from "@/lib/useEscapeToClose";

/** The rows' size, gap and hold (registry `tokens.json` `movePicker`, #1665). */
const MOVE_PICKER = DESIGN_TOKENS.movePicker;

export interface MovePickerTarget {
  /** Null is the "no container" row (No Area, or the Inbox for a task). */
  id: string | null;
  title: string;
  emoji?: string | null;
  /** A ready list glyph (a project's ring), drawn in place of the emoji. */
  glyph?: ReactNode;
  /** Optional group key; transitions between groups render a divider (and optional header). */
  group?: string;
  /** Heading label shown above the first visible row of this group. */
  groupLabel?: string;
}

interface MovePickerDialogProps {
  title: string;
  subtitle?: string;
  targets: MovePickerTarget[];
  currentId: string | null;
  searchPlaceholder: string;
  onPick: (id: string | null) => void;
  onClose: () => void;
}

/**
 * The Move… picker: a type-to-filter list of destinations. Project ▸ Move…
 * (`project.move`) opens it with No Area and the areas, like the Move sheet on
 * the other platforms. A task's Move… (`task.move`, the last row of the row
 * menu's Move submenu, first in it, and ⇧⌘M) opens it with the Inbox, every
 * area and every project. Arrows move the selection, Return picks, Escape
 * closes. A pick runs at once, shows the row as selected for
 * `movePicker.selectedHoldMs`, then closes. It mounts when it opens.
 */
export function MovePickerDialog({
  title,
  subtitle,
  targets,
  currentId,
  searchPlaceholder,
  onPick,
  onClose,
}: MovePickerDialogProps) {
  // The rows as they were when the picker opened: the move changes the tasks,
  // and the picked row must stay while the picker holds.
  const [shownTargets] = useState(targets);
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? shownTargets.filter((t) => t.title.toLowerCase().includes(q)) : shownTargets;
  }, [shownTargets, query]);
  const currentIndex = rows.findIndex((t) => t.id === currentId);
  const [active, setActive] = useState(currentIndex >= 0 ? currentIndex : 0);
  const activeIndex = Math.min(active, Math.max(rows.length - 1, 0));
  useEscapeToClose(true, onClose);

  // The row just picked (undefined: none yet; null is the "no container" row).
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const choose = (target: MovePickerTarget | undefined) => {
    if (!target || picked !== undefined) return;
    if (target.id === currentId) {
      onClose();
      return;
    }
    setPicked(target.id);
    onPick(target.id);
    closeTimer.current = setTimeout(onClose, MOVE_PICKER.selectedHoldMs);
  };
  const isMarked = (target: MovePickerTarget) => (picked !== undefined ? target.id === picked : target.id === currentId);
  const rowStyle = {
    "--row-h": `${MOVE_PICKER.rowHeight}px`,
    "--touch-h": `${MOVE_PICKER.touchTarget}px`,
  } as CSSProperties;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive(Math.min(activeIndex + 1, rows.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive(Math.max(activeIndex - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(rows[activeIndex]);
          }
        }}
      >
        <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">{title}</h2>
          {subtitle && <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">{subtitle}</p>}
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder={searchPlaceholder}
            className="mt-3 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto py-1.5 text-sm" style={{ rowGap: MOVE_PICKER.rowGap }}>
          {rows.map((target, idx) => {
            const prevGroup = idx > 0 ? rows[idx - 1].group : undefined;
            const startsGroup = target.group !== undefined && target.group !== prevGroup;
            const groupChanged = idx > 0 && target.group !== prevGroup;
            return (
              <li key={target.id ?? "none"}>
                {groupChanged && <div className="my-1 border-t border-[var(--border-subtle)]" />}
                {startsGroup && target.groupLabel && (
                  <div className="px-5 pt-1.5 pb-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                    {target.groupLabel}
                  </div>
                )}
                <button
                  type="button"
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => choose(target)}
                  style={rowStyle}
                  className={`flex min-h-[var(--row-h)] w-full items-center gap-2.5 px-5 text-left text-[var(--text-primary)] [@media(pointer:coarse)]:min-h-[var(--touch-h)] ${
                    idx === activeIndex ? "bg-[var(--bg-hover)]" : ""
                  }`}
                >
                  <span className="flex w-5 justify-center text-[var(--text-secondary)]">
                    {target.glyph ?? (target.id === null ? <Inbox className="h-3.5 w-3.5" /> : (target.emoji || "•"))}
                  </span>
                  <span className={`flex-1 truncate ${isMarked(target) ? "font-semibold" : ""}`}>
                    {target.title}
                  </span>
                  {isMarked(target) && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
