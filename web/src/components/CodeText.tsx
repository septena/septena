"use client";

// Shared code-block rendering and copy controls for web notes and conversations (issue #1918).
// Uses the golden-fixture parser (`@/lib/codeBlocks`), the single clipboard helper
// (`@/lib/clipboard`), registry copy ("Copy" / "Copied"), and existing design tokens.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyToClipboard } from "@/lib/clipboard";
import {
  copyableFencedBlocks,
  hasAnyCode,
  isCopyableFencedBlock,
  parseCodeBlocks,
  parseInlineCode,
  type FencedCodeBlock,
} from "@/lib/codeBlocks";
import { registryText } from "@/lib/generated/registries";

interface CopyCodeButtonProps {
  code: string;
  lang: string;
}

export function CopyCodeButton({ code, lang }: CopyCodeButtonProps) {
  const [copied, setCopied] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const copyLabel = registryText("Copy", lang);
  const copiedLabel = registryText("Copied", lang);

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const ok = await copyToClipboard(code);
    if (!ok) return;
    setCopied(true);
    setAnnouncement("");
    window.requestAnimationFrame(() => setAnnouncement(copiedLabel));
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1600);
  };

  return (
    <>
      <button
        type="button"
        onMouseDown={(e) => {
          // Never blur an active notes textarea or move its cursor.
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => void handleCopy(e)}
        aria-label={copied ? copiedLabel : copyLabel}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
          copied
            ? "text-[var(--accent)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        }`}
      >
        {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
        <span>{copied ? copiedLabel : copyLabel}</span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}

interface FencedCodeBlockCardProps {
  block: FencedCodeBlock;
  lang: string;
}

export function FencedCodeBlockCard({ block, lang }: FencedCodeBlockCardProps) {
  const copyable = isCopyableFencedBlock(block);
  const showHeader = Boolean(block.language) || copyable;
  return (
    <div
      data-code-block=""
      onClick={(e) => e.stopPropagation()}
      className="my-1.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-hover)] text-left"
    >
      {showHeader && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1">
          <span className="truncate font-mono text-[10px] text-[var(--text-secondary)]">
            {block.language ?? ""}
          </span>
          {copyable && <CopyCodeButton code={block.code} lang={lang} />}
        </div>
      )}
      {block.code.length > 0 && (
        <pre className="overflow-x-auto px-2.5 py-2 font-mono text-xs leading-relaxed text-[var(--text-primary)] select-text">
          <code>{block.code}</code>
        </pre>
      )}
    </div>
  );
}

interface CodeBlocksCopyStripProps {
  text: string;
  lang: string;
  className?: string;
}

/**
 * Companion fenced-code cards below an editable notes textarea.
 * Renders nothing when the note has no copyable fenced blocks.
 */
export function CodeBlocksCopyStrip({ text, lang, className }: CodeBlocksCopyStripProps) {
  const blocks = useMemo(() => copyableFencedBlocks(text), [text]);
  if (blocks.length === 0) return null;
  return (
    <div className={className ?? "mt-1.5 space-y-1.5"}>
      {blocks.map((block, index) => (
        <FencedCodeBlockCard key={`${index}-${block.language ?? ""}-${block.code.length}`} block={block} lang={lang} />
      ))}
    </div>
  );
}

interface CodeRichTextProps {
  text: string;
  lang: string;
  className?: string;
}

/**
 * Renders read-only text with fenced code blocks (monospace card + Copy button)
 * and inline code spans (monospace styling + Copy in the right-click context menu).
 * Plain text without code renders identically to a plain `<p>`.
 */
export function CodeRichText({ text, lang, className }: CodeRichTextProps) {
  const hasCode = useMemo(() => hasAnyCode(text), [text]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; code: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [inlineCopied, setInlineCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  if (!hasCode) {
    return <p className={className}>{text}</p>;
  }

  const copyLabel = registryText("Copy", lang);
  const copiedLabel = registryText("Copied", lang);
  const blocks = parseCodeBlocks(text);

  const handleCopyInline = async (code: string) => {
    setContextMenu(null);
    const ok = await copyToClipboard(code);
    if (!ok) return;
    setInlineCopied(true);
    setAnnouncement("");
    window.requestAnimationFrame(() => setAnnouncement(copiedLabel));
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      setInlineCopied(false);
      copiedTimerRef.current = null;
    }, 1600);
  };

  return (
    <div className="space-y-1">
      {blocks.map((seg, idx) => {
        if (seg.kind === "fenced") {
          return <FencedCodeBlockCard key={idx} block={seg} lang={lang} />;
        }
        const inlineParts = parseInlineCode(seg.text);
        return (
          <p key={idx} className={className}>
            {inlineParts.map((part, pIdx) =>
              part.kind === "text" ? (
                <span key={pIdx}>{part.text}</span>
              ) : (
                <code
                  key={pIdx}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setContextMenu({ x: e.clientX, y: e.clientY, code: part.code });
                  }}
                  className="rounded bg-[var(--bg-hover)] px-1 py-0.5 font-mono text-[0.92em] text-[var(--text-primary)]"
                >
                  {part.code}
                </code>
              ),
            )}
          </p>
        );
      })}

      {inlineCopied && (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)]">
          <Check className="h-3 w-3" aria-hidden />
          {copiedLabel}
        </span>
      )}

      {contextMenu && (
        <div
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 min-w-[120px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleCopyInline(contextMenu.code)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Copy className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden />
            <span>{copyLabel}</span>
          </button>
        </div>
      )}

      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
