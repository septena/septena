import ONBOARD_MARKDOWN from "../../onboard.md";
import SOURCE_PROMPTS from "../../../registry/source-prompts.json";
import PROPOSE_FROM_EMAIL from "../../../skills/propose-from-email/SKILL.md";
import PROPOSE_FROM_MEETINGS from "../../../skills/propose-from-meetings/SKILL.md";
import PROPOSE_FROM_CHAT from "../../../skills/propose-from-chat/SKILL.md";
import PROPOSE_FROM_ISSUES from "../../../skills/propose-from-issues/SKILL.md";
import type { Prompt } from "../rpc.js";

// MCP prompts served by the api.septena.app connector (#124,
// docs/PROJECT_NOTES_SPEC.md §7). The prompt text lives in `backend/onboard.md`
// so `GET /onboard.md` and the MCP prompt `onboard_septena` never diverge.

export { ONBOARD_MARKDOWN };

export interface PromptMessage {
  role: "user" | "assistant";
  content: { type: "text"; text: string };
}

export interface PromptResult {
  description: string;
  messages: PromptMessage[];
}

export const ONBOARD_PROMPT_NAME = "onboard_septena";

const ONBOARD_DESCRIPTION =
  "Populate your Septena account with real areas (with context and emoji), projects (with briefs), and tasks, " +
  "starting from what your agent already knows about you, or a short conversation if starting fresh.";

/// The source skills (registry/source-prompts.json, #501). The skill file is
/// the prompt, so the prompt and septena.app/skills/<id>/SKILL.md never
/// diverge. gen-registries checks that every skill in the registry has a file;
/// this map must name each one.
const SOURCE_SKILL_TEXT: Record<string, string> = {
  "propose-from-email": PROPOSE_FROM_EMAIL,
  "propose-from-meetings": PROPOSE_FROM_MEETINGS,
  "propose-from-chat": PROPOSE_FROM_CHAT,
  "propose-from-issues": PROPOSE_FROM_ISSUES,
};

interface SourceSkill { id: string; prompt: string; title: string; description: string }
const SOURCE_SKILLS: SourceSkill[] = (SOURCE_PROMPTS as { skills: SourceSkill[] }).skills;
for (const k of SOURCE_SKILLS) {
  if (!SOURCE_SKILL_TEXT[k.id]) throw new Error(`prompts.ts: no text for source skill ${k.id}`);
}

export const PROMPTS: Prompt[] = [
  {
    name: ONBOARD_PROMPT_NAME,
    title: "Set up Septena",
    description: ONBOARD_DESCRIPTION,
    arguments: [
      {
        name: "focus",
        description: "Optional starting context, areas to focus on, or a pasted list of tasks.",
        required: false,
      },
    ],
  },
  ...SOURCE_SKILLS.map((k) => ({
    name: k.prompt,
    title: k.title,
    description: k.description,
    arguments: [
      {
        name: "focus",
        description: "Optional: a person, a project or a time window to look at first.",
        required: false,
      },
    ],
  })),
];

/// Strip YAML frontmatter when delivering the skill body inside a prompt turn.
function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, "").trim();
}

export function getPrompt(name: string, args?: Record<string, unknown>): PromptResult | null {
  const focus = typeof args?.focus === "string" ? args.focus.trim() : "";
  let body: string;
  let description: string;
  let heading: string;
  if (name === ONBOARD_PROMPT_NAME) {
    body = stripFrontmatter(ONBOARD_MARKDOWN);
    description = ONBOARD_DESCRIPTION;
    heading = "Starting context from the user";
  } else {
    const skill = SOURCE_SKILLS.find((k) => k.prompt === name);
    if (!skill) return null;
    body = stripFrontmatter(SOURCE_SKILL_TEXT[skill.id]);
    description = skill.description;
    heading = "Look at this first";
  }
  const text = focus ? `${body}\n\n## ${heading}\n\n${focus}` : body;
  return { description, messages: [{ role: "user", content: { type: "text", text } }] };
}
