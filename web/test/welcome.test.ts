import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_RUN_TOUR } from "../src/lib/generated/registries.ts";
import { readWelcomeSeen, skipTarget, welcomeScreens, writeWelcomeSeen, type WelcomeFacts, type WelcomeScreen } from "../src/lib/welcome.ts";

// The welcome after sign-in (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.2): the screens of each case.

const facts = (patch: Partial<WelcomeFacts> = {}): WelcomeFacts => ({
  signedIn: true,
  betaMember: true,
  welcomeSeen: false,
  agentConnected: false,
  ...patch,
});
const kinds = (screens: WelcomeScreen[]) => screens.map((s) => (s.kind === "tour" ? `tour:${s.card.id}` : s.kind));
const TOUR = FIRST_RUN_TOUR.cards.map((c) => `tour:${c.id}`);

test("a new account: tour, beta, agent, devices, letters", () => {
  assert.deepEqual(kinds(welcomeScreens("newAccount", facts())), ["greeting", ...TOUR, "beta", "connectAgent", "devices", "letters"]);
});

test("a new account after the beta: no beta screen", () => {
  assert.deepEqual(kinds(welcomeScreens("newAccount", facts({ betaMember: false }))), ["greeting", ...TOUR, "connectAgent", "devices", "letters"]);
});

test("an existing account on a new device: Welcome back, tour, agent only without one, devices", () => {
  assert.deepEqual(kinds(welcomeScreens("newDevice", facts())), ["finish", ...TOUR, "connectAgent", "devices"]);
  assert.deepEqual(kinds(welcomeScreens("newDevice", facts({ agentConnected: true }))), ["finish", ...TOUR, "devices"]);
});

test("a device that saw the tour skips it", () => {
  assert.deepEqual(kinds(welcomeScreens("newAccount", facts({ welcomeSeen: true, betaMember: false }))), ["connectAgent", "devices", "letters"]);
});

test("local mode: greeting and tour", () => {
  assert.deepEqual(kinds(welcomeScreens("local", facts({ signedIn: false, betaMember: false }))), ["greeting", ...TOUR]);
});

test("at most four tour cards", () => {
  assert.ok(FIRST_RUN_TOUR.cards.length >= 1 && FIRST_RUN_TOUR.cards.length <= 4);
});

test("Skip on a tour card moves past the tour; on a step, past the step", () => {
  const screens = welcomeScreens("newAccount", facts());
  assert.equal(skipTarget(screens, 0), TOUR.length + 1);
  assert.equal(skipTarget(screens, TOUR.length + 1), TOUR.length + 2);
});

test("the device flag stamps once", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.equal(readWelcomeSeen(storage), false);
  writeWelcomeSeen(storage);
  const first = [...store.values()][0];
  writeWelcomeSeen(storage);
  assert.equal(readWelcomeSeen(storage), true);
  assert.equal([...store.values()][0], first);
});
