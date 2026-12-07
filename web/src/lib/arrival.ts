// Arrival motion: a row or notice that appears on a list already on screen
// opens its space and fades in, so nothing below it jumps. It is the leave
// collapse played forward, over the same registry/tokens.json
// motion.leave.exitMs. Under Reduce Motion it appears at rest. No React here;
// the component is `Arrival`, the task rows call `playArrival` directly.

import { DESIGN_TOKENS } from "./generated/registries.ts";

export const ARRIVAL_MS = DESIGN_TOKENS.motion.leave.exitMs;

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Plays the arrival on `el`, a `display: grid` box with one child that has
 * `min-height: 0` (`.septena-settle-row`, `.septena-arrival`). The box sets
 * `data-arriving` while it plays, so CSS clips the child.
 */
export function playArrival(el: HTMLElement): Animation | null {
  if (typeof el.animate !== "function" || reducedMotion()) return null;
  el.dataset.arriving = "true";
  const animation = el.animate(
    [
      { gridTemplateRows: "0fr", opacity: 0 },
      { gridTemplateRows: "1fr", opacity: 1 },
    ],
    { duration: ARRIVAL_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
  );
  const done = () => {
    delete el.dataset.arriving;
  };
  animation.addEventListener("finish", done);
  animation.addEventListener("cancel", done);
  return animation;
}
