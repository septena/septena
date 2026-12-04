// Local mode (ADR 0077): Septena with no account. The full task app on this
// device, offline; no sync, no agents, no sharing. The choice is a flag in
// this browser's storage, next to the IndexedDB store that holds the tasks.
// Signing in keeps every local row and sends the outbox to the account
// (`decideAccountSwitch` keeps the data of a device with no stored account).

import { PLAN_UI } from "./generated/registries.ts";

export const LOCAL_MODE_KEY = "septena-local-mode";

type FlagStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): FlagStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage blocked: local mode lasts for this page load.
    return null;
  }
}

export function readLocalMode(storage: FlagStorage | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(LOCAL_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeLocalMode(on: boolean, storage: FlagStorage | null = defaultStorage()): void {
  try {
    if (on) storage?.setItem(LOCAL_MODE_KEY, "1");
    else storage?.removeItem(LOCAL_MODE_KEY);
  } catch {
    // Storage blocked: nothing to keep.
  }
}

export type BootPhase = "signed_in" | "local" | "signed_out";

/**
 * Where the app opens when no session came back from the server. A stored
 * account id always wins over local mode: those tasks belong to that account,
 * so the device offers sign-in (or, offline, opens the cached account).
 */
export function phaseWithoutSession(input: { diskUserId: string | null; online: boolean; localMode: boolean }): BootPhase {
  if (input.diskUserId) return input.online ? "signed_out" : "signed_in";
  return input.localMode ? "local" : "signed_out";
}

/** The moments that offer a free account to a person in local mode (`plans.json` `noAccount.upsells`). */
export type LocalMomentId = "local_agent" | "local_device" | "local_share";

export interface LocalMoment {
  id: string;
  title: string;
  detail: string;
}

export function localMoment(id: LocalMomentId): LocalMoment | null {
  return PLAN_UI.noAccount.upsells.find((u) => u.id === id) ?? null;
}

/** The local-mode moment a Settings page shows in place of its server content, or null. */
export function localMomentForSettingsPage(pageId: string): LocalMomentId | null {
  if (pageId === "agents") return "local_agent";
  if (pageId === "devices_access") return "local_device";
  return null;
}
