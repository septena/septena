// One clipboard write for every Copy button on the web (#1251).
//
// `navigator.clipboard.writeText` is refused when the page is not focused,
// not a secure context, or (Safari) not inside the user's click. A refused
// write used to be swallowed, so the button did nothing, or a later "Copied"
// claimed a copy that never happened. This helper tries the async API, then
// the older `execCommand("copy")` on a hidden textarea, and says whether the
// text reached the clipboard. Call it directly in the click handler, before
// any other `await`.

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea path.
  }
  return copyWithTextarea(text);
}

function copyWithTextarea(text: string): boolean {
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  const previous = document.activeElement as HTMLElement | null;
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  previous?.focus?.();
  return ok;
}
