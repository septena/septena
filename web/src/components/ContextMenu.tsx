"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { RegistryIcon } from "./RegistryIcon";

/**
 * The leading icon of a menu row: a registry/icons.json token (an action's
 * `icon`), or a ready glyph (a member avatar). A row with neither keeps the
 * empty column, so every label in the menu starts at the same x.
 */
interface ContextMenuIcon {
  icon?: string;
  glyph?: ReactNode;
}

export type ContextMenuEntry =
  | { kind: "divider" }
  | (ContextMenuIcon & {
      kind: "item";
      label: string;
      shortcut?: string;
      checked?: boolean;
      destructive?: boolean;
      onSelect: () => void;
    })
  | (ContextMenuIcon & {
      kind: "submenu";
      label: string;
      items: ContextMenuEntry[];
    });

function MenuIcon({ icon, glyph }: ContextMenuIcon) {
  return (
    <span aria-hidden className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
      {glyph ?? (icon ? <RegistryIcon token={icon} className="h-3.5 w-3.5 text-[var(--text-secondary)]" /> : null)}
    </span>
  );
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuEntry[];
}

export function ContextMenu({
  menu,
  onClose,
}: {
  menu: ContextMenuState | null;
  onClose: () => void;
}) {
  const [openSubmenuIdx, setOpenSubmenuIdx] = useState<number | null>(null);

  useEffect(() => {
    setOpenSubmenuIdx(null);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const handleClose = () => onClose();
    window.addEventListener("click", handleClose);
    window.addEventListener("scroll", handleClose, true);
    return () => {
      window.removeEventListener("click", handleClose);
      window.removeEventListener("scroll", handleClose, true);
    };
  }, [menu, onClose]);
  useEscapeToClose(Boolean(menu), onClose);

  if (!menu) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.min(menu.x, Math.max(8, vw - 220));
  const top = Math.min(menu.y, Math.max(8, vh - menu.items.length * 32 - 20));
  const flipSubmenuLeft = left + 400 > vw;

  const renderEntry = (entry: ContextMenuEntry, idx: number, inSubmenu = false) => {
    if (entry.kind === "divider") {
      return <div key={`div-${idx}`} className="my-1 border-t border-[var(--border-subtle)]" />;
    }
    if (entry.kind === "submenu") {
      const isOpen = openSubmenuIdx === idx;
      return (
        <div
          key={`sub-${entry.label}-${idx}`}
          className="relative"
          onMouseEnter={() => setOpenSubmenuIdx(idx)}
        >
          <button
            type="button"
            onClick={() => setOpenSubmenuIdx((prev) => (prev === idx ? null : idx))}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
              isOpen
                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <MenuIcon icon={entry.icon} glyph={entry.glyph} />
            <span className="flex-1 truncate pr-2">{entry.label}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          </button>
          {isOpen && (
            <div
              className={`absolute top-0 z-50 min-w-[176px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 shadow-xl ${
                flipSubmenuLeft ? "right-full mr-1" : "left-full ml-1"
              }`}
            >
              {entry.items.map((child, childIdx) => renderEntry(child, childIdx, true))}
            </div>
          )}
        </div>
      );
    }
    return (
      <button
        key={`${entry.label}-${idx}`}
        type="button"
        onMouseEnter={() => {
          if (!inSubmenu) setOpenSubmenuIdx(null);
        }}
        onClick={() => {
          onClose();
          entry.onSelect();
        }}
        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
          entry.destructive
            ? "text-[var(--overdue-red)] hover:bg-[var(--overdue-red)]/10"
            : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        }`}
      >
        <MenuIcon icon={entry.icon} glyph={entry.glyph} />
        <span className="flex-1 truncate pr-2">{entry.label}</span>
        {entry.checked ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
        ) : entry.shortcut ? (
          <span className="font-mono-tabular text-[10px] text-[var(--text-secondary)]">
            {entry.shortcut}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <div
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 min-w-[196px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 shadow-xl"
    >
      {menu.items.map((entry, idx) => renderEntry(entry, idx))}
    </div>
  );
}
