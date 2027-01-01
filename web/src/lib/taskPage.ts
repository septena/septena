// The task page from the registry (docs/TASK_PAGE_SPEC.md §1, #952).
// `surfaces.json` `taskPage.blocks` decides which blocks show at a depth and
// in which order; `taskAttributes` decides the attribute row. The web editor
// (`TaskRowItem.tsx` TaskDetailEditor) renders only what these functions
// return. It writes no section order of its own. Apple and Android read the
// same lists (`RegistrySurfaces.taskPageBlocks`, `RegistryCatalog.taskPageBlocks`).

import { ACTIONS_CATALOG, CAPABILITIES, SURFACES_CATALOG, registryText } from "./generated/registries.ts";
import type { TaskRefRow, TaskRow } from "./types.ts";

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

/** A field label from `taskDetail.fields` (e.g. `interval`), localized. */
export function taskDetailField(key: string, lang = "en"): string {
  const fields = (SURFACES_CATALOG.taskDetail as { fields: Record<string, string> }).fields;
  const value = fields[key];
  return typeof value === "string" ? registryText(value, lang) : "";
}

/**
 * Toggle an embedded attribute picker on the task page (docs/TASK_PAGE_SPEC.md §3):
 * at most one picker is open at a time; activating the open row folds it closed.
 */
export function togglePagePicker(
  current: TaskAttributeId | null,
  target: TaskAttributeId,
): TaskAttributeId | null {
  return current === target ? null : target;
}

/**
 * Escape layering for embedded pickers on the task page: closes an expanded
 * sub-calendar first, then closes the open attribute picker, and only lets
 * Escape close the page when no embedded picker is open.
 */
export function escapePagePicker(state: {
  openPicker: TaskAttributeId | null;
  calendarOpen: boolean;
}): { openPicker: TaskAttributeId | null; calendarOpen: boolean; handled: boolean } {
  if (state.calendarOpen) {
    return { openPicker: state.openPicker, calendarOpen: false, handled: true };
  }
  if (state.openPicker !== null) {
    return { openPicker: null, calendarOpen: false, handled: true };
  }
  return { openPicker: null, calendarOpen: false, handled: false };
}

/**
 * Wide window breakpoint (`lg` = 1024px) where the task page docks as a
 * trailing split pane beside the list (`docs/TASK_PAGE_SPEC.md` §2).
 */
export const WIDE_TASK_PANE_MIN_WIDTH = 1024;
export const WIDE_TASK_PANE_MEDIA_QUERY = `(min-width: ${WIDE_TASK_PANE_MIN_WIDTH}px)`;

export type TaskPageHostMode = "pane" | "drawer";

/**
 * Decides whether the task page renders as a docked trailing pane beside the
 * list (`"pane"`) or as a modal slide-over drawer (`"drawer"`).
 */
export function taskPageHostMode(viewportWidth: number): TaskPageHostMode {
  return viewportWidth >= WIDE_TASK_PANE_MIN_WIDTH ? "pane" : "drawer";
}

/**
 * On a wide window (`"pane"`), an open task page follows single-row selection
 * changes in the list (`docs/TASK_PAGE_SPEC.md` §2). Below the breakpoint
 * (`"drawer"`), while closed, or during multi-select / empty selection, the
 * open page ID stays unchanged.
 */
export function followTaskPageSelection(params: {
  mode: TaskPageHostMode;
  openTaskPageId: string | null;
  selectedTaskId: string | null;
  selectedCount: number;
}): string | null {
  const { mode, openTaskPageId, selectedTaskId, selectedCount } = params;
  if (mode !== "pane" || openTaskPageId === null) return openTaskPageId;
  if (selectedCount !== 1 || !selectedTaskId) return openTaskPageId;
  return selectedTaskId;
}

/**
 * Computes the next task page ID when `task.toggleInfo` (⌥⌘I) runs:
 * hides the pane/drawer if open, otherwise opens the selected task.
 */
export function toggleTaskPageInfo(params: {
  openTaskPageId: string | null;
  selectedTaskId: string | null;
}): string | null {
  if (params.openTaskPageId !== null) return null;
  return params.selectedTaskId;
}

/**
 * Full layered Escape sequence on the task page: sub-calendar -> embedded
 * picker -> task page pane/drawer. When the page is already closed, Escape is
 * not handled here so the list's own Escape runs.
 */
export function escapeTaskPage(state: {
  openTaskPageId: string | null;
  openPicker: TaskAttributeId | null;
  calendarOpen: boolean;
}): {
  openTaskPageId: string | null;
  openPicker: TaskAttributeId | null;
  calendarOpen: boolean;
  handled: boolean;
} {
  if (state.openTaskPageId === null) {
    return { openTaskPageId: null, openPicker: null, calendarOpen: false, handled: false };
  }
  const pickerStep = escapePagePicker({
    openPicker: state.openPicker,
    calendarOpen: state.calendarOpen,
  });
  if (pickerStep.handled) {
    return {
      openTaskPageId: state.openTaskPageId,
      openPicker: pickerStep.openPicker,
      calendarOpen: pickerStep.calendarOpen,
      handled: true,
    };
  }
  return { openTaskPageId: null, openPicker: null, calendarOpen: false, handled: true };
}

/**
 * On the page depth (docs/TASK_PAGE_SPEC.md §3), the conversation renders
 * inside the Discuss card under the attribute rows rather than as a separate
 * top-level block. Mirrors Android's `conversationInAttributes` and Apple's
 * `TaskComposer`.
 */
export function conversationInAttributesCard(
  depth: TaskPageDepth,
  blocks: readonly Pick<TaskPageBlock, "kind">[],
): boolean {
  if (depth !== "page") return false;
  return blocks.some((b) => b.kind === "attributes") && blocks.some((b) => b.kind === "conversation");
}

export interface ReminderPreset {
  id: string;
  label: string;
  date: Date;
}

/**
 * Quick presets for the embedded Reminder picker, matching Apple's
 * `ReminderPickerSheet` and Android's `TaskReminderPicker`:
 * in 1 hour, tonight 18:00 (while > 15 min away), and tomorrow 09:00.
 */
export function reminderPresets(now: Date, lang = "en"): ReminderPreset[] {
  const base = new Date(now.getTime());
  base.setSeconds(0, 0);
  const inOneHour = new Date(base.getTime() + 60 * 60_000);
  const presets: ReminderPreset[] = [
    {
      id: "reminderInOneHour",
      label: taskDetailControl("reminderInOneHour", lang),
      date: inOneHour,
    },
  ];
  const tonight = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 18, 0, 0, 0);
  if (tonight.getTime() > base.getTime() + 15 * 60_000) {
    presets.push({
      id: "reminderTonight",
      label: taskDetailControl("reminderTonight", lang),
      date: tonight,
    });
  }
  const tomorrow = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 9, 0, 0, 0);
  presets.push({
    id: "reminderTomorrow",
    label: taskDetailControl("reminderTomorrow", lang),
    date: tomorrow,
  });
  return presets;
}

/** Split an ISO timestamp (or fallback Date) into local `YYYY-MM-DD` and `HH:MM`. */
export function localDateTimeParts(
  iso: string | null | undefined,
  fallback: Date,
): { day: string; time: string } {
  const parsed = iso ? new Date(iso) : null;
  const dt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : fallback;
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    day: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`,
    time: `${pad(dt.getHours())}:${pad(dt.getMinutes())}`,
  };
}

/** Combine local `YYYY-MM-DD` and `HH:MM` into an ISO-8601 timestamp, or null if invalid. */
export function combineLocalDateTime(day: string, time: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(time.trim());
  if (!dm || !tm) return null;
  const y = Number(dm[1]);
  const m = Number(dm[2]);
  const d = Number(dm[3]);
  const hh = Number(tm[1]);
  const mm = Number(tm[2]);
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt.toISOString();
}

/** Formatted Reminder row value on the task page (snooze wins), or "No reminder". */
export function formatReminderValue(
  reminderAt: string | null | undefined,
  snoozedUntil: string | null | undefined,
  todayYMD: string,
  lang = "en",
): string {
  const raw = snoozedUntil || reminderAt;
  if (!raw) return taskDetailControl("reminderNone", lang);
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return taskDetailControl("reminderNone", lang);
  const pad = (n: number) => String(n).padStart(2, "0");
  const localDay = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  const timeText = dt.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (localDay === todayYMD) return timeText;
  const dateText = dt.toLocaleDateString(lang, { weekday: "short", month: "short", day: "numeric" });
  return `${dateText}, ${timeText}`;
}

/** Clamp a repeat interval to the canonical 1..99 integer range. */
export function clampRepeatInterval(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(99, Math.trunc(value)));
}

const REPEAT_UNIT_TITLES: Record<string, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  year: "Yearly",
};

/** Formatted Repeat row value on the task page. */
export function repeatSummaryLabel(
  task: Pick<TaskRow, "recurrenceUnit" | "recurrenceInterval" | "recurrencePaused">,
  lang = "en",
): string {
  if (!task.recurrenceUnit) return registryText("No repeat", lang);
  const interval = clampRepeatInterval(task.recurrenceInterval ?? 1);
  const unitEntry = SURFACES_CATALOG.taskDetail.repeatUnits.find((u) => u.value === task.recurrenceUnit);
  const base =
    interval > 1 && unitEntry
      ? `${interval} × ${registryText(unitEntry.title, lang)}`
      : registryText(REPEAT_UNIT_TITLES[task.recurrenceUnit] ?? task.recurrenceUnit, lang);
  return task.recurrencePaused ? `${base} · ${registryText("Paused", lang)}` : base;
}
