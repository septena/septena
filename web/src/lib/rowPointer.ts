/**
 * How a task row was activated (#1414). Touch and the keyboard open the task; a mouse or
 * trackpad click only selects it, and a double-click opens it.
 */
export function isPointerSelectClick(e: { type: string; detail?: number; nativeEvent?: Event }): boolean {
  if (e.type === "keydown" || e.type === "keyup") return false;
  const pointerType = (e.nativeEvent as PointerEvent | undefined)?.pointerType;
  if (pointerType === "mouse") return true;
  if (pointerType === "touch" || pointerType === "pen") return false;
  // No pointer type (older Safari) or a click made by assistive tech: detail 0 is not a real click.
  if (e.detail === 0) return false;
  return typeof window !== "undefined" && !window.matchMedia?.("(pointer: coarse)").matches;
}
