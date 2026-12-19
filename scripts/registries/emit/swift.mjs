import * as L10N from "../l10n.mjs";
import { swiftActions } from "../actions.mjs";
import { swiftBeta } from "../beta.mjs";
import { swiftCapabilities } from "../capabilities.mjs";
import { swiftDestinations } from "../destinations.mjs";
import { swiftEntities } from "../entities.mjs";
import { swiftFirstRun } from "../first-run.mjs";
import { swiftIcons } from "../icons.mjs";
import { swiftPlans } from "../plans.mjs";
import { swiftRules } from "../rules.mjs";
import { swiftAgentAccess } from "../agent-access.mjs";
import { swiftSettings } from "../settings.mjs";
import { swiftSignIn } from "../sign-in.mjs";
import { swiftStats } from "../stats.mjs";
import { swiftSurfaces } from "../surfaces.mjs";
import { swiftTaskSurfaces } from "../task-surfaces.mjs";
import { swiftTokens } from "../tokens.mjs";
import { swiftWidgets } from "../widgets.mjs";

/**
 * SeptenaCore/Generated/RegistryConstants.swift. The sections run in this
 * order and each one lives in the module of its registry. `ctx` carries the
 * emit helpers one section declares and a later section reuses.
 */
export function generateSwift(bundle) {
  const lines = [];
  const ctx = {};
  lines.push("// GENERATED FILE — DO NOT EDIT BY HAND.");
  lines.push("// Sources: registry/{entities,rules,icons,tokens,capabilities,settings,destinations,actions,surfaces,plans,beta,import-sources}.json");
  lines.push("// Regenerate: node scripts/gen-registries.mjs");
  lines.push("");
  lines.push("import Foundation");
  lines.push("");
  lines.push(L10N.SWIFT_RUNTIME);

  swiftEntities(lines, bundle, ctx);
  swiftRules(lines, bundle, ctx);
  swiftStats(lines, bundle, ctx);
  swiftWidgets(lines, bundle, ctx);
  swiftIcons(lines, bundle, ctx);
  swiftTokens(lines, bundle, ctx);
  swiftSettings(lines, bundle, ctx);
  swiftDestinations(lines, bundle, ctx);
  swiftActions(lines, bundle, ctx);
  swiftSurfaces(lines, bundle, ctx);
  swiftTaskSurfaces(lines, bundle, ctx);
  swiftFirstRun(lines, bundle, ctx);
  swiftPlans(lines, bundle, ctx);
  swiftSignIn(lines, bundle, ctx);
  swiftBeta(lines, bundle);
  swiftAgentAccess(lines, bundle);
  swiftCapabilities(lines, bundle, ctx);

  return lines.join("\n");
}
