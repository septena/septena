import { escapeHtml } from "../util.js";
import { DESIGN_TOKENS } from "../generated/registries.js";

// One look for every mail Septena sends: the beta mails (beta.ts), the
// lifecycle mails (lifecycleMails.ts), the sign-in code (emailSignIn.ts) and
// the agent sign-up confirmation (agentSignup.ts). A full HTML document with
// a text part, the mark and a footer scores better with spam filters than a
// bare fragment (#1253).

export const MAIL_SITE = "https://septena.app";
export const MAIL_BRAND = DESIGN_TOKENS.fruitAccents.find((a) => a.id === "persimmon") ?? { light: "#E05212", dark: "#FF7738" };

export interface Mail { subject: string; text: string; html: string }

/// One block of a mail: plain text and its HTML. `[label](url)` becomes a
/// link; `**x**` becomes bold. `small` is a footer line. `code` is a one-time
/// code, set large and spaced, and plain on its own line in the text part.
export type Block = { p: string } | { ol: string[] } | { ul: string[] } | { button: string; href: string } | { small: string } | { code: string };

export function renderMail(subject: string, blocks: Block[]): Mail {
  const inline = (s: string) => escapeHtml(s)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => `<a href="${href}" style="color:${MAIL_BRAND.light}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  const plain = (s: string) => s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)").replace(/\*\*([^*]+)\*\*/g, "$1");
  const text = blocks.map((b) =>
    "p" in b ? plain(b.p)
      : "small" in b ? plain(b.small)
        : "code" in b ? b.code
        : "ol" in b ? b.ol.map((x, i) => `${i + 1}. ${plain(x)}`).join("\n")
          : "ul" in b ? b.ul.map((x) => `- ${plain(x)}`).join("\n")
            : `${b.button}: ${b.href}`,
  ).join("\n\n");
  const list = (tag: "ol" | "ul", items: string[]) =>
    `<${tag} style="margin:0 0 16px;padding-left:20px">${items.map((x) => `<li style="margin:0 0 8px">${inline(x)}</li>`).join("")}</${tag}>`;
  const body = blocks.map((b) =>
    "p" in b ? `<p style="margin:0 0 16px">${inline(b.p)}</p>`
      : "small" in b ? `<p style="margin:24px 0 0;font-size:13px;color:#74706a">${inline(b.small)}</p>`
        : "code" in b ? `<p style="margin:0 0 16px;font-size:30px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,Menlo,Consolas,monospace">${escapeHtml(b.code)}</p>`
        : "ol" in b ? list("ol", b.ol)
          : "ul" in b ? list("ul", b.ul)
            : `<p style="margin:4px 0 20px"><a href="${b.href}" style="display:inline-block;background:${MAIL_BRAND.light};color:#fff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:999px">${escapeHtml(b.button)}</a></p>`,
  ).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#fbfaf8"><div style="max-width:520px;margin:0 auto;padding:32px 20px;font:16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;color:#1d1b19">
<p style="margin:0 0 24px"><img src="${MAIL_SITE}/icon.svg" width="28" height="28" alt="Septena"></p>
${body}</div></body></html>`;
  return { subject, text, html };
}
