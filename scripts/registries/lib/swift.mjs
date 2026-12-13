import * as L10N from "../l10n.mjs";

export const swiftStr = (s) => JSON.stringify(s);
// Localized registry copy (ADR 0020). Set once the strings are collected.
export let BY_KEY = null;
export function setByKey(value) {
  BY_KEY = value;
}

// Rules, limits and patterns that only the server enforces. The Apple client
// never reads them, so Swift does not get them (the reader check in
// `scripts/registries/readers.mjs` fails on generated code nobody reads).
// TypeScript gets every key; Kotlin skips the server-only rules too.
export const SERVER_ONLY = new Set([
  "agentRunBudget", "claimTtlDefaultSeconds", "claimTtlMaxSeconds",
  "tombstoneTtlDays", "clientOpTtlDays", "changeLogTtlDays",
  "attachmentPointerMax", "maxUserAttachmentBytes", "time24",
  // Abuse ceilings (ADR 0092): the server counts and refuses; the apps read
  // show the refusal (prompts taskLimit and ceilingReached).
  "maxProjectsPerAccount", "maxAreasPerAccount", "maxTagsPerAccount",
  "maxTurnsPerTask", "maxAttachmentsPerTask",
]);
export const L = (s, obj, field) => L10N.swiftLookup(BY_KEY, s, obj?.l10nKeys?.[field] ?? s);
export const LOpt = (s, obj, field) => (s === undefined || s === null ? "nil" : L(s, obj, field));
export const swiftOptStr = (s) => (s === undefined || s === null ? "nil" : JSON.stringify(s));
export const camelId = (s) => s.replace(/[._-]+([a-zA-Z0-9])/g, (_, c) => c.toUpperCase());
export const SWIFT_KEYWORDS = new Set([
  "associatedtype", "class", "deinit", "enum", "extension", "fileprivate", "func", "import",
  "init", "inout", "internal", "let", "open", "operator", "private", "precedencegroup",
  "protocol", "public", "rethrows", "static", "struct", "subscript", "typealias", "var",
  "break", "case", "catch", "continue", "default", "defer", "do", "else", "fallthrough",
  "for", "guard", "if", "in", "repeat", "return", "throw", "switch", "where", "while",
  "as", "false", "is", "nil", "self", "Self", "super", "throws", "true", "try",
]);
export const swiftCaseName = (id) => camelId(id);
export const swiftCaseDecl = (id) => {
  const name = swiftCaseName(id);
  return SWIFT_KEYWORDS.has(name) ? `\`${name}\`` : name;
};
export const swiftCaseRef = (id) => `.${swiftCaseName(id)}`;

export function appleKeycaps(sc) {
  const caps = [];
  if (sc.modifiers.includes("ctrl")) caps.push("⌃");
  if (sc.modifiers.includes("alt")) caps.push("⌥");
  if (sc.modifiers.includes("shift")) caps.push("⇧");
  if (sc.modifiers.includes("primary")) caps.push("⌘");
  const keyMap = { delete: "⌫", escape: "esc", return: "↩", space: "space", tab: "tab" };
  caps.push(keyMap[sc.key] ?? sc.key.toUpperCase());
  return caps;
}
