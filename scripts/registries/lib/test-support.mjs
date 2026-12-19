// Shared setup for the registry module tests (`node --test scripts/registries/`).
// The registry JSON in `registry/` is the fixture: it loads once, and each
// test checks its module against it and against a broken copy.
import fs from "node:fs";
import path from "node:path";
import * as L10N from "../l10n.mjs";
import { mcpToolNames } from "../../lib/mcp-tools.mjs";
import { REPO, readJSON, assert } from "./common.mjs";
import { setByKey } from "./swift.mjs";
import { swiftDestinations } from "../destinations.mjs";
import { swiftSurfaces } from "../surfaces.mjs";
import { resolveTour } from "../first-run.mjs";

const read = (name) => readJSON(`registry/${name}.json`);

export const docs = {
  entities: read("entities"),
  rules: read("rules"),
  icons: read("icons"),
  tokens: read("tokens"),
  caps: read("capabilities"),
  settings: read("settings"),
  dests: read("destinations"),
  actions: read("actions"),
  surfaces: read("surfaces"),
  plans: read("plans"),
  importSources: read("import-sources"),
  interop: read("interop"),
  signIn: read("sign-in"),
  beta: read("beta"),
  mails: read("mails"),
  betaMails: read("beta-mails"),
  stats: read("stats"),
  widgets: read("widgets"),
  analytics: read("analytics"),
  agentAccess: read("agent-access"),
};
export const castById = Object.fromEntries(
  fs.readdirSync(path.join(REPO, "registry/cast")).filter((name) => name.endsWith(".json"))
    .map((file) => readJSON(`registry/cast/${file}`)).map((person) => [person.id, person]),
);
export const mcpTools = new Set(mcpToolNames(REPO));

const byKey = L10N.collectStrings(
  { settings: docs.settings, destinations: docs.dests, actions: docs.actions, surfaces: docs.surfaces, tokens: docs.tokens, plans: docs.plans, importSources: docs.importSources, signIn: docs.signIn, widgets: docs.widgets, agentAccess: docs.agentAccess },
  assert,
);
setByKey(byKey);
const conformanceDir = path.join(REPO, "registry/conformance");
const conformance = Object.fromEntries(
  fs.readdirSync(conformanceDir).filter((name) => name.endsWith(".json")).sort()
    .map((name) => [name.replace(/\.json$/, ""), readJSON(`registry/conformance/${name}`)]),
);
export const bundle = { ...docs, conformance, firstRunTour: resolveTour(docs.surfaces.firstRun, castById), translations: { en: JSON.parse(L10N.englishFile(byKey)), ...L10N.readTranslations(REPO) } };

/** The Swift lines one section emits. Earlier sections declare helpers that later ones reuse, so those run first into a scratch array. */
export function sectionLines(section) {
  const ctx = {};
  swiftDestinations([], bundle, ctx);
  swiftSurfaces([], bundle, ctx);
  const lines = [];
  section(lines, bundle, ctx);
  return lines;
}
