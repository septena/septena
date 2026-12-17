// The welcome after sign-in (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.1 to §3.3): which screens a
// case shows, in which order, and the per-device flag that says this device has seen the tour.
// The order is data (`firstRun.paths`); this file only walks it.

import { CAPABILITIES, FIRST_RUN, FIRST_RUN_TOUR, SETTINGS_REGISTRY } from "./generated/registries.ts";

/** The screens of a step (the tour step expands to its cards). */
export type WelcomeStepKind = "greeting" | "connectAgent" | "devices" | "letters" | "beta" | "finish";
export type TourCard = (typeof FIRST_RUN_TOUR.cards)[number];
export type WelcomeScreen = { kind: "tour"; card: TourCard } | { kind: WelcomeStepKind };
export type WelcomeCase = "newAccount" | "newDevice" | "local" | "replay";

/** What the client knows when the welcome opens. */
export interface WelcomeFacts {
  signedIn: boolean;
  /** `GET /v1/beta` said `member` and the account was not set up before (the beta screen is a first-run screen). */
  betaMember: boolean;
  /** This device stamped `welcomeSeenAt`. */
  welcomeSeen: boolean;
  /** The account has an agent. */
  agentConnected: boolean;
}

interface StepDef {
  id: string;
  kind: string;
  platforms?: readonly string[];
  featureId?: string;
  requires?: string;
  skipWhen?: string;
}

const STEPS = FIRST_RUN.steps as readonly StepDef[];
const PATHS = FIRST_RUN.paths as unknown as Record<WelcomeCase, readonly string[]>;
const STEP_KINDS = new Set<string>(["greeting", "connectAgent", "devices", "letters", "beta", "finish"]);

/** A capability ships (or partly ships) on the web. */
function shipsOnWeb(featureId: string | undefined): boolean {
  if (!featureId) return true;
  const cap = (CAPABILITIES as Record<string, { web?: string } | undefined>)[featureId];
  return cap?.web === "ships" || cap?.web === "partial";
}

function holds(condition: string | undefined, facts: WelcomeFacts): boolean {
  switch (condition) {
    case "signedIn":
      return facts.signedIn;
    case "betaMember":
      return facts.betaMember;
    case "welcomeSeen":
      return facts.welcomeSeen;
    case "agentConnected":
      return facts.agentConnected;
    default:
      return false;
  }
}

/** The screens of one case, in order: the path minus every step whose `requires` fails or whose `skipWhen` holds. */
export function welcomeScreens(which: WelcomeCase, facts: WelcomeFacts): WelcomeScreen[] {
  const out: WelcomeScreen[] = [];
  for (const id of PATHS[which] ?? []) {
    const step = STEPS.find((s) => s.id === id);
    if (!step) continue;
    if (step.platforms && !step.platforms.includes("web")) continue;
    if (!shipsOnWeb(step.featureId)) continue;
    if (step.requires && !holds(step.requires, facts)) continue;
    if (step.skipWhen && holds(step.skipWhen, facts)) continue;
    if (step.kind === "tour") {
      for (const card of FIRST_RUN_TOUR.cards) if (shipsOnWeb(card.featureId)) out.push({ kind: "tour", card });
    } else if (STEP_KINDS.has(step.kind)) {
      out.push({ kind: step.kind as WelcomeStepKind });
    }
  }
  return out;
}

/** The index the Skip button moves to: past the tour on a tour card, the next screen on a step. */
export function skipTarget(screens: readonly WelcomeScreen[], index: number): number {
  if (!["tour", "greeting", "finish"].includes(screens[index]?.kind ?? "")) return index + 1;
  let next = index + 1;
  while (screens[next]?.kind === "tour") next += 1;
  return next;
}

// ---- The per-device flag (`settings.json` `welcomeSeenAt`, scope device) ----

const FLAG_KEY = SETTINGS_REGISTRY.keys[FIRST_RUN.deviceCompletionSetting as "welcomeSeenAt"].storageKey;

type FlagStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** This device has seen the welcome (or had Septena before ADR 0087). */
export function readWelcomeSeen(storage: FlagStorage | null = defaultStorage()): boolean {
  try {
    return Boolean(storage?.getItem(FLAG_KEY));
  } catch {
    return false;
  }
}

/** Stamps the flag once; a later stamp keeps the first time. */
export function writeWelcomeSeen(storage: FlagStorage | null = defaultStorage()): void {
  try {
    if (storage && !storage.getItem(FLAG_KEY)) storage.setItem(FLAG_KEY, new Date().toISOString());
  } catch {
    // Storage blocked: the welcome may show again on this device.
  }
}

/** The account ended on this device (deleted, or its session revoked, #1593): the welcome shows again. */
export function clearWelcomeSeen(storage: Pick<Storage, "removeItem"> | null = defaultStorage()): void {
  try {
    storage?.removeItem(FLAG_KEY);
  } catch {
    // Storage blocked: nothing was stored either.
  }
}
