// The task page from the registry (docs/TASK_PAGE_SPEC.md §1, #952).
// `surfaces.json` `taskPage.blocks` decides which blocks show at a depth and
// in which order; `taskAttributes` decides the attribute row. The web editor
// (`TaskRowItem.tsx` TaskDetailEditor) renders only what these functions
// return. It writes no section order of its own. Apple and Android read the
// same lists (`RegistrySurfaces.taskPageBlocks`, `RegistryCatalog.taskPageBlocks`).

import { CAPABILITIES, SURFACES_CATALOG, registryText } from "./generated/registries.ts";
import type { TaskRefRow } from "./types.ts";

export type TaskPageDepth = "inline" | "page" | "review";

type RegistryBlock = (typeof SURFACES_CATALOG.taskPage.blocks)[number];
export type TaskPageBlockKind = RegistryBlock["kind"];
export type TaskAttributeId = (typeof SURFACES_CATALOG.taskAttributes)[number]["id"];

export interface TaskPageBlock {
  id: string;
  kind: TaskPageBlockKind;
  featureId: string;
  editOnly: boolean;
  /** The block's own label, localized, or null. */
  label: string | null;
}

export interface TaskPageAttribute {
  id: TaskAttributeId;
  label: string;
  icon: string;
  featureId: string;
}

/** The block kinds the web editor has a renderer for. */
export const WEB_TASK_PAGE_KINDS: readonly TaskPageBlockKind[] = [
  "header",
  "notes",
  "attributes",
  "checklist",
  "attachments",
  "references",
  "conversation",
  "provenance",
  "history",
];

/**
 * The attributes the web attribute row has a control for. Notes, checklist
 * and attachments are blocks of their own, star sits in the header, and
 * Discuss and History are the conversation and history blocks.
 */
export const WEB_TASK_ATTRIBUTE_IDS: readonly TaskAttributeId[] = [
  "when",
  "deadline",
  "reminder",
  "repeat",
  "list",
  "tags",
];

const PLATFORM = "web";

function capabilityStatus(featureId: string, platform: string): string | undefined {
  const row = (CAPABILITIES as Record<string, Record<string, unknown>>)[featureId];
  const status = row?.[platform];
  return typeof status === "string" ? status : undefined;
}

/**
 * The blocks for `depth`, in registry order, that this platform renders. At the
 * inline depth an `inlineWhenStarted` block (the conversation) shows only once
 * the task's conversation has started, as on Apple and Android.
 */
export function taskPageBlocks(
  depth: TaskPageDepth,
  lang = "en",
  renders: readonly TaskPageBlockKind[] = WEB_TASK_PAGE_KINDS,
  platform = PLATFORM,
  conversationStarted = false,
): TaskPageBlock[] {
  const shown = SURFACES_CATALOG.taskPage.blocks
    .filter((b) => (b.depths as readonly string[]).includes(depth))
    .filter((b) => depth !== "inline" || !("inlineWhenStarted" in b && b.inlineWhenStarted === true) || conversationStarted)
    .filter((b) => capabilityStatus(b.featureId, platform) !== "not_applicable")
    .filter((b) => renders.includes(b.kind))
    .map((b) => {
      const label = "label" in b && typeof b.label === "string" ? registryText(b.label, lang) : null;
      return {
        id: b.id,
        kind: b.kind,
        featureId: b.featureId,
        editOnly: "editOnly" in b && b.editOnly === true,
        label,
        leads: "leadsAt" in b && Array.isArray(b.leadsAt) && (b.leadsAt as readonly string[]).includes(depth),
      };
    });
  // A block that `leadsAt` this depth moves up, right after the header
  // (docs/AGENT_QUESTIONS_SPEC.md §2: the question comes first). Same rule as
  // the generated Apple and Android lists.
  const leading = shown.filter((b) => b.leads);
  if (leading.length === 0) return shown.map(stripLeads);
  const rest = shown.filter((b) => !b.leads);
  let headerCount = 0;
  while (headerCount < rest.length && rest[headerCount].kind === "header") headerCount++;
  return [...rest.slice(0, headerCount), ...leading, ...rest.slice(headerCount)].map(stripLeads);
}

function stripLeads({ leads: _leads, ...block }: TaskPageBlock & { leads: boolean }): TaskPageBlock {
  return block;
}

/** The attribute row, in registry order, that this platform renders. Labels localized. */
export function taskPageAttributes(
  lang = "en",
  renders: readonly TaskAttributeId[] = WEB_TASK_ATTRIBUTE_IDS,
  platform = PLATFORM,
): TaskPageAttribute[] {
  return SURFACES_CATALOG.taskAttributes
    .filter((a) => renders.includes(a.id))
    .filter((a) => capabilityStatus(a.featureId, platform) !== "not_applicable")
    .map((a) => ({ id: a.id, label: registryText(a.label, lang), icon: a.icon, featureId: a.featureId }));
}

/**
 * The depth the full page shows (ADR 0029, ADR 0071). A task waiting for the
 * user's review, or with an open agent question (the Answer page), shows the
 * review depth. Edit Task in the page's ••• menu (`editRequested`) goes on to
 * the page depth.
 */
export function taskPageDepth(
  isPage: boolean,
  needsHumanReview: boolean,
  hasOpenQuestion = false,
  editRequested = false,
): TaskPageDepth {
  if (!isPage) return "inline";
  if (editRequested) return "page";
  return needsHumanReview || hasOpenQuestion ? "review" : "page";
}


function blockEntry(kind: TaskPageBlockKind): Record<string, unknown> {
  return (SURFACES_CATALOG.taskPage.blocks.find((b) => b.kind === kind) ?? {}) as Record<string, unknown>;
}

/** A string field of a block (for example the conversation `reviewKicker`), localized. */
export function taskPageBlockText(kind: TaskPageBlockKind, field: string, lang = "en"): string {
  const value = blockEntry(kind)[field];
  return typeof value === "string" ? registryText(value, lang) : "";
}

/** An attribute's label, localized, for an attribute that is not in the attribute row. */
export function taskAttributeLabel(id: TaskAttributeId, lang = "en"): string {
  const entry = SURFACES_CATALOG.taskAttributes.find((a) => a.id === id);
  return entry ? registryText(entry.label, lang) : id;
}

/** The reference field's placeholder (`taskReferences.add.placeholder`). */
export function referencePlaceholder(lang = "en"): string {
  return registryText(SURFACES_CATALOG.taskReferences.add.placeholder, lang);
}

/**
 * A task's references in `position` order, the same order as Apple
 * (`Persistence.inOrder`) and Android (`taskRefs`): a ref with no position
 * goes last, then the older ref first, then the id.
 */
export function orderTaskRefs<T extends Pick<TaskRefRow, "id" | "position" | "createdAt">>(refs: readonly T[]): T[] {
  const pos = (r: T) => (typeof r.position === "number" && Number.isFinite(r.position) ? r.position : Number.POSITIVE_INFINITY);
  return [...refs].sort((a, b) => {
    const pa = pos(a);
    const pb = pos(b);
    if (pa !== pb) return pa < pb ? -1 : 1;
    const ca = String(a.createdAt ?? "");
    const cb = String(b.createdAt ?? "");
    if (ca !== cb) return ca < cb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
