// Device-local UI preferences keyed identically to registry/settings.json storageKey values.

import { SETTINGS_REGISTRY } from "@/lib/generated/registries";

export interface WebDisplayPrefs {
  appearanceMode: "system" | "light" | "dark";
  textSizeStep: number;
  language: string;
  todayGroupByList: boolean;
  todayShowCompleted: boolean;
  reviewFadedExpanded: boolean;
  reviewTrackedExpanded: boolean;
  tasksShowFaded: boolean;
  sidebarCounts: boolean;
  loggingAnimationsEnabled: boolean;
  /** Settings ▸ Display ▸ "Inbox zero animation" (docs/INBOX_ZERO_MOTION_SPEC.md §7). */
  inboxZeroMotionEnabled: boolean;
  /** Settings ▸ "Suggest where to file": the Inbox filing pill and menu pick (lib/filingSuggestions). */
  tasksFilingSuggestions: boolean;
  aiMode: "onDeviceOnly" | "auto" | "useMyClaude";
  /** The floating beta feedback button (SUPPORT_SPEC §11.2), shown only for a beta tester. */
  betaFeedbackButton: boolean;
}

export const DEFAULT_WEB_PREFS: WebDisplayPrefs = {
  appearanceMode: "system",
  textSizeStep: 0,
  language: "en",
  todayGroupByList: true,
  todayShowCompleted: true,
  reviewFadedExpanded: false,
  reviewTrackedExpanded: false,
  tasksShowFaded: true,
  sidebarCounts: true,
  loggingAnimationsEnabled: true,
  inboxZeroMotionEnabled: SETTINGS_REGISTRY.keys.inboxZeroMotionEnabled.default,
  tasksFilingSuggestions: SETTINGS_REGISTRY.keys.tasksFilingSuggestions.default,
  aiMode: "auto",
  betaFeedbackButton: SETTINGS_REGISTRY.keys.betaFeedbackButton.default,
};

const KEYS = {
  appearanceMode: "septena.appearance.mode",
  textSizeStep: "septena.display.textSizeStep",
  language: "septena.web.language",
  todayGroupByList: "septena.today.groupByList",
  todayShowCompleted: "septena.today.showCompleted",
  reviewFadedExpanded: "septena.web.reviewFadedExpanded",
  reviewTrackedExpanded: "septena.web.reviewTrackedExpanded",
  tasksShowFaded: "septena.tasks.showFaded",
  sidebarCounts: SETTINGS_REGISTRY.keys.sidebarCounts.storageKey,
  loggingAnimationsEnabled: "septena.ui.loggingAnimations",
  inboxZeroMotionEnabled: SETTINGS_REGISTRY.keys.inboxZeroMotionEnabled.storageKey,
  tasksFilingSuggestions: SETTINGS_REGISTRY.keys.tasksFilingSuggestions.storageKey,
  aiMode: "septena.ai.mode",
  betaFeedbackButton: SETTINGS_REGISTRY.keys.betaFeedbackButton.storageKey,
} as const;

/** The registry's `legacyStorageKey` for a pref, read while the current key is empty. */
const LEGACY_KEYS: Partial<Record<string, string>> = {
  [KEYS.sidebarCounts]: SETTINGS_REGISTRY.keys.sidebarCounts.legacyStorageKey,
};

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key) ?? (LEGACY_KEYS[key] ? localStorage.getItem(LEGACY_KEYS[key]) : null);
    if (v === "true") return true;
    if (v === "false") return false;
  } catch {
    // Ignore storage access errors.
  }
  return fallback;
}

export function loadWebPrefs(): WebDisplayPrefs {
  if (typeof window === "undefined") return DEFAULT_WEB_PREFS;
  try {
    const mode =
      localStorage.getItem(KEYS.appearanceMode) ??
      localStorage.getItem("septena.web.appearanceMode");
    const stepRaw =
      localStorage.getItem(KEYS.textSizeStep) ??
      localStorage.getItem("septena.web.textScaleStep");
    const step = Number(stepRaw);
    const lang = localStorage.getItem(KEYS.language) ?? "en";
    const ai = localStorage.getItem(KEYS.aiMode);
    return {
      appearanceMode: mode === "light" || mode === "dark" || mode === "system" ? mode : "system",
      textSizeStep: Number.isInteger(step) && step >= -2 && step <= 2 ? step : 0,
      language: lang,
      todayGroupByList: readBool(KEYS.todayGroupByList, true),
      todayShowCompleted: readBool(KEYS.todayShowCompleted, true),
      reviewFadedExpanded: readBool(KEYS.reviewFadedExpanded, false),
      reviewTrackedExpanded: readBool(KEYS.reviewTrackedExpanded, false),
      tasksShowFaded: readBool(KEYS.tasksShowFaded, true),
      sidebarCounts: readBool(KEYS.sidebarCounts, true),
      loggingAnimationsEnabled: readBool(KEYS.loggingAnimationsEnabled, true),
      inboxZeroMotionEnabled: readBool(KEYS.inboxZeroMotionEnabled, DEFAULT_WEB_PREFS.inboxZeroMotionEnabled),
      tasksFilingSuggestions: readBool(KEYS.tasksFilingSuggestions, DEFAULT_WEB_PREFS.tasksFilingSuggestions),
      aiMode: ai === "onDeviceOnly" || ai === "auto" || ai === "useMyClaude" ? ai : "auto",
      betaFeedbackButton: readBool(KEYS.betaFeedbackButton, DEFAULT_WEB_PREFS.betaFeedbackButton),
    };
  } catch {
    return DEFAULT_WEB_PREFS;
  }
}

export function saveWebPref<K extends keyof WebDisplayPrefs>(key: K, value: WebDisplayPrefs[K]): void {
  try {
    localStorage.setItem(KEYS[key], String(value));
    const legacy = LEGACY_KEYS[KEYS[key]];
    if (legacy) localStorage.removeItem(legacy);
  } catch {
    // Ignore storage access errors.
  }
}
