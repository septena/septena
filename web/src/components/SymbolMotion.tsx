"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SYMBOL_MOTION, symbolMotionClass, type SymbolMomentId } from "@/lib/symbolMotion";

/**
 * Wraps an icon and plays its symbol-motion moment (`registry/tokens.json`
 * `motion.symbols`). `change` moments play once each time `value` changes
 * (never on mount); with `whenTrue`, only when the value turns true.
 * `appear` moments play once on mount. `active` moments run while `active`
 * is true. globals.css drops every class under prefers-reduced-motion.
 */
export function SymbolMotion({
  moment,
  value,
  whenTrue = false,
  active,
  className,
  children,
}: {
  moment: SymbolMomentId;
  value?: unknown;
  whenTrue?: boolean;
  active?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const trigger = SYMBOL_MOTION.moments[moment].trigger;
  const [plays, setPlays] = useState(0);
  const last = useRef(value);
  useEffect(() => {
    if (Object.is(last.current, value)) return;
    last.current = value;
    if (whenTrue && !value) return;
    setPlays((n) => n + 1);
  }, [value, whenTrue]);

  const playing =
    trigger === "appear" ? true : trigger === "active" ? active === true : plays > 0;
  const classes = ["septena-sym", playing ? symbolMotionClass(moment) : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  // A new key remounts the span, which restarts the CSS animation.
  return (
    <span key={trigger === "change" ? plays : undefined} className={classes}>
      {children}
    </span>
  );
}
