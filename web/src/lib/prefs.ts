// Device-local UI preferences keyed identically to registry/settings.json storageKey values.

import { SETTINGS_REGISTRY } from "@/lib/generated/registries";

export interface WebDisplayPrefs {
  appearanceMode: "system" | "light" | "dark";
  textSizeStep: number;
  language: string;
  todayGroupByList: boolean;
  reviewFadedExpanded: boolean;
  reviewTrackedExpanded: boolean;
  /** Settings ▸ "Suggest where to file": the Inbox filing pill and menu pick (lib/filingSuggestions). */
  tasksFilingSuggestions: boolean;
  /** Settings ▸ Calendar: show read-only calendar events in Today and Upcoming. */
  tasksShowCalendarEvents: boolean;
  aiMode: "onDeviceOnly" | "auto" | "useMyClaude";
  /** The floating beta feedback button (SUPPORT_SPEC §11.2), shown only for a beta tester. */
  betaFeedbackButton: boolean;
}

export const DEFAULT_WEB_PREFS: WebDisplayPrefs = {
  appearanceMode: "system",
  textSizeStep: 0,
  language: "en",
  todayGroupByList: true,
  reviewFadedExpanded: false,
  reviewTrackedExpanded: false,
  tasksFilingSuggestions: SETTINGS_REGISTRY.keys.tasksFilingSuggestions.default,
  tasksShowCalendarEvents: SETTINGS_REGISTRY.keys.tasksShowCalendarEvents.default,
  aiMode: "auto",
  betaFeedbackButton: SETTINGS_REGISTRY.keys.betaFeedbackButton.default,
};

const KEYS = {
  appearanceMode: "septena.appearance.mode",
  textSizeStep: "septena.display.textSizeStep",
  language: "septena.web.language",
  todayGroupByList: "septena.today.groupByList",
  reviewFadedExpanded: "septena.web.reviewFadedExpanded",
  reviewTrackedExpanded: "septena.web.reviewTrackedExpanded",
  tasksFilingSuggestions: SETTINGS_REGISTRY.keys.tasksFilingSuggestions.storageKey,
  tasksShowCalendarEvents: SETTINGS_REGISTRY.keys.tasksShowCalendarEvents.storageKey,
  aiMode: "septena.ai.mode",
  betaFeedbackButton: SETTINGS_REGISTRY.keys.betaFeedbackButton.storageKey,
} as const;

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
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
      reviewFadedExpanded: readBool(KEYS.reviewFadedExpanded, false),
      reviewTrackedExpanded: readBool(KEYS.reviewTrackedExpanded, false),
      tasksFilingSuggestions: readBool(KEYS.tasksFilingSuggestions, DEFAULT_WEB_PREFS.tasksFilingSuggestions),
      tasksShowCalendarEvents: readBool(KEYS.tasksShowCalendarEvents, DEFAULT_WEB_PREFS.tasksShowCalendarEvents),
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
  } catch {
    // Ignore storage access errors.
  }
}
