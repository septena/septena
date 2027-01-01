#!/usr/bin/env node
// Validates all `registry/*.json` files (including cross-file referential
// integrity) and generates typed Swift, TypeScript, Kotlin and Rust bindings.
//
// Usage:
//   node scripts/gen-registries.mjs          # validate and write generated files
//   node scripts/gen-registries.mjs --check  # validate and fail if generated files drifted
//   node scripts/gen-registries.mjs --seed-l10n <lang>
//
// `scripts/gen-registries.mjs` is a shim for this file. One module per
// registry sits next to it (`<registry>.mjs`: its validator and its Swift
// section). `emit/` holds the emitters that cut across registries, `lib/` the
// shared helpers. Zero external dependencies (Node >= 20). See ADR 0015.

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import * as L10N from "./l10n.mjs";
import { generateSwift } from "./emit/swift.mjs";
import { checkEditorMoreMenu, validateActions } from "./actions.mjs";
import { validateAgentAccess } from "./agent-access.mjs";
import { generateAnalyticsDoc, validateAnalytics } from "./analytics.mjs";
import { validateBeta } from "./beta.mjs";
import { validateCapabilities } from "./capabilities.mjs";
import { swiftDemoCast, validateCast } from "./cast.mjs";
import { validateClients } from "./clients.mjs";
import { validateCodeMap } from "./code-map.mjs";
import { validateConformance } from "./conformance.mjs";
import { validateDestinations } from "./destinations.mjs";
import { generateFeaturesJson } from "./emit/features.mjs";
import { generateInkCSS, logoAssets, signInMarkAssets } from "./emit/assets.mjs";
import { generateKotlinCore } from "./emit/kotlin.mjs";
import { generateRustCore } from "./emit/rust.mjs";
import { generateTS } from "./emit/ts.mjs";
import { validateEntities } from "./entities.mjs";
import { resolveTour, validateFirstRun } from "./first-run.mjs";
import { validateIcons } from "./icons.mjs";
import { validateImportSources } from "./import-sources.mjs";
import { validateInterop } from "./interop.mjs";
import { CHECK, REPO, SEED_LANG, assert, readJSON, writeOrCheck } from "./lib/common.mjs";
import { BY_KEY, setByKey } from "./lib/swift.mjs";
import { validateMails } from "./mails.mjs";
import { validateBetaMails } from "./beta-mails.mjs";
import { validatePlans } from "./plans.mjs";
import { checkReaders } from "./readers.mjs";
import { validateRules } from "./rules.mjs";
import { validateSettings } from "./settings.mjs";
import { validateSignIn } from "./sign-in.mjs";
import { validateSkills } from "./skills.mjs";
import { validateSourcePrompts } from "./source-prompts.mjs";
import { validateLogbookRhythm, validateStats, validateWeeklyReflection } from "./stats.mjs";
import { validateSurfaces } from "./surfaces.mjs";
import { checkOpensAttribute, checkTaskDateBoard, surfaceAnatomies, validateAppIntents, validateAvatar, validateDoing, validatePlaceNotes, validateReviewRow, validateTaskReferences, validateTaskRow, validateTopBar, validateWaiting } from "./task-surfaces.mjs";
import { validateTokens } from "./tokens.mjs";
import { validateWidgets } from "./widgets.mjs";
import { mcpToolNames } from "../lib/mcp-tools.mjs";

const entities = readJSON("registry/entities.json");
const rules = readJSON("registry/rules.json");
const icons = readJSON("registry/icons.json");
const tokens = readJSON("registry/tokens.json");
const caps = readJSON("registry/capabilities.json");
const MCP_TOOLS = new Set(mcpToolNames(REPO));
const settings = readJSON("registry/settings.json");
const dests = readJSON("registry/destinations.json");
const actions = readJSON("registry/actions.json");
const surfaces = readJSON("registry/surfaces.json");
const plans = readJSON("registry/plans.json");
const importSources = readJSON("registry/import-sources.json");
const interop = readJSON("registry/interop.json");
const signIn = readJSON("registry/sign-in.json");
const beta = readJSON("registry/beta.json");
const mails = readJSON("registry/mails.json");
const betaMails = readJSON("registry/beta-mails.json");
const stats = readJSON("registry/stats.json");
const widgets = readJSON("registry/widgets.json");
const analytics = readJSON("registry/analytics.json");
const agentAccess = readJSON("registry/agent-access.json");

validateEntities(entities);
validateRules(rules);
validateIcons(icons);
validateTokens(tokens, icons);
validateCapabilities(caps, MCP_TOOLS);
validateSettings(settings, entities, icons, caps);
const destIds = validateDestinations(dests, icons, caps);
validateActions(actions, icons, caps, destIds);
validateSurfaces(surfaces, icons, caps, plans);
validateTaskReferences(surfaces, icons, caps, entities);
validateWaiting(surfaces, caps);
validateReviewRow(surfaces, dests, caps);
validateTaskRow(surfaces, icons, tokens, caps);
validatePlaceNotes(surfaces, caps);
validateAvatar(surfaces, tokens, caps);
validateTopBar(surfaces, icons, caps);
validateDoing(surfaces, caps, entities);
validateAppIntents(surfaces, icons);
surfaceAnatomies(surfaces);
checkOpensAttribute({ actions, surfaces });
checkEditorMoreMenu({ actions, surfaces });
checkTaskDateBoard({ surfaces, icons, caps, actions });
const CAST = fs.readdirSync(path.join(REPO, "registry/cast")).filter((name) => name.endsWith(".json")).sort()
  .map((file) => ({ file, person: readJSON(`registry/cast/${file}`) }));
const castById = Object.fromEntries(CAST.map(({ person }) => [person.id, person]));
validateFirstRun(surfaces, icons, caps, settings, { castById, rules });
validateImportSources(importSources, caps);
validateInterop(interop, entities);
validateSourcePrompts(readJSON("registry/source-prompts.json"));
validateClients(readJSON("registry/clients.json"), caps, icons);
validatePlans(plans, icons, caps, importSources);
validateSignIn(signIn, icons, caps, plans);
validateBeta(beta, caps);
validateMails(mails);
validateBetaMails(betaMails);
validateStats(stats);
validateAnalytics(analytics);
validateAgentAccess(agentAccess);
validateWidgets(widgets, { icons, caps, dests, tokens, surfaces });
validateWeeklyReflection(surfaces, stats, caps);
validateLogbookRhythm(surfaces, stats, caps, tokens);
validateConformance();
validateCodeMap(readJSON("registry/code-map.json"), caps);
validateSkills(MCP_TOOLS);
// Marketing content only (ADR 0030): no localized strings and no Release bindings.
// The shape tour resolves its samples into the generated tour (ADR 0087), and
// `DemoCastFixtures.swift` emits DEBUG-only JSON snapshots for `DemoSeed`.
validateCast(
  CAST,
  { tokens, caps, inboxTitle: dests.destinations.find((item) => item.id === "inbox").title },
  assert,
);

setByKey(L10N.collectStrings({ settings, destinations: dests, actions, surfaces, tokens, plans, importSources, signIn, widgets, agentAccess }, assert));

const CATALOG_PATH = "Septena/Localizable.xcstrings";

/** The text of every tracked Swift file: the catalog keeps a key Swift uses. */
function swiftSourceText() {
  const files = execFileSync("git", ["ls-files", "*.swift"], { cwd: REPO, encoding: "utf8" }).split("\n").filter(Boolean);
  return files.map((file) => fs.readFileSync(path.join(REPO, file), "utf8")).join("\n");
}
const catalog = readJSON(CATALOG_PATH);
if (SEED_LANG) {
  const rel = `registry/l10n/${SEED_LANG}.json`;
  const full = path.join(REPO, rel);
  const existing = fs.existsSync(full) ? JSON.parse(fs.readFileSync(full, "utf8")) : {};
  const seeded = { ...L10N.seedFromCatalog(catalog, BY_KEY, SEED_LANG), ...existing };
  const sorted = Object.fromEntries(Object.keys(seeded).sort().map((k) => [k, seeded[k]]));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  console.log(`seeded ${rel}: ${Object.keys(sorted).length} translations`);
}
const TRANSLATIONS = L10N.readTranslations(REPO);
const l10nReport = L10N.checkTranslations(BY_KEY, TRANSLATIONS, assert);

const conformanceDir = path.join(REPO, "registry/conformance");
const conformance = Object.fromEntries(
  fs.readdirSync(conformanceDir).filter((name) => name.endsWith(".json")).sort()
    .map((name) => [name.replace(/\.json$/, ""), readJSON(`registry/conformance/${name}`)]),
);
const bundle = {
  entities, rules, icons, tokens, caps, settings, dests, actions, surfaces, plans, importSources, interop, signIn, conformance, beta, mails, betaMails, stats, widgets, analytics, agentAccess,
  // The tour cards with their cast samples resolved (ADR 0087): clients never read registry/cast.
  firstRunTour: resolveTour(surfaces.firstRun, castById),
  translations: { en: JSON.parse(L10N.englishFile(BY_KEY)), ...TRANSLATIONS },
};
const tsOutput = generateTS(bundle);
const outputs = [
  ["SeptenaCore/Generated/RegistryConstants.swift", generateSwift(bundle)],
  ["SeptenaCore/Generated/DemoCastFixtures.swift", swiftDemoCast(CAST)],
  ["backend/src/generated/registries.ts", tsOutput],
  ["web/src/lib/generated/registries.ts", tsOutput],
  ["web/src/app/generated/ink.css", generateInkCSS(bundle)],
  ["android/core/src/main/kotlin/app/septena/core/generated/RegistryConstants.kt", generateKotlinCore(bundle)],
  ["core/crates/septena-core/src/generated/registry.rs", generateRustCore(bundle)],
  ["features.json", generateFeaturesJson(bundle)],
  ["docs/analytics-events.md", generateAnalyticsDoc(analytics)],
  ["registry/l10n/en.json", L10N.englishFile(BY_KEY)],
  ...logoAssets(icons.agentLogos, "AgentLogos"),
  ...logoAssets(icons.deviceLogos, "DeviceLogos"),
  ...signInMarkAssets(icons.signInMarks.marks),
];
// The catalog is shared with Xcode, which rewrites extraction state and
// comments on build. `--check` compares only what the registry owns.
if (CHECK) {
  const drift = L10N.catalogDrift(catalog, BY_KEY, TRANSLATIONS);
  if (drift.length) {
    throw new Error(`${CATALOG_PATH} is missing registry copy for ${drift.length} key(s), e.g. ${JSON.stringify(drift[0])} (run: node scripts/gen-registries.mjs)`);
  }
} else {
  outputs.push([CATALOG_PATH, L10N.serializeCatalog(L10N.mergeCatalog(catalog, BY_KEY, TRANSLATIONS, swiftSourceText()))]);
}

let changed = 0;
for (const [rel, content] of outputs) {
  if (writeOrCheck(rel, content)) {
    console.log(`wrote ${rel}`);
    changed++;
  }
}

for (const [lang, rep] of Object.entries(l10nReport)) {
  console.log(`l10n ${lang}: ${rep.total - rep.missing}/${rep.total} registry strings translated (${rep.missing} missing, advisory)`);
  if (rep.orphans.length) console.log(`l10n ${lang}: ${rep.orphans.length} keys no registry string uses: ${rep.orphans.slice(0, 5).map((k) => JSON.stringify(k)).join(", ")}${rep.orphans.length > 5 ? ", …" : ""}`);
}

if (CHECK) {
  // Every generated member needs a reader (ADR 0020 P3).
  const { problems } = checkReaders(REPO);
  if (problems.length) {
    throw new Error(`generated registry code without a reader:\n  ${problems.join("\n  ")}`);
  }
  console.log("registries: ok (all 12 registries valid and generated files up to date)");
} else if (changed === 0) {
  console.log("registries: already up to date");
}
