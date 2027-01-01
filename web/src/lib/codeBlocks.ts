// Shared code-extraction rule for notes and conversations (issue #1918).
// Verified against `registry/shell-conformance/code-blocks.json` on Apple,
// Web, Android, Windows, and Linux.

export interface FencedCodeBlock {
  language: string | null;
  code: string;
}

export type CodeBlockSegment =
  | { kind: "text"; text: string }
  | { kind: "fenced"; language: string | null; code: string };

export type CodeInlineSegment =
  | { kind: "text"; text: string }
  | { kind: "code"; code: string };

export function isCopyableFencedBlock(block: FencedCodeBlock): boolean {
  return block.code.trim().length > 0;
}

function normalizeNewlines(raw: string): string {
  return raw.includes("\r") ? raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n") : raw;
}

function parseOpeningFence(line: string): { ticks: number; language: string | null } | null {
  let idx = 0;
  while (idx < line.length && idx < 3 && line[idx] === " ") {
    idx += 1;
  }
  let ticks = 0;
  while (idx + ticks < line.length && line[idx + ticks] === "`") {
    ticks += 1;
  }
  if (ticks < 3) return null;
  const infoRaw = line.slice(idx + ticks);
  if (infoRaw.includes("`")) return null;
  const info = infoRaw.replace(/^[ \t]+|[ \t]+$/g, "");
  if (info.length === 0) return { ticks, language: null };
  const spaceIdx = info.search(/[ \t]/);
  const lang = spaceIdx === -1 ? info : info.slice(0, spaceIdx);
  return { ticks, language: lang || null };
}

function isClosingFence(line: string, minTicks: number): boolean {
  let idx = 0;
  while (idx < line.length && idx < 3 && line[idx] === " ") {
    idx += 1;
  }
  let ticks = 0;
  while (idx + ticks < line.length && line[idx + ticks] === "`") {
    ticks += 1;
  }
  if (ticks < minTicks) return false;
  for (let rest = idx + ticks; rest < line.length; rest++) {
    if (line[rest] !== " " && line[rest] !== "\t") return false;
  }
  return true;
}

function findClosingFence(lines: string[], start: number, minTicks: number): number {
  for (let j = start; j < lines.length; j++) {
    if (isClosingFence(lines[j], minTicks)) return j;
  }
  return -1;
}

function findClosingBackticks(text: string, start: number, ticks: number): number {
  let j = start;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\n") return -1;
    if (ch === "`") {
      let run = 0;
      while (j + run < text.length && text[j + run] === "`") {
        run += 1;
      }
      if (run === ticks) return j;
      j += run;
      continue;
    }
    j += 1;
  }
  return -1;
}

/** Splits `raw` into prose `text` segments and `fenced` code blocks. */
export function parseCodeBlocks(raw: string): CodeBlockSegment[] {
  if (!raw) return [];
  const normalized = normalizeNewlines(raw);
  const lines = normalized.split("\n");
  const segments: CodeBlockSegment[] = [];
  const textLines: string[] = [];

  const flushText = () => {
    if (textLines.length === 0) return;
    segments.push({ kind: "text", text: textLines.join("\n") });
    textLines.length = 0;
  };

  let i = 0;
  while (i < lines.length) {
    const opener = parseOpeningFence(lines[i]);
    if (opener) {
      const closeIdx = findClosingFence(lines, i + 1, opener.ticks);
      if (closeIdx !== -1) {
        flushText();
        const code = lines.slice(i + 1, closeIdx).join("\n");
        segments.push({ kind: "fenced", language: opener.language, code });
        i = closeIdx + 1;
        continue;
      }
    }
    textLines.push(lines[i]);
    i += 1;
  }
  flushText();
  return segments;
}

/** Splits prose into `text` and inline `code` spans (never crosses newlines). */
export function parseInlineCode(raw: string): CodeInlineSegment[] {
  if (!raw) return [];
  const segments: CodeInlineSegment[] = [];
  let buffer = "";

  const flushText = () => {
    if (!buffer) return;
    segments.push({ kind: "text", text: buffer });
    buffer = "";
  };

  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "\\" && i + 1 < raw.length && raw[i + 1] === "`") {
      buffer += "\\`";
      i += 2;
      continue;
    }
    if (raw[i] === "`") {
      let ticks = 0;
      while (i + ticks < raw.length && raw[i + ticks] === "`") {
        ticks += 1;
      }
      const searchStart = i + ticks;
      const closeStart = findClosingBackticks(raw, searchStart, ticks);
      if (closeStart !== -1) {
        let content = raw.slice(searchStart, closeStart);
        if (
          content.length >= 2 &&
          content[0] === " " &&
          content[content.length - 1] === " " &&
          /[^ ]/.test(content)
        ) {
          content = content.slice(1, -1);
        }
        if (content.length > 0) {
          flushText();
          segments.push({ kind: "code", code: content });
          i = closeStart + ticks;
          continue;
        }
      }
      buffer += "`".repeat(ticks);
      i += ticks;
      continue;
    }
    buffer += raw[i];
    i += 1;
  }
  flushText();
  return segments;
}

/** All fenced blocks with non-whitespace code ready to copy. */
export function copyableFencedBlocks(raw: string): FencedCodeBlock[] {
  if (!raw || !raw.includes("```")) return [];
  const out: FencedCodeBlock[] = [];
  for (const seg of parseCodeBlocks(raw)) {
    if (seg.kind === "fenced" && isCopyableFencedBlock(seg)) {
      out.push({ language: seg.language, code: seg.code });
    }
  }
  return out;
}

/** All inline code strings in order across non-fenced text segments. */
export function inlineCodes(raw: string): string[] {
  if (!raw || !raw.includes("`")) return [];
  const out: string[] = [];
  for (const seg of parseCodeBlocks(raw)) {
    if (seg.kind !== "text") continue;
    for (const part of parseInlineCode(seg.text)) {
      if (part.kind === "code") out.push(part.code);
    }
  }
  return out;
}

/** True when `raw` has at least one fenced block or inline code span. */
export function hasAnyCode(raw: string): boolean {
  if (!raw || !raw.includes("`")) return false;
  for (const seg of parseCodeBlocks(raw)) {
    if (seg.kind === "fenced") return true;
    for (const part of parseInlineCode(seg.text)) {
      if (part.kind === "code") return true;
    }
  }
  return false;
}
