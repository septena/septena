import { avatarColorList } from "../task-surfaces.mjs";
import { BY_KEY } from "../lib/swift.mjs";
import * as L10N from "../l10n.mjs";

export function generateTS(bundle) {
  const { entities, rules, icons, tokens, caps, settings, dests, actions, surfaces, plans } = bundle;
  const lines = [];
  lines.push("// GENERATED FILE — DO NOT EDIT BY HAND.");
  lines.push("// Sources: registry/{entities,rules,icons,tokens,capabilities,settings,destinations,actions,surfaces,plans,beta,mails,beta-mails,analytics}.json");
  lines.push("// Regenerate: node scripts/gen-registries.mjs");
  lines.push("");
  lines.push("export const ENTITY_PATTERNS = {");
  for (const [k, v] of Object.entries(entities.patterns)) {
    lines.push(`  ${k}: ${JSON.stringify(v)},`);
  }
  lines.push("} as const;");
  lines.push("");
  lines.push("export const ENTITY_LIMITS = {");
  for (const [k, v] of Object.entries(entities.limits)) {
    lines.push(`  ${k}: ${v},`);
  }
  lines.push("} as const;");
  lines.push("");
  lines.push("export const ENTITY_ENUMS = {");
  for (const [k, vals] of Object.entries(entities.enums)) {
    lines.push(`  ${k}: ${JSON.stringify(vals)} as const,`);
  }
  lines.push("} as const;");
  lines.push("");
  lines.push(`export const TURN_FIELDS = ${JSON.stringify(entities.turnFields)} as const;`);
  lines.push("");
  const calFields = Object.entries(entities.calendarEvent.fields);
  const tsWireType = (spec) => {
    const base = spec.kind === "bool" ? "boolean" : spec.kind === "int" || spec.kind === "real" ? "number" : "string";
    return spec.nullable ? `${base} | null` : base;
  };
  lines.push("/** Canonical calendar event wire fields (`registry/entities.json`, `GET /v1/calendar/events`). */");
  lines.push(`export const CALENDAR_EVENT_FIELDS = ${JSON.stringify(calFields.map(([f]) => f))} as const;`);
  lines.push("/** Calendar event wire shape (`GET /v1/calendar/events`). Timed events carry UTC ISO-8601 instants; all-day events carry YYYY-MM-DD dates (exclusive end). */");
  lines.push("export interface CalendarEvent {");
  for (const [fieldName, spec] of calFields) {
    lines.push(`  ${fieldName}: ${tsWireType(spec)};`);
  }
  lines.push("}");
  lines.push("");
  const deletable = Object.keys(entities.entities).filter((n) => entities.entities[n].deletable);
  lines.push(`export const DELETABLE_ENTITIES = ${JSON.stringify(deletable)} as const;`);
  lines.push("");
  lines.push("export const DOMAIN_RULES = {");
  for (const [k, v] of Object.entries(rules)) {
    if (k === "version") continue;
    lines.push(`  ${k}: ${v},`);
  }
  lines.push("} as const;");
  lines.push("");
  const syncedKeys = Object.entries(settings.keys).filter(([, v]) => v.scope === "synced").map(([k]) => k);
  lines.push(`export const SYNCED_SETTING_KEYS = ${JSON.stringify(syncedKeys)} as const;`);
  lines.push(`export const HELP_URL = ${JSON.stringify(settings.helpURL)};`);
  lines.push(`export const CHANGELOG_URL = ${JSON.stringify(settings.changelogURL)};`);
  lines.push(`export const COMMUNITY_URL = ${JSON.stringify(settings.communityURL)};`);
  lines.push(`export const SOURCE_URL = ${JSON.stringify(settings.sourceURL)};`);
  lines.push(`export const SETTINGS_REGISTRY = ${JSON.stringify({ version: settings.version, keys: settings.keys, copy: settings.copy, desktopTabs: settings.desktopTabs, rootGroups: settings.rootGroups, pages: settings.pages })} as const;`);
  lines.push(`export const VIEW_ALIASES = ${JSON.stringify(dests.viewAliases)} as const;`);
  lines.push(`export const DESTINATIONS = ${JSON.stringify(dests.destinations)} as const;`);
  lines.push(`export const GENERIC_EMPTY_STATE = ${JSON.stringify(dests.genericEmptyState)} as const;`);
  lines.push(`export const ICONS = ${JSON.stringify(icons.icons)} as const;`);
  lines.push("/** Connected agents' marks (`icons.json` `agentLogos`): one even-odd path on a 24 by 24 grid each. */");
  lines.push(`export const AGENT_LOGOS = ${JSON.stringify({ fallback: icons.agentLogos.fallback, logos: icons.agentLogos.logos })} as const;`);
  lines.push("/** The first logo with a match term inside the client name, else the fallback (AI in a rounded square). */");
  lines.push("export function agentMarkFor(clientName: string): { readonly id: string; readonly name: string; readonly path: string } {");
  lines.push("  const name = clientName.toLowerCase();");
  lines.push("  return AGENT_LOGOS.logos.find((logo) => logo.match.some((term) => name.includes(term))) ?? AGENT_LOGOS.fallback;");
  lines.push("}");
  lines.push("/** The logo with this id (a connect choice's or directory's `logo`), else the fallback. */");
  lines.push("export function agentMarkById(id: string | undefined): { readonly id: string; readonly name: string; readonly path: string } {");
  lines.push("  return AGENT_LOGOS.logos.find((logo) => logo.id === id) ?? AGENT_LOGOS.fallback;");
  lines.push("}");
  lines.push("/** Signed-in devices' marks (`icons.json` `deviceLogos`): one even-odd path on a 24 by 24 grid each. */");
  lines.push(`export const DEVICE_LOGOS = ${JSON.stringify({ fallback: icons.deviceLogos.fallback, logos: icons.deviceLogos.logos })} as const;`);
  lines.push("/** The first logo with a match term inside the device's client name, else the fallback device outline. */");
  lines.push("export function deviceMarkFor(clientName: string | null | undefined): { readonly id: string; readonly name: string; readonly path: string } {");
  lines.push("  const name = (clientName ?? \"\").toLowerCase();");
  lines.push("  return DEVICE_LOGOS.logos.find((logo) => logo.match.some((term) => name.includes(term))) ?? DEVICE_LOGOS.fallback;");
  lines.push("}");
  lines.push("/** Sign-in providers' own marks (`icons.json` `signInMarks`), keyed by icon token: layers on a 24 by 24 grid; `ink` is the text color. */");
  lines.push(`export const SIGN_IN_MARKS: Record<string, { readonly name: string; readonly layers: readonly { readonly fill: string; readonly path: string }[] } | undefined> = ${JSON.stringify(icons.signInMarks.marks)};`);
  lines.push(`export const DESIGN_TOKENS = ${JSON.stringify({ accentPolicy: tokens.accentPolicy, fruitAccents: tokens.fruitAccents ?? [], textures: tokens.textures ?? [], selection: tokens.selection, insertionMark: { alphaLight: tokens.insertionMark.alphaLight, alphaDark: tokens.insertionMark.alphaDark }, colors: tokens.colors, multicolorGlyphs: tokens.multicolorGlyphs?.glyphs ?? {}, accentPalette: tokens.accentPalette, avatarColors: avatarColorList(tokens), avatarDefaultColor: tokens.avatarColors.default, tagColorLegacy: tokens.tagColors.legacy, movePicker: { rowHeight: tokens.movePicker.rowHeight, touchTarget: tokens.movePicker.touchTarget, rowGap: tokens.movePicker.rowGap, selectedHoldMs: tokens.movePicker.selectedHoldMs }, reviewPreview: { maxHeight: tokens.reviewPreview.maxHeight }, checkbox: { proposalDash: tokens.checkbox.proposalDash, proposalGap: tokens.checkbox.proposalGap, acceptCloseMs: tokens.checkbox.acceptCloseMs, acceptCloseCurve: tokens.checkbox.acceptCloseCurve }, radii: tokens.radii, spacing: tokens.spacing, desktopColumn: tokens.desktopColumn, textScale: tokens.textScale, motion: tokens.motion, haptics: tokens.haptics })} as const;`);
  // `docs` names site guides (ADR 0065): the site reads it from the registry; the clients do not.
  const capsForClients = Object.fromEntries(Object.entries(caps.capabilities).map(([id, { docs, ...rest }]) => [id, rest]));
  lines.push(`export const CAPABILITIES = ${JSON.stringify(capsForClients)} as const;`);
  lines.push(`export const ACTIONS_CATALOG = ${JSON.stringify({ actions: actions.actions, contextMenus: actions.contextMenus, menuBar: actions.menuBar, swipeActions: actions.swipeActions, shortcutsSheet: actions.shortcutsSheet })} as const;`);
  lines.push(`export const SURFACES_CATALOG = ${JSON.stringify({ notices: surfaces.notices, placeNotes: surfaces.placeNotes, prompts: surfaces.prompts, toasts: surfaces.toasts, taskAttributes: surfaces.taskAttributes, taskDateBoard: surfaces.taskDateBoard, taskPage: surfaces.taskPage, taskReferences: surfaces.taskReferences, taskDetail: { fields: { interval: surfaces.taskDetail.fields.interval }, controls: { noDate: surfaces.taskDetail.controls.noDate, noScheduleForFixed: surfaces.taskDetail.controls.noScheduleForFixed, reminderNone: surfaces.taskDetail.controls.reminderNone, reminderInOneHour: surfaces.taskDetail.controls.reminderInOneHour, reminderTonight: surfaces.taskDetail.controls.reminderTonight, reminderTomorrow: surfaces.taskDetail.controls.reminderTomorrow, reminderRemindAt: surfaces.taskDetail.controls.reminderRemindAt, reminderSet: surfaces.taskDetail.controls.reminderSet, reminderFixedTimeZone: surfaces.taskDetail.controls.reminderFixedTimeZone, reminderClear: surfaces.taskDetail.controls.reminderClear, conversationConnectFirst: surfaces.taskDetail.controls.conversationConnectFirst, conversationCheckFailed: surfaces.taskDetail.controls.conversationCheckFailed }, repeatUnits: surfaces.taskDetail.repeatUnits }, waiting: surfaces.waiting, reviewRow: surfaces.reviewRow, todayCallsBand: surfaces.todayCallsBand, taskRow: surfaces.taskRow, sharing: surfaces.sharing, avatar: surfaces.avatar, accountSwitch: surfaces.accountSwitch, deviceSignIn: surfaces.deviceSignIn, quickFind: surfaces.quickFind, checklistProjects: surfaces.checklistProjects, doing: surfaces.doing, missedRepeat: surfaces.missedRepeat, listSort: surfaces.listSort, topBar: surfaces.topBar, support: surfaces.support, fadeSweep: surfaces.fadeSweep, weeklyReflection: surfaces.weeklyReflection, logbookRhythm: surfaces.logbookRhythm })} as const;`);
  lines.push(`export const FIRST_RUN = ${JSON.stringify(surfaces.firstRun)} as const;`);
  lines.push("/** The shape tour's cards with their cast samples resolved (ADR 0087, FIRST_RUN_JOURNEY_SPEC §3.4). */");
  lines.push(`export const FIRST_RUN_TOUR = ${JSON.stringify(bundle.firstRunTour)} as const;`);
  lines.push("/** Plan limits (registry/plans.json). The server's plan table: every gate reads these, never a plan name. */");
  lines.push(`export const PLAN_LIMITS = ${JSON.stringify(plans.limits)} as const;`);
  lines.push(`export const PLAN_PRODUCTS = ${JSON.stringify(plans.prices.map((p) => p.productId))} as const;`);
  lines.push("/** The plan each store product gives (ADR 0059, ADR 0061). A product not listed gives nothing. */");
  lines.push(`export const PLAN_PRODUCT_PLANS = ${JSON.stringify(Object.fromEntries([...plans.prices.map((p) => [p.productId, "plus"]), ...plans.proPrices.map((p) => [p.productId, "pro"]), [plans.pass.productId, plans.pass.plan]]))} as const;`);
  lines.push("/** One-time Plus pass products (ADR 0088). `years === null` grants non-expiring Plus (`expiresAt = null`); fixed-year passes compute expiry from purchaseDate + years. */");
  lines.push(`export const PLAN_PASS_PRODUCTS = ${JSON.stringify({ [plans.pass.productId]: { plan: plans.pass.plan, years: plans.pass.years } })} as const;`);
  lines.push("/** The plan page and the plan sheet's words, prices and benefits (registry/plans.json, docs/PREMIUM_LANGUAGE.md). English; localize with registryText(). */");
  lines.push(`export const PLAN_UI = ${JSON.stringify({ name: plans.name, shortName: plans.shortName, proName: plans.proName, headline: plans.headline, subhead: plans.subhead, checkout: plans.checkout, onSale: plans.onSale, introOffer: (({ description, ...rest }) => rest)(plans.introOffer), priceFootnote: plans.priceFootnote, prices: plans.prices, proPrices: plans.proPrices, pass: plans.pass, cards: plans.cards, benefits: { plus: plans.benefits.plus, pro: plans.benefits.pro }, upsells: plans.upsells, noAccount: plans.noAccount, actions: plans.actions, promises: plans.promises, paywall: plans.paywall, status: plans.status, compareURL: plans.compareURL })} as const;`);
  lines.push("/** Upsell copy by moment id (registry/plans.json `upsells`). Server refusals quote it, so the words match the app. */");
  lines.push(`export const PLAN_UPSELLS = ${JSON.stringify(Object.fromEntries(plans.upsells.map((u) => [u.id, { title: u.title, detail: u.detail }])))} as const;`);
  lines.push("/** Sign-in methods, order per platform and screen copy (registry/sign-in.json, ADR 0047). Copy is English; localize with registryText(). GET /v1/auth/methods says which methods are on. */");
  lines.push(`export const SIGN_IN = ${JSON.stringify({ platforms: bundle.signIn.platforms, methods: bundle.signIn.methods.map(({ notes, ...m }) => m), order: bundle.signIn.order, copy: bundle.signIn.copy, email: bundle.signIn.email, errors: bundle.signIn.errors, existingAccount: bundle.signIn.existingAccount, manage: bundle.signIn.manage, stage: bundle.signIn.stage, legal: plans.legal })} as const;`);
  lines.push("/** The beta checklist (registry/beta.json, ADR 0064). English. The backend serves it to testers; apps render what GET /v1/beta answers. */");
  lines.push(`export const BETA_CHECKLIST = ${JSON.stringify({ copy: bundle.beta.copy, page: bundle.beta.page, project: bundle.beta.project, items: bundle.beta.items })} as const;`);
  lines.push("/** The lifecycle mails of a new account (registry/mails.json, ADR 0076 decision 6). English. The backend renders and sends them. */");
  lines.push(`export const LIFECYCLE_MAILS = ${JSON.stringify((({ description, version, ...rest }) => rest)(bundle.mails))} as const;`);
  lines.push("/** The beta mails (registry/beta-mails.json, ADR 0064). English. The backend renders and sends them (src/api/beta.ts). */");
  lines.push(`export const BETA_MAILS = ${JSON.stringify((({ description, version, ...rest }) => rest)(bundle.betaMails))} as const;`);
  lines.push("/** User stats metrics, notes and summary rules (registry/stats.json, docs/USER_STATS_SPEC.md). The core counts; this names what it counts. */");
  lines.push(`export const STATS_CATALOG = ${JSON.stringify({ metrics: bundle.stats.metrics, roles: bundle.stats.roles, notes: bundle.stats.notes.map(({ when, ...n }) => n), rules: bundle.stats.rules })} as const;`);
  lines.push("/** Opt-in, content-free agent index metrics, answer-time buckets and rules (registry/stats.json, docs/AGENT_INDEX_SPEC.md, ADR 0091 §6). */");
  lines.push(`export const AGENT_INDEX_CATALOG = ${JSON.stringify({ metrics: bundle.stats.agentIndex.metrics, rules: bundle.stats.agentIndex.rules })} as const;`);
  lines.push("/** Widgets, controls and their options (registry/widgets.json, docs/WIDGETS_V2_SPEC.md, ADR 0073). English copy; localize with registryText(). The widget view and the snapshot limits read this. */");
  lines.push(`export const REGISTRY_WIDGETS = ${JSON.stringify((({ description, version, ...rest }) => rest)(bundle.widgets))} as const;`);
  lines.push("/** The site events (registry/analytics.json, factory telemetry standard §3). The admin page's goal list and the site Worker's allowlist read this. */");
  lines.push(`export const SITE_EVENTS = ${JSON.stringify(bundle.analytics.events)} as const;`);
  lines.push(`export const CTA_GOALS: readonly string[] = SITE_EVENTS.map((e) => e.name);`);
  lines.push("");
  lines.push("/** What each connected agent may do (registry/agent-access.json, ADR 0096). The backend enforces it; the apps render it. */");
  lines.push(`export const AGENT_ACCESS = ${JSON.stringify((({ description, version, ...rest }) => rest)(bundle.agentAccess))} as const;`);
  lines.push("");
  lines.push("/** Apps Septena imports from, or plans to (registry/import-sources.json, ADR 0021). English detail; localize with registryText(). */");
  lines.push(`export const IMPORT_SOURCES = ${JSON.stringify(bundle.importSources.sources)} as const;`);
  lines.push("");
  lines.push(`export const REGISTRY_INTEROP = ${JSON.stringify((({ description, version, ...rest }) => rest)(bundle.interop))} as const;`);
  lines.push("");
  lines.push("// Localized registry copy (ADR 0020). Keys are the English text.");
  const { en: _en, ...TRANSLATIONS } = bundle.translations;
  lines.push(L10N.tsTables(BY_KEY, TRANSLATIONS));
  lines.push("");
  return lines.join("\n");
}
