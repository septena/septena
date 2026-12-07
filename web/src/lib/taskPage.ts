// The task page from the registry (docs/TASK_PAGE_SPEC.md §1, #952).
// `surfaces.json` `taskPage.blocks` decides which blocks show at a depth and
// in which order; `taskAttributes` decides the attribute row. The web editor
// (`TaskRowItem.tsx` TaskDetailEditor) renders only what these functions
// return. It writes no section order of its own. Apple and Android read the
// same lists (`RegistrySurfaces.taskPageBlocks`, `RegistryCatalog.taskPageBlocks`).

import { ACTIONS_CATALOG, CAPABILITIES, SURFACES_CATALOG, registryText } from "./generated/registries.ts";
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

/**
 * The attributes the web quick editor has a control for (docs/TASK_DISCLOSURE_SPEC.md):
 * icons, folded rows and ⋯ items. Paste is a composer chip; History is page only.
 */
export const WEB_INLINE_ATTRIBUTE_IDS: readonly TaskAttributeId[] = [
  "when",
  "deadline",
  "reminder",
  "repeat",
  "star",
  "list",
  "tags",
  "checklist",
  "attachments",
  "discuss",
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
  shownKinds: ReadonlySet<TaskPageBlockKind> | null = null,
): TaskPageBlock[] {
  const shown = SURFACES_CATALOG.taskPage.blocks
    .filter((b) => (b.depths as readonly string[]).includes(depth))
    .filter((b) => depth !== "inline" || !("inlineWhenStarted" in b && b.inlineWhenStarted === true) || conversationStarted || shownKinds?.has(b.kind))
    // docs/TASK_DISCLOSURE_SPEC.md: inline, an `inlineWhenSet` block shows only
    // when it has content or the person opened it (`shownKinds`). null: no filter.
    .filter((b) => depth !== "inline" || !("inlineWhenSet" in b && b.inlineWhenSet === true) || shownKinds === null || shownKinds.has(b.kind))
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

export type TaskAttributeInlineTier = "field" | "icon" | "folded" | "more" | "page";

function attributeEntry(id: TaskAttributeId): Record<string, unknown> | undefined {
  return SURFACES_CATALOG.taskAttributes.find((a) => a.id === id) as Record<string, unknown> | undefined;
}

/** Where an attribute sits in the quick editor when it has no value (docs/TASK_DISCLOSURE_SPEC.md). */
export function inlineTier(id: TaskAttributeId): TaskAttributeInlineTier {
  return (attributeEntry(id)?.inline as TaskAttributeInlineTier | undefined) ?? "page";
}

/** The attribute whose picker holds this one (Deadline and Remind fold into When), or null. */
export function foldsInto(id: TaskAttributeId): TaskAttributeId | null {
  return (attributeEntry(id)?.foldsInto as TaskAttributeId | undefined) ?? null;
}

/**
 * The attributes of one inline tier, in registry order, that this platform
 * renders (`renders`) and that ship here. Labels localized.
 */
export function inlineAttributes(
  tier: TaskAttributeInlineTier,
  lang = "en",
  renders: readonly TaskAttributeId[] = WEB_INLINE_ATTRIBUTE_IDS,
  platform = PLATFORM,
): TaskPageAttribute[] {
  return SURFACES_CATALOG.taskAttributes
    .filter((a) => inlineTier(a.id) === tier && renders.includes(a.id))
    .filter((a) => capabilityStatus(a.featureId, platform) !== "not_applicable")
    .map((a) => ({ id: a.id, label: registryText(a.label, lang), icon: a.icon, featureId: a.featureId }));
}

/**
 * The attributes folded into `host`, in registry order. Labels localized.
 * `withoutBoardRows`: leave out the ones the When picker already has a
 * `taskDateBoard` row for (Repeat), so the picker adds rows only for the rest.
 */
export function foldedAttributes(
  host: TaskAttributeId,
  lang = "en",
  withoutBoardRows = false,
  renders: readonly TaskAttributeId[] = WEB_INLINE_ATTRIBUTE_IDS,
  platform = PLATFORM,
): TaskPageAttribute[] {
  const actions = ACTIONS_CATALOG.actions as unknown as Record<string, { opensAttribute?: string }>;
  const boardOwned = new Set(
    (SURFACES_CATALOG.taskDateBoard.rows as unknown as readonly { action?: string }[])
      .map((r) => (r.action ? actions[r.action]?.opensAttribute : undefined))
      .filter((id): id is string => typeof id === "string"),
  );
  return SURFACES_CATALOG.taskAttributes
    .filter((a) => foldsInto(a.id) === host && renders.includes(a.id))
    .filter((a) => !withoutBoardRows || !boardOwned.has(a.id))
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

/**
 * Claude counts as connected when the account has at least one agent connection (the
 * backend cannot tell which one is Claude): the rule on every platform. `agents.count`
 * is not used: it only counts agents used in the last 30 days.
 */
export function claudeConnected(access: { connections: readonly unknown[] }): boolean {
  return access.connections.length > 0;
}

/** A line of the task detail controls (`taskDetail.controls`, for example `conversationConnectFirst`), localized. */
export function taskDetailControl(key: string, lang = "en"): string {
  const controls = (SURFACES_CATALOG.taskDetail as { controls: Record<string, string> }).controls;
  const value = controls[key];
  return typeof value === "string" ? registryText(value, lang) : "";
}

/**
 * The line under a provider turn that names who wrote it (`taskPage.conversation`
 * turnFrom…). Empty for a turn with no model or a name the registry does not know.
 */
export function turnProviderLine(provider: string | null | undefined, lang = "en"): string {
  const field = provider === "onDevice" ? "turnFromOnDevice" : provider === "claude" ? "turnFromClaude" : provider === "applePCC" ? "turnFromCloud" : null;
  return field ? taskPageBlockText("conversation", field, lang) : "";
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
