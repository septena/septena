"use client";

// The Inbox header icon and its Inbox zero motion
// (docs/INBOX_ZERO_MOTION_SPEC.md §3). Web form of the SF Symbols replace and
// draw-on effects: the tray swaps to a check mark that draws itself, holds,
// then swaps to the empty tray. It stays inside the header: no overlay. The
// caller gates the motion on the setting and on prefers-reduced-motion;
// globals.css also turns the keyframes off under reduced motion.

import { Check, Inbox } from "lucide-react";

/** `idle`: the tray. `checkmark`: the check mark draws and holds. `empty`: the empty tray before the header leaves. */
export type InboxZeroIconPhase = "idle" | "checkmark" | "empty";

export function InboxZeroIcon({ phase }: { phase: InboxZeroIconPhase }) {
  const className = "h-4 w-4 text-[var(--accent)]";
  if (phase === "checkmark") {
    return <Check key="check" aria-hidden className={`${className} septena-inbox-zero-check`} />;
  }
  if (phase === "empty") {
    return <Inbox key="empty" aria-hidden className={`${className} septena-inbox-zero-replace opacity-60`} />;
  }
  return <Inbox key="full" aria-hidden className={className} />;
}
