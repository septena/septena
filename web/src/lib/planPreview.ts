// Pure client-side plan preview presets for `/system` and `?previewPlan=...`.
// Keeps preview overrides local to React/sessionStorage without mutating backend state.

import type { AccessSummary, Entitlement } from "./types.ts";

export type PlanPreviewPreset =
  | "free"
  | "free_blocked"
  | "trial"
  | "trial_ended"
  | "plus"
  | "plus_agents_full"
  | "pro";

export const PLAN_PREVIEW_PRESETS: ReadonlyArray<{
  id: PlanPreviewPreset;
  label: string;
  detail: string;
}> = [
  { id: "free", label: "Free (1/1 slot)", detail: "Free account using its 1 sync slot and 1 agent slot." },
  {
    id: "free_blocked",
    label: "Free (2nd device blocked)",
    detail: "This browser is not the syncing device under the Free slot limit.",
  },
  { id: "trial", label: "Plus trial (day 3 of 14)", detail: "Active 14-day reverse trial across devices." },
  {
    id: "trial_ended",
    label: "Trial just ended",
    detail: "Expired 14-day trial with Today banner eligible to show.",
  },
  { id: "plus", label: "Plus", detail: "Active Plus subscription with Pro upgrade visible." },
  {
    id: "plus_agents_full",
    label: "Plus (3/3 agents)",
    detail: "Active Plus with all 3 agent slots used, showing Pro upsell.",
  },
  { id: "pro", label: "Pro", detail: "Top tier with unlimited devices and agents." },
];

const PREVIEW_STORAGE_KEY = "septena.planPreview";
const DAY_MS = 86_400_000;
const PRESET_SET = new Set<string>(PLAN_PREVIEW_PRESETS.map((p) => p.id));

/** Parses a plan preview id from query parameters or session storage. */
export function parsePlanPreviewPreset(value: string | null | undefined): PlanPreviewPreset | null {
  if (!value) return null;
  const trimmed = value.trim();
  return PRESET_SET.has(trimmed) ? (trimmed as PlanPreviewPreset) : null;
}

/** Reads the active session-scoped preview preset, if any. */
export function readStoredPlanPreview(): PlanPreviewPreset | null {
  if (typeof window === "undefined") return null;
  try {
    return parsePlanPreviewPreset(window.sessionStorage.getItem(PREVIEW_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Stores or clears the active session-scoped preview preset. */
export function writeStoredPlanPreview(preset: PlanPreviewPreset | null): void {
  if (typeof window === "undefined") return;
  try {
    if (preset) window.sessionStorage.setItem(PREVIEW_STORAGE_KEY, preset);
    else window.sessionStorage.removeItem(PREVIEW_STORAGE_KEY);
  } catch {
    // Ignore storage failures in private browsing.
  }
}

/** Returns synthetic Entitlement state for `preset`, or `real` when no preview is active. */
export function previewEntitlement(
  preset: PlanPreviewPreset | null,
  real: Entitlement | null,
  nowMs = Date.now(),
): Entitlement | null {
  if (!preset) return real;
  const freeLimits = {
    devices: 1,
    connectedAgents: 1,
    createShares: false,
    attachmentsGB: 0,
    changeLogDays: 30,
  };
  const plusLimits = {
    devices: null,
    connectedAgents: 3,
    createShares: true,
    attachmentsGB: 10,
    changeLogDays: 365,
  };
  const proLimits = {
    devices: null,
    connectedAgents: null,
    createShares: true,
    attachmentsGB: 50,
    changeLogDays: 365,
  };

  switch (preset) {
    case "free":
      return {
        active: false,
        plan: "free",
        trialEndsAt: null,
        enforced: true,
        limits: freeLimits,
        device: { syncing: true, syncingDevices: 1, knownDevices: 1 },
        entitlements: [],
      };
    case "free_blocked":
      return {
        active: false,
        plan: "free",
        trialEndsAt: null,
        enforced: true,
        limits: freeLimits,
        device: { syncing: false, syncingDevices: 1, knownDevices: 2 },
        entitlements: [],
      };
    case "trial": {
      const endsAt = nowMs + 11 * DAY_MS;
      return {
        active: true,
        plan: "plus",
        trialEndsAt: endsAt,
        enforced: true,
        limits: plusLimits,
        device: { syncing: true, syncingDevices: 2, knownDevices: 2 },
        entitlements: [{ source: "trial", plan: "plus", expiresAt: endsAt, active: true }],
      };
    }
    case "trial_ended": {
      const endedAt = nowMs - DAY_MS;
      return {
        active: false,
        plan: "free",
        trialEndsAt: endedAt,
        enforced: true,
        limits: freeLimits,
        device: { syncing: true, syncingDevices: 1, knownDevices: 1 },
        entitlements: [{ source: "trial", plan: "plus", expiresAt: endedAt, active: false }],
      };
    }
    case "plus":
    case "plus_agents_full": {
      const through = nowMs + 320 * DAY_MS;
      return {
        active: true,
        plan: "plus",
        trialEndsAt: null,
        enforced: true,
        limits: plusLimits,
        device: { syncing: true, syncingDevices: 2, knownDevices: 2 },
        entitlements: [{ source: "stripe", plan: "plus", expiresAt: through, active: true }],
      };
    }
    case "pro": {
      const through = nowMs + 320 * DAY_MS;
      return {
        active: true,
        plan: "pro",
        trialEndsAt: null,
        enforced: true,
        limits: proLimits,
        device: { syncing: true, syncingDevices: 2, knownDevices: 2 },
        entitlements: [{ source: "stripe", plan: "pro", expiresAt: through, active: true }],
      };
    }
  }
}

/** Returns synthetic AccessSummary for `preset`, or `real` when no preview is active. */
export function previewAccess(
  preset: PlanPreviewPreset | null,
  real: AccessSummary | null,
  nowMs = Date.now(),
): AccessSummary | null {
  if (!preset) return real;

  const recent = nowMs - 3600_000;
  const yesterday = nowMs - DAY_MS;
  const twoDaysAgo = nowMs - 2 * DAY_MS;

  const sampleAgents: AccessSummary["connections"] = [
    {
      id: "preview-agent-claude",
      clientId: "claude",
      name: "Claude",
      clientName: "Claude",
      scope: "readwrite",
      createdAt: twoDaysAgo,
      lastUsedAt: recent,
      active: true,
    },
    {
      id: "preview-agent-gemini",
      clientId: "gemini-cli",
      name: "Gemini CLI",
      clientName: "Gemini CLI",
      scope: "readwrite",
      createdAt: twoDaysAgo,
      lastUsedAt: yesterday,
      active: true,
    },
    {
      id: "preview-agent-mcp",
      clientId: "custom-mcp",
      name: "Custom MCP",
      clientName: "MCP Client",
      scope: "readwrite",
      createdAt: twoDaysAgo,
      lastUsedAt: yesterday,
      active: true,
    },
  ];

  const oneAgent = [sampleAgents[0]];
  const singleSyncingWeb: AccessSummary["devices"] = [
    {
      sid: "preview-dev-web",
      client: "web",
      firstSeen: twoDaysAgo,
      lastSeen: recent,
      createdAt: twoDaysAgo,
      lastUsedAt: recent,
      current: true,
      syncing: true,
    },
  ];
  const multiDevices: AccessSummary["devices"] = [
    {
      sid: "preview-dev-mac",
      client: "mac",
      firstSeen: twoDaysAgo,
      lastSeen: yesterday,
      createdAt: twoDaysAgo,
      lastUsedAt: yesterday,
      current: false,
      syncing: true,
    },
    ...singleSyncingWeb,
  ];

  switch (preset) {
    case "free":
    case "trial_ended":
      return {
        devices: singleSyncingWeb,
        deviceLimit: 1,
        connections: oneAgent,
        agents: { count: 1, limit: 1 },
      };
    case "free_blocked":
      return {
        devices: [
          {
            sid: "preview-dev-iphone",
            client: "ios",
            firstSeen: twoDaysAgo,
            lastSeen: yesterday,
            createdAt: twoDaysAgo,
            lastUsedAt: yesterday,
            current: false,
            syncing: true,
          },
          {
            sid: "preview-dev-web",
            client: "web",
            firstSeen: recent,
            lastSeen: recent,
            createdAt: recent,
            lastUsedAt: recent,
            current: true,
            syncing: false,
          },
        ],
        deviceLimit: 1,
        connections: oneAgent,
        agents: { count: 1, limit: 1 },
      };
    case "trial":
    case "plus":
      return {
        devices: multiDevices,
        deviceLimit: null,
        connections: oneAgent,
        agents: { count: 1, limit: 3 },
      };
    case "plus_agents_full":
      return {
        devices: multiDevices,
        deviceLimit: null,
        connections: sampleAgents,
        agents: { count: 3, limit: 3 },
      };
    case "pro":
      return {
        devices: multiDevices,
        deviceLimit: null,
        connections: sampleAgents,
        agents: { count: 3, limit: null },
      };
  }
}

/** Returns the sync-blocking upsell moment id triggered by `preset`, if any. */
export function previewSyncUpsell(preset: PlanPreviewPreset | null): string | null {
  return preset === "free_blocked" ? "second_device" : null;
}
