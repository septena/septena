/**
 * Whether a collapsed caret sits on the last VISUAL line of a textarea, so a
 * wrapped paragraph still moves the caret down. A textarea gives no line
 * positions: a hidden copy with the same text styles is measured instead.
 */
export function isCaretOnLastLine(field: HTMLTextAreaElement): boolean {
  const { selectionStart, selectionEnd, value } = field;
  if (selectionStart !== selectionEnd) return false;
  if (value.indexOf("\n", selectionEnd) !== -1) return false;
  const style = window.getComputedStyle(field);
  const mirror = document.createElement("div");
  for (const property of [
    "font-family", "font-size", "font-weight", "font-style", "letter-spacing",
    "line-height", "text-transform", "text-indent", "word-spacing", "tab-size",
    "padding-left", "padding-right",
  ]) {
    mirror.style.setProperty(property, style.getPropertyValue(property));
  }
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    boxSizing: "border-box",
    width: `${field.clientWidth}px`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  const caret = document.createElement("span");
  const end = document.createElement("span");
  caret.textContent = "​";
  end.textContent = "​";
  mirror.append(value.slice(0, selectionEnd), caret, value.slice(selectionEnd), end);
  document.body.appendChild(mirror);
  const onLast = caret.offsetTop === end.offsetTop;
  mirror.remove();
  return onLast;
}
