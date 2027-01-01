import { assert } from "./lib/common.mjs";
import * as L10N from "./l10n.mjs";
import { BY_KEY, L, LOpt, swiftCaseRef, swiftOptStr, swiftStr } from "./lib/swift.mjs";

// First run (ADR 0015): the steps, copy and button actions every client
// renders. `kind` picks the view; `action` is the only behavior a button may
// name, so a client implements a closed set and the registry stays data.
// `createAccount` and `account` are the two ways in from the welcome (new
// account, existing account); `beta` thanks an invited tester after sign-in;
// `devices` points a new account at `getUrl` (QR on a large screen, the link
// on a phone, ADR 0076).
// `tour`: the shape tour at the start of the welcome (ADR 0087), drawn from `firstRun.tour`.
export const FIRST_RUN_KINDS = new Set(["intro", "createAccount", "account", "greeting", "tour", "beta", "choices", "connectAgent", "devices", "letters", "finish"]);
// `createAccount` and `showSignIn` open the two account steps from the
// welcome; `importTasks` opens the client's import picker (#814).
export const FIRST_RUN_ACTIONS = new Set(["next", "finish", "signIn", "createAccount", "showSignIn", "importTasks", "importThings", "importReminders", "copySetupPrompt", "openClaudeDirectory", "copyConnectorUrl", "copy", "startLocal"]);
// `betaMember`: the account is in the beta, by code or open (`GET /v1/beta`, ADR 0078).
// `welcomeSeen`: this device stamped `firstRun.deviceCompletionSetting`; `agentConnected`: the account
// has an agent (ADR 0087).
export const FIRST_RUN_CONDITIONS = new Set(["signedIn", "betaMember", "welcomeSeen", "agentConnected"]);
// The welcome paths (ADR 0087, FIRST_RUN_JOURNEY_SPEC §3.2) and the mini views a tour card can draw (§3.5).
export const FIRST_RUN_PATHS = ["newAccount", "newDevice", "local", "replay"];
export const TOUR_MINIS = new Set(["inboxBand", "fade", "agentTurn", "projectNotes"]);
// The section ids of septena.app/anatomy (site `lib/anatomy.ts`).
export const ANATOMY_SECTIONS = new Set(["inbox", "today", "fade", "places", "agents", "review"]);
const TOUR_MAX_CARDS = 4;
const STARTER_EXTRAS_MAX = 2;

export function validateFirstRun(surfaces, icons, caps, settings, extra = {}) {
  const fr = surfaces.firstRun;
  assert(fr && Array.isArray(fr.steps) && fr.steps.length > 0, "surfaces.json: firstRun.steps missing");
  assert(fr.featureId in caps.capabilities, `surfaces.json: firstRun unknown featureId "${fr.featureId}"`);
  const done = settings.keys[fr.completionSetting];
  assert(done && done.scope === "synced", `surfaces.json: firstRun.completionSetting "${fr.completionSetting}" must be a synced settings key`);
  assert(typeof fr.connectorUrl === "string" && fr.connectorUrl.startsWith("https://"), "surfaces.json: firstRun.connectorUrl must be an https URL");
  assert(typeof fr.claudeDirectoryUrl === "string" && fr.claudeDirectoryUrl.startsWith("https://"), "surfaces.json: firstRun.claudeDirectoryUrl must be an https URL");
  assert(typeof fr.prompts?.setup === "string" && typeof fr.prompts?.first === "string", "surfaces.json: firstRun.prompts needs setup and first");
  // The one link to every app (ADR 0076): the devices step and the starter
  // devices task both point at it.
  assert(typeof fr.getUrl === "string" && fr.getUrl.startsWith("https://"), "surfaces.json: firstRun.getUrl must be an https URL");
  assert(typeof fr.lettersUrl === "string" && fr.lettersUrl.startsWith("https://"), "surfaces.json: firstRun.lettersUrl must be an https URL");
  const getLink = fr.getUrl.replace(/^https:\/\//, "");
  const devicesTask = (fr.starterProject?.tasks ?? []).find((t) => t.key === "devices");
  assert(!devicesTask || (devicesTask.detail ?? "").includes(getLink), `surfaces.json: firstRun.starterProject.devices detail must name ${getLink} (firstRun.getUrl)`);
  for (const st of fr.steps.filter((x) => x.kind === "devices")) {
    assert(typeof st.qr?.detail === "string" && st.qr.detail.length > 0, `surfaces.json: firstRun ${st.id} needs qr.detail`);
  }
  // While Septena is not live in the Claude directory, the Claude choice
  // copies the connector URL instead of opening a listing that does not exist.
  assert(typeof fr.connectAgent?.claudeListed === "boolean", "surfaces.json: firstRun.connectAgent.claudeListed must be true or false");
  const claudeChoice = fr.steps.flatMap((x) => x.choices ?? []).find((c) => c.id === "claude");
  if (claudeChoice) {
    const opens = claudeChoice.action === "openClaudeDirectory";
    assert(opens === fr.connectAgent.claudeListed, `surfaces.json: firstRun claude choice must ${fr.connectAgent.claudeListed ? "use openClaudeDirectory" : "copy the connector URL (copyConnectorUrl)"} while firstRun.connectAgent.claudeListed is ${fr.connectAgent.claudeListed}`);
  }
  // The agents whose own directory lists Septena (#1259). Settings, Agents
  // shows a button for each listed one; the claude entry follows claudeListed.
  const dirs = fr.connectAgent.directories;
  assert(Array.isArray(dirs) && dirs.length > 0, "surfaces.json: firstRun.connectAgent.directories missing");
  const dirIds = new Set();
  const logoIds = new Set((icons.agentLogos?.logos ?? []).map((l) => l.id));
  for (const d of dirs) {
    assert(typeof d.id === "string" && !dirIds.has(d.id), `surfaces.json: firstRun.connectAgent.directories id "${d.id}" missing or repeated`);
    dirIds.add(d.id);
    assert(typeof d.name === "string" && d.name.length > 0, `surfaces.json: directories.${d.id} needs a name`);
    assert(logoIds.has(d.logo), `surfaces.json: directories.${d.id} logo "${d.logo}" is not in icons.json agentLogos`);
    assert(typeof d.listed === "boolean", `surfaces.json: directories.${d.id} listed must be true or false`);
    assert(d.listed ? typeof d.url === "string" && d.url.startsWith("https://") : d.url === null, `surfaces.json: directories.${d.id} needs an https url when listed and null when not`);
  }
  // Every other place that lists the connector (#1483). The site's /agents gallery reads these.
  const cats = fr.connectAgent.catalogs;
  assert(Array.isArray(cats), "surfaces.json: firstRun.connectAgent.catalogs missing");
  for (const c of cats) {
    assert(typeof c.id === "string" && !dirIds.has(c.id), `surfaces.json: catalogs id "${c.id}" missing or repeated`);
    dirIds.add(c.id);
    assert(typeof c.name === "string" && c.name.length > 0, `surfaces.json: catalogs.${c.id} needs a name`);
    assert(["registry", "catalog", "list"].includes(c.kind), `surfaces.json: catalogs.${c.id} kind must be registry, catalog or list`);
    assert(typeof c.listed === "boolean", `surfaces.json: catalogs.${c.id} listed must be true or false`);
    assert(c.listed ? typeof c.url === "string" && c.url.startsWith("https://") : c.url === null, `surfaces.json: catalogs.${c.id} needs an https url when listed and null when not`);
  }
  const claudeDir = dirs.find((d) => d.id === "claude");
  assert(claudeDir && claudeDir.listed === fr.connectAgent.claudeListed && (!claudeDir.listed || claudeDir.url === fr.claudeDirectoryUrl), "surfaces.json: directories.claude must match claudeListed and claudeDirectoryUrl");
  assert(typeof fr.firstSaveCue === "string" && fr.firstSaveCue.length > 0, "surfaces.json: firstRun.firstSaveCue missing");
  assert(typeof fr.todayCue === "string" && fr.todayCue.length > 0, "surfaces.json: firstRun.todayCue missing (#1260)");
  // The starter project a new account gets (#812): real, deletable rows.
  const sp = fr.starterProject;
  assert(sp && typeof sp.title === "string" && sp.title.length > 0, "surfaces.json: firstRun.starterProject.title missing");
  assert(Array.isArray(sp.tasks) && sp.tasks.length > 0, "surfaces.json: firstRun.starterProject.tasks missing");
  const spKeys = new Set();
  for (const t of sp.tasks) {
    assert(typeof t.key === "string" && !spKeys.has(t.key), `surfaces.json: firstRun.starterProject task key "${t.key}" missing or repeated`);
    spKeys.add(t.key);
    assert(typeof t.title === "string" && t.title.length > 0, `surfaces.json: firstRun.starterProject.${t.key} missing title`);
    if (t.discuss !== undefined) {
      assert(typeof t.discuss.body === "string" && (t.discuss.options ?? []).length >= 2, `surfaces.json: firstRun.starterProject.${t.key}.discuss needs a body and two options`);
    }
  }
  const getStarted = surfaces.notices.items.find((n) => n.id === "getStarted");
  const stepIds = new Set((getStarted?.steps ?? []).map((st) => st.id));
  const platforms = new Set(caps.platforms);
  const ids = new Set();
  const checkButton = (ctx, b) => {
    if (b === undefined) return;
    assert(typeof b.title === "string" && b.title.length > 0, `surfaces.json: firstRun ${ctx} button missing title`);
    assert(FIRST_RUN_ACTIONS.has(b.action), `surfaces.json: firstRun ${ctx} unknown action "${b.action}"`);
    // A link may name the platforms that run its action (ADR 0077: `startLocal` ships on web first).
    for (const p of b.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${ctx} unknown platform "${p}"`);
  };
  for (const st of fr.steps) {
    assert(!ids.has(st.id), `surfaces.json: firstRun duplicate step "${st.id}"`);
    ids.add(st.id);
    assert(FIRST_RUN_KINDS.has(st.kind), `surfaces.json: firstRun ${st.id} unknown kind "${st.kind}"`);
    assert(st.icon in icons.icons, `surfaces.json: firstRun ${st.id} unknown icon "${st.icon}"`);
    assert(typeof st.title === "string" && st.title.length > 0, `surfaces.json: firstRun ${st.id} missing title`);
    // `platforms` limits a step to those platforms (absent: every platform);
    // `featureId` skips it where that capability does not ship (ADR 0015).
    for (const p of st.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id} unknown platform "${p}"`);
    if (st.featureId !== undefined) assert(st.featureId in caps.capabilities, `surfaces.json: firstRun ${st.id} unknown featureId "${st.featureId}"`);
    for (const c of [st.skipWhen, st.requires]) {
      if (c !== undefined) assert(FIRST_RUN_CONDITIONS.has(c), `surfaces.json: firstRun ${st.id} unknown condition "${c}"`);
    }
    if (st.completesGetStartedStep !== undefined) {
      assert(stepIds.has(st.completesGetStartedStep), `surfaces.json: firstRun ${st.id} unknown Get started step "${st.completesGetStartedStep}"`);
    }
    for (const pt of st.points ?? []) assert(pt.icon in icons.icons, `surfaces.json: firstRun ${st.id} point unknown icon "${pt.icon}"`);
    // `platforms` on a point limits it to those platforms (absent: every platform). The beta step's
    // checklist point says "Settings ▸ Beta" only where the Beta page ships (web first, ADR 0079,
    // #1276–#1278); the other platforms keep the seeded-project point until theirs ships.
    for (const pt of st.points ?? []) for (const p of pt.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id} point unknown platform "${p}"`);
    for (const ch of st.choices ?? []) {
      assert(ch.icon in icons.icons, `surfaces.json: firstRun ${st.id}.${ch.id} unknown icon "${ch.icon}"`);
      // `logo`: the agent's mark (`icons.json` `agentLogos`, or the fallback id for any other agent),
      // drawn in place of the icon on every platform.
      if (st.kind === "connectAgent") {
        const known = (icons.agentLogos?.logos ?? []).some((l) => l.id === ch.logo) || ch.logo === icons.agentLogos?.fallback?.id;
        assert(known, `surfaces.json: firstRun ${st.id}.${ch.id} logo "${ch.logo}" is not in icons.json agentLogos`);
      }
      assert(FIRST_RUN_ACTIONS.has(ch.action), `surfaces.json: firstRun ${st.id}.${ch.id} unknown action "${ch.action}"`);
      for (const p of ch.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id}.${ch.id} unknown platform "${p}"`);
    }
    checkButton(`${st.id}.primary`, st.primary);
    checkButton(`${st.id}.secondary`, st.secondary);
    checkButton(`${st.id}.afterDone`, st.afterDone);
    // `links`: quiet text buttons under the primary one (Arrival's Sign in
    // and Import). `hints`: one line limited to some platforms.
    (st.links ?? []).forEach((b, i) => checkButton(`${st.id}.links[${i}]`, b));
    for (const h of st.hints ?? []) {
      assert(typeof h.detail === "string" && h.detail.length > 0, `surfaces.json: firstRun ${st.id} hint missing detail`);
      for (const p of h.platforms ?? []) assert(platforms.has(p), `surfaces.json: firstRun ${st.id} hint unknown platform "${p}"`);
    }
    if (st.kind === "choices" || st.kind === "connectAgent") assert((st.choices ?? []).length > 0, `surfaces.json: firstRun ${st.id} needs choices`);
    if (st.kind === "letters") {
      for (const k of ["toggle", "toggleDetail", "placeholder", "submit", "sending", "sent", "badEmail", "failed"]) {
        assert(typeof st.letters?.[k] === "string" && st.letters[k].length > 0, `surfaces.json: firstRun ${st.id} needs letters.${k}`);
      }
    }
    for (const ch of st.choices ?? []) assert((ch.action === "copy") === (typeof ch.value === "string" && ch.value.length > 0), `surfaces.json: firstRun ${st.id}.${ch.id}: "value" goes with the copy action, and only with it`);
  }
  assert(fr.steps[fr.steps.length - 1].kind === "finish", "surfaces.json: firstRun last step must be kind finish");
  validateWelcome(fr, caps, settings, extra);
}

/** The welcome of ADR 0087: the device flag, the paths, the tour cards and the starter tasks that practise them. */
function validateWelcome(fr, caps, settings, { castById, rules } = {}) {
  const flag = settings.keys[fr.deviceCompletionSetting];
  assert(flag && flag.scope === "device" && flag.type === "string" && flag.format === "stamp" && typeof flag.storageKey === "string", `surfaces.json: firstRun.deviceCompletionSetting "${fr.deviceCompletionSetting}" must be a device-scoped stamp with a storageKey in settings.json`);
  const stepIds = new Map(fr.steps.map((st) => [st.id, st]));
  assert(fr.paths && typeof fr.paths === "object", "surfaces.json: firstRun.paths missing");
  // The order after the tour never changes: beta, agent, devices (ADR 0087 decision 4).
  const ORDER = ["greeting", "done", "tour", "beta", "connectAgent", "otherDevices", "letters"];
  for (const name of FIRST_RUN_PATHS) {
    const pathSteps = fr.paths[name];
    assert(Array.isArray(pathSteps) && pathSteps.length > 0, `surfaces.json: firstRun.paths.${name} missing`);
    for (const id of pathSteps) assert(stepIds.has(id), `surfaces.json: firstRun.paths.${name} unknown step "${id}"`);
    const order = pathSteps.map((id) => ORDER.indexOf(id));
    assert(order.every((n) => n >= 0) && order.every((n, i) => i === 0 || n > order[i - 1]), `surfaces.json: firstRun.paths.${name} must keep the order tour, beta, connectAgent, otherDevices, letters`);
    assert(pathSteps[0] === (name === "newDevice" ? "done" : "greeting") && pathSteps[1] === "tour", `surfaces.json: firstRun.paths.${name} opens with a greeting before the tour`);
  }
  assert(!fr.paths.newDevice.includes("beta"), "surfaces.json: firstRun.paths.newDevice never shows the beta step");
  assert(stepIds.get("tour")?.kind === "tour", "surfaces.json: firstRun needs a tour step of kind tour");

  const tour = fr.tour;
  assert(tour && Array.isArray(tour.cards), "surfaces.json: firstRun.tour.cards missing");
  assert(tour.cards.length >= 1 && tour.cards.length <= TOUR_MAX_CARDS, `surfaces.json: firstRun.tour has 1 to ${TOUR_MAX_CARDS} cards (one idea each)`);
  assert(typeof tour.link?.title === "string" && /^https:\/\/septena\.app\/anatomy$/.test(tour.link?.url ?? ""), "surfaces.json: firstRun.tour.link needs a title and the septena.app/anatomy url");
  const chromeIds = new Set((tour.chrome ?? []).map((c) => c.id));
  for (const id of ["tourNext", "tourContinue", "tourSkip", "tourProgress"]) assert(chromeIds.has(id), `surfaces.json: firstRun.tour.chrome needs ${id}`);
  const cardIds = new Set();
  for (const card of tour.cards) {
    const at = `surfaces.json: firstRun.tour.${card.id}`;
    assert(typeof card.id === "string" && !cardIds.has(card.id), `${at}: id missing or repeated`);
    cardIds.add(card.id);
    assert(TOUR_MINIS.has(card.mini), `${at}: unknown mini "${card.mini}"`);
    assert(ANATOMY_SECTIONS.has(card.anatomy), `${at}: unknown anatomy section "${card.anatomy}"`);
    assert(card.featureId in caps.capabilities, `${at}: unknown featureId "${card.featureId}"`);
    for (const k of ["title", "body", "label"]) assert(typeof card[k] === "string" && card[k].length > 0, `${at}: missing ${k}`);
    // No wall of text: one or two sentences.
    assert((card.body.match(/[.?!](\s|$)/g) ?? []).length <= 2, `${at}: body is at most two sentences`);
    assert(!/[\u2014\u2013]/.test(card.title + card.body + card.label), `${at}: no em or en dashes in copy`);
  }
  // The weekly review is distinct from the age threshold. Validate explicit durations only.
  if (rules) {
    const words = { 7: "a week" }[rules.fadeWindowDays];
    const fadeCopy = [...tour.cards.filter((c) => c.mini === "fade").map((c) => c.body), ...(fr.starterProject.tasks ?? []).filter((t) => tour.cards.find((c) => c.id === t.practises)?.mini === "fade").map((t) => t.detail)];
    for (const text of fadeCopy) if (/\b(?:a|two|\d+) (?:weeks?|days?)\b/i.test(text)) assert(words && text.includes(words), `surfaces.json: the fade copy must say "${words ?? `${rules.fadeWindowDays} days`}" while rules.fadeWindowDays is ${rules.fadeWindowDays}`);
  }
  if (castById) resolveTour(fr, castById);

  // The starter project practises the tour: one task per card, in card order, then at most two extras.
  const tasks = fr.starterProject.tasks;
  const settingsPageIds = new Set((settings.pages ?? []).map((pg) => pg.id));
  const practising = tasks.filter((t) => t.practises !== undefined);
  for (const t of practising) assert(cardIds.has(t.practises), `surfaces.json: firstRun.starterProject.${t.key} practises unknown card "${t.practises}"`);
  assert(practising.map((t) => t.practises).join() === tour.cards.map((c) => c.id).join(), "surfaces.json: firstRun.starterProject needs one task per tour card, in card order");
  assert(tasks.slice(0, practising.length).every((t) => t.practises !== undefined), "surfaces.json: firstRun.starterProject lists the practising tasks first");
  assert(tasks.length - practising.length <= STARTER_EXTRAS_MAX, `surfaces.json: firstRun.starterProject has at most ${STARTER_EXTRAS_MAX} extra tasks`);
  for (const t of tasks) {
    assert(typeof t.detail === "string" && t.detail.length > 0, `surfaces.json: firstRun.starterProject.${t.key} needs a detail with the gesture`);
    assert(!/[\u2014\u2013]/.test(t.title + t.detail), `surfaces.json: firstRun.starterProject.${t.key}: no em or en dashes`);
    if (t.inbox !== undefined) assert(t.inbox === true, `surfaces.json: firstRun.starterProject.${t.key}.inbox is true or absent`);
    if (t.requires !== undefined) assert(t.requires === "signedIn", `surfaces.json: firstRun.starterProject.${t.key}.requires is signedIn or absent`);
    // One button under the task's detail (#938): `opens` names a Settings page as `settings.<page id>`.
    if (t.action !== undefined) {
      const page = starterActionSettingsPage(t.action);
      assert(page !== null && settingsPageIds.has(page), `surfaces.json: firstRun.starterProject.${t.key}.action.opens must be settings.<a settings.json page id>`);
      assert(typeof t.action.label === "string" && t.action.label.length > 0, `surfaces.json: firstRun.starterProject.${t.key}.action needs a label`);
      assert(!/[\u2014\u2013]/.test(t.action.label), `surfaces.json: firstRun.starterProject.${t.key}.action.label: no em or en dashes`);
    }
  }
  const inboxCard = tasks.find((t) => tour.cards.find((c) => c.id === t.practises)?.mini === "inboxBand");
  assert(!inboxCard || inboxCard.inbox === true, "surfaces.json: the starter task that practises the inbox card starts in the Inbox (inbox: true)");
}

/** The Settings page id a starter task's action opens (`settings.<page id>`), or null. */
export function starterActionSettingsPage(action) {
  const m = /^settings\.([a-z_]+)$/.exec(action?.opens ?? "");
  return m ? m[1] : null;
}

/**
 * The title of every starter task that has an action, in English and in every translation, to its key
 * (#938). The seeded task row carries no starter key, so a shell finds the action by the task's title.
 */
export function starterActionTitles(fr, translations) {
  const out = new Map();
  for (const t of fr.starterProject.tasks.filter((x) => x.action !== undefined)) {
    for (const table of Object.values(translations ?? {})) {
      const entry = table[t.title];
      const text = typeof entry === "string" ? entry : entry?.text;
      if (typeof text === "string" && text.trim().length > 0 && !out.has(text.trim())) out.set(text.trim(), t.key);
    }
    if (!out.has(t.title)) out.set(t.title, t.key);
  }
  return out;
}

/**
 * The tour cards with their `sample` keys replaced by cast text (ADR 0087, spec §3.4). Throws when a key
 * does not resolve. The result is what every client draws: `scene` holds the words for the card's mini view.
 */
export function resolveTour(fr, castById) {
  const tour = fr.tour;
  const person = castById[tour.cast];
  assert(person, `surfaces.json: firstRun.tour.cast "${tour.cast}" is not in registry/cast`);
  const moment = person.moments.find((m) => m.id === tour.moment);
  assert(moment, `surfaces.json: firstRun.tour.moment "${tour.moment}" is not a moment of cast/${tour.cast}`);
  const task = (id, at) => {
    const found = moment.tasks.find((t) => t.id === id);
    assert(found, `surfaces.json: firstRun.tour.${at}: cast task "${id}" not found`);
    return found;
  };
  const scenes = {
    inboxBand: (s, at) => ({
      inbox: s.inbox.map((id) => ({ title: task(id, at).title, proposal: task(id, at).proposal === true })),
      capture: s.capture ? moment.capture.title : null,
      today: s.today.map((id) => task(id, at).title),
    }),
    fade: (s, at) => {
      assert(typeof moment.faded[s.faded] === "string", `surfaces.json: firstRun.tour.${at}: faded[${s.faded}] not found`);
      return { before: task(s.tasks[0], at).title, faded: moment.faded[s.faded], after: task(s.tasks[1], at).title };
    },
    agentTurn: () => ({
      title: moment.agent.title,
      question: moment.agent.question,
      options: moment.agent.options.slice(0, 2),
      answer: moment.agent.bodies[0],
      artifact: moment.agent.artifact,
    }),
    projectNotes: (s, at) => {
      assert(person.projects.some((p) => p.title === s.project), `surfaces.json: firstRun.tour.${at}: cast project "${s.project}" not found`);
      assert(typeof s.notes === "string" && typeof s.say === "string", `surfaces.json: firstRun.tour.${at}: sample needs notes and say`);
      return { project: s.project, notes: s.notes, tasks: s.tasks.map((id) => task(id, at).title), agentTitle: s.agent ? moment.agent.title : null, say: s.say };
    },
  };
  return {
    cast: tour.cast,
    cards: tour.cards.map((card) => ({
      id: card.id,
      mini: card.mini,
      featureId: card.featureId,
      title: card.title,
      body: card.body,
      label: card.label,
      url: `${tour.link.url}#${card.anatomy}`,
      showLink: card.showLink !== false,
      scene: scenes[card.mini](card.sample ?? {}, card.id),
    })),
  };
}


export function swiftFirstRun(lines, bundle, ctx) {
  const { surfaces } = bundle;
  const { emitIdEnum } = ctx;
  // 8b. First run (surfaces.json `firstRun`)
  const fr = surfaces.firstRun;
  emitIdEnum("RegistryFirstRunStepID", "Canonical first-run step IDs (`registry/surfaces.json` `firstRun.steps`).", fr.steps.map((s) => s.id));
  emitIdEnum("RegistryFirstRunActionID", "Canonical first-run button action IDs (`registry/surfaces.json` `firstRun.steps`).", [...FIRST_RUN_ACTIONS]);
  emitIdEnum("RegistryFirstRunPathID", "The welcome cases (`registry/surfaces.json` `firstRun.paths`, ADR 0087).", FIRST_RUN_PATHS);
  const frButton = (b) => (b === undefined ? "nil" : `RegistryFirstRunButton(title: ${L(b.title, b, "title")}, action: ${swiftCaseRef(b.action)})`);
  const frLetters = (lt) => (lt === undefined ? "nil" : `RegistryFirstRunLetters(toggle: ${L(lt.toggle, lt, "toggle")}, toggleDetail: ${L(lt.toggleDetail, lt, "toggleDetail")}, placeholder: ${L(lt.placeholder, lt, "placeholder")}, submit: ${L(lt.submit, lt, "submit")}, sending: ${L(lt.sending, lt, "sending")}, sent: ${L(lt.sent, lt, "sent")}, badEmail: ${L(lt.badEmail, lt, "badEmail")}, failed: ${L(lt.failed, lt, "failed")})`);
  lines.push("/// One button in the first run. `action` is one of a closed set the client implements.");
  lines.push("struct RegistryFirstRunButton: Sendable, Hashable {");
  lines.push("  let title: String");
  lines.push("  let action: RegistryFirstRunActionID");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryFirstRunPoint: Sendable, Hashable {");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One line a step shows only on `platforms` (empty: every platform).");
  lines.push("struct RegistryFirstRunHint: Sendable, Hashable {");
  lines.push("  let text: String");
  lines.push("  let platforms: [String]");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryFirstRunChoice: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let icon: String");
  lines.push("  /// The agent's mark id (`icons.json` `agentLogos`) on a connect choice.");
  lines.push("  let logo: String?");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  let action: RegistryFirstRunActionID");
  lines.push("  /// The text the `copy` action puts on the pasteboard.");
  lines.push("  let value: String?");
  lines.push("  let platforms: [String]");
  lines.push("}");
  lines.push("");
  lines.push("/// Copy and error lines for the `letters` opt-in step.");
  lines.push("struct RegistryFirstRunLetters: Sendable, Hashable {");
  lines.push("  let toggle: String");
  lines.push("  let toggleDetail: String");
  lines.push("  let placeholder: String");
  lines.push("  let submit: String");
  lines.push("  let sending: String");
  lines.push("  let sent: String");
  lines.push("  let badEmail: String");
  lines.push("  let failed: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One first-run step (`registry/surfaces.json` `firstRun.steps`). `kind` picks the view.");
  lines.push("struct RegistryFirstRunStep: Sendable, Hashable, Identifiable {");
  lines.push("  let id: RegistryFirstRunStepID");
  lines.push("  let kind: String");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let body: String");
  lines.push("  let footnote: String?");
  lines.push("  let returningTitle: String?");
  lines.push("  let returningBody: String?");
  lines.push("  let skipWhen: String?");
  lines.push("  let requires: String?");
  lines.push("  let completesGetStartedStep: String?");
  lines.push("  /// The platforms this step shows on; empty means every platform.");
  lines.push("  let platforms: [String]");
  lines.push("  /// The step shows only where this capability ships (`RegistryCapabilities.isAvailable`).");
  lines.push("  let featureId: String?");
  lines.push("  let points: [RegistryFirstRunPoint]");
  lines.push("  let choices: [RegistryFirstRunChoice]");
  lines.push("  let primary: RegistryFirstRunButton?");
  lines.push("  let secondary: RegistryFirstRunButton?");
  lines.push("  /// Replaces `secondary` once the step's work is done (paired, imported).");
  lines.push("  let afterDone: RegistryFirstRunButton?");
  lines.push("  /// Quiet text buttons under the primary button.");
  lines.push("  let links: [RegistryFirstRunButton]");
  lines.push("  let hints: [RegistryFirstRunHint]");
  lines.push("  /// The line under the QR code of a `devices` step.");
  lines.push("  let qrDetail: String?");
  lines.push("  let letters: RegistryFirstRunLetters?");
  lines.push("}");
  lines.push("");
  lines.push("/// One task of the starter project (`firstRun.starterProject.tasks`, #812).");
  lines.push("struct RegistryStarterTask: Sendable, Hashable {");
  lines.push("  let key: String");
  lines.push("  let title: String");
  lines.push("  let notes: String?");
  lines.push("  let today: Bool");
  lines.push("  /// Seed it with no project, so it shows in the Inbox band on Today (ADR 0087).");
  lines.push("  var inbox: Bool = false");
  lines.push("  /// The question of the seeded Discuss turn, with its tap-to-answer options.");
  lines.push("  let question: String?");
  lines.push("  let options: [String]");
  lines.push("  /// `signedIn`: left out where there is no account (local mode, ADR 0077).");
  lines.push("  var requires: String? = nil");
  lines.push("  /// The button under the task's detail (#938), or nil.");
  lines.push("  var action: RegistryStarterAction? = nil");
  lines.push("}");
  lines.push("");
  lines.push("/// The button a starter task shows under its detail (`firstRun.starterProject.tasks[].action`, #938).");
  lines.push("struct RegistryStarterAction: Sendable, Hashable {");
  lines.push("  /// The Settings page it opens (`RegistrySettings.PageID`).");
  lines.push("  let settingsPage: String");
  lines.push("  let label: String");
  lines.push("}");
  lines.push("");
  lines.push("/// An agent whose own connector directory lists Septena (`firstRun.connectAgent.directories`, #1259).");
  lines.push("struct RegistryAgentDirectory: Identifiable, Sendable, Hashable {");
  lines.push("  let id: String");
  lines.push("  let name: String");
  lines.push("  /// `icons.json` `agentLogos` id.");
  lines.push("  let logo: String");
  lines.push("  let url: String");
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryFirstRun {");
  lines.push(`  static let featureId: String = ${swiftStr(fr.featureId)}`);
  lines.push(`  /// The synced setting that records a finished first run, so a second device skips it.`);
  lines.push(`  static let completionSetting: String = ${swiftStr(fr.completionSetting)}`);
  lines.push(`  static let connectorUrl: String = ${swiftStr(fr.connectorUrl)}`);
  lines.push(`  static let claudeDirectoryUrl: String = ${swiftStr(fr.claudeDirectoryUrl)}`);
  lines.push("  /// The listed directories, in the order Settings, Agents shows them.");
  lines.push("  static let agentDirectories: [RegistryAgentDirectory] = [");
  for (const d of fr.connectAgent.directories.filter((d) => d.listed)) {
    lines.push(`    RegistryAgentDirectory(id: ${swiftStr(d.id)}, name: ${swiftStr(d.name)}, logo: ${swiftStr(d.logo)}, url: ${swiftStr(d.url)}),`);
  }
  lines.push("  ]");
  lines.push("  /// The one link to every app; the `devices` step shows it as a QR code and a link (ADR 0076).");
  lines.push(`  static let getUrl: String = ${swiftStr(fr.getUrl)}`);
  lines.push(`  static let lettersUrl: String = ${swiftStr(fr.lettersUrl)}`);
  const frBack = fr.chrome.find((c) => c.id === "back");
  lines.push(`  static let backTitle: String = ${L(frBack.label, frBack, "label")}`);
  const frClose = fr.chrome.find((c) => c.id === "close");
  lines.push(`  static let closeTitle: String = ${L(frClose.label, frClose, "label")}`);
  lines.push(`  static let setupPrompt: String = ${L(fr.prompts.setup, fr.prompts, "setup")}`);
  lines.push(`  static let firstPrompt: String = ${L(fr.prompts.first, fr.prompts, "first")}`);
  {
    const conn = fr.steps.find((s) => s.id === "connectAgent")?.connected;
    if (conn) {
      lines.push(`  static let agentConnectedTitle: String = ${L(conn.title, conn, "title")}`);
      lines.push(`  static let agentConnectedBody: String = ${L(conn.body, conn, "body")}`);
      lines.push(`  static let agentConnectedTip: String = ${L(conn.tip, conn, "tip")}`);
      lines.push(`  static let agentConnectedFallback: String = ${L(conn.fallbackAgent, conn, "fallbackAgent")}`);
    }
  }
  lines.push("  /// The one-time line after the first task saved on Today (#814).");
  lines.push(`  static let firstSaveCue: String = ${L(fr.firstSaveCue, fr, "firstSaveCue")}`);
  {
    const sp = fr.starterProject;
    lines.push("  /// The starter project a new account gets once (#812).");
    lines.push(`  static let starterProjectTitle: String = ${L(sp.title, sp, "title")}`);
    lines.push(`  static let starterProjectNotes: String = ${L(sp.body, sp, "body")}`);
    lines.push("  static let starterTasks: [RegistryStarterTask] = [");
    for (const t of sp.tasks) {
      const opts = (t.discuss?.options ?? []).map((o) => L(o.label, o, "label")).join(", ");
      const action = t.action ? `, action: RegistryStarterAction(settingsPage: ${swiftStr(starterActionSettingsPage(t.action))}, label: ${L(t.action.label, t.action, "label")})` : "";
      lines.push(`    RegistryStarterTask(key: ${swiftStr(t.key)}, title: ${L(t.title, t, "title")}, notes: ${LOpt(t.detail, t, "detail")}, today: ${t.today === true}, inbox: ${t.inbox === true}, question: ${LOpt(t.discuss?.body, t.discuss ?? {}, "body")}, options: [${opts}]${t.requires ? `, requires: ${swiftStr(t.requires)}` : ""}${action}),`);
    }
    lines.push("  ]");
    lines.push("  /// The title of each starter task with an action, in every registry language, to its key (#938). The");
    lines.push("  /// seeded row carries no starter key, so the task page finds the action by the task's title.");
    const titles = [...starterActionTitles(fr, bundle.translations)];
    lines.push(`  static let starterActionTitles: [String: String] = [${titles.length ? titles.map(([title, key]) => `${swiftStr(title)}: ${swiftStr(key)}`).join(", ") : ":"}]`);
    lines.push("  /// The button for a task with this title, or nil when it is not a starter task with one.");
    lines.push("  static func starterAction(forTitle title: String) -> RegistryStarterAction? {");
    lines.push("    guard let key = starterActionTitles[title.trimmingCharacters(in: .whitespacesAndNewlines)] else { return nil }");
    lines.push("    return starterTasks.first { $0.key == key }?.action");
    lines.push("  }");
  }
  lines.push("  static let steps: [RegistryFirstRunStep] = [");
  for (const st of fr.steps) {
    const points = (st.points ?? []).filter((pt) => !pt.platforms || pt.platforms.some((p) => ["ios", "ipados", "macos"].includes(p))).map((pt) => `RegistryFirstRunPoint(icon: ${swiftStr(pt.icon)}, title: ${L(pt.title, pt, "title")}, detail: ${L(pt.detail, pt, "detail")})`).join(", ");
    const choices = (st.choices ?? []).map((ch) => `RegistryFirstRunChoice(id: ${swiftStr(ch.id)}, icon: ${swiftStr(ch.icon)}, logo: ${swiftOptStr(ch.logo)}, title: ${L(ch.title, ch, "title")}, detail: ${L(ch.detail, ch, "detail")}, action: ${swiftCaseRef(ch.action)}, value: ${swiftOptStr(ch.value)}, platforms: [${(ch.platforms ?? []).map(swiftStr).join(", ")}])`).join(", ");
    lines.push(`    RegistryFirstRunStep(id: ${swiftCaseRef(st.id)}, kind: ${swiftStr(st.kind)}, icon: ${swiftStr(st.icon)}, title: ${L(st.title, st, "title")}, body: ${st.body === undefined ? '""' : L(st.body, st, "body")}, footnote: ${LOpt(st.footnote, st, "footnote")}, returningTitle: ${LOpt(st.returningTitle, st, "returningTitle")}, returningBody: ${LOpt(st.returningBody, st, "returningBody")}, skipWhen: ${swiftOptStr(st.skipWhen)}, requires: ${swiftOptStr(st.requires)}, completesGetStartedStep: ${swiftOptStr(st.completesGetStartedStep)}, platforms: [${(st.platforms ?? []).map(swiftStr).join(", ")}], featureId: ${swiftOptStr(st.featureId)}, points: [${points}], choices: [${choices}], primary: ${frButton(st.primary)}, secondary: ${frButton(st.secondary)}, afterDone: ${frButton(st.afterDone)}, links: [${(st.links ?? []).filter((b) => !b.platforms || b.platforms.some((p) => ["ios", "ipados", "macos"].includes(p))).map(frButton).join(", ")}], hints: [${(st.hints ?? []).map((h) => `RegistryFirstRunHint(text: ${L(h.detail, h, "detail")}, platforms: [${(h.platforms ?? []).map(swiftStr).join(", ")}])`).join(", ")}], qrDetail: ${LOpt(st.qr?.detail, st.qr ?? {}, "detail")}, letters: ${frLetters(st.letters)}),`);
  }
  lines.push("  ]");
  lines.push("  /// The steps of each welcome case, in order (`firstRun.paths`, ADR 0087). A client drops each step whose");
  lines.push("  /// `requires` fails or whose `skipWhen` holds; the `tour` step expands to `RegistryFirstRunTour.cards`.");
  lines.push("  static let paths: [RegistryFirstRunPathID: [RegistryFirstRunStepID]] = [");
  for (const name of FIRST_RUN_PATHS) lines.push(`    ${swiftCaseRef(name)}: [${fr.paths[name].map(swiftCaseRef).join(", ")}],`);
  lines.push("  ]");
  lines.push("}");
  lines.push("");
  swiftTour(lines, bundle);
}

/** The shape tour for Apple (ADR 0087, spec §3.4): the cards with their cast text resolved, and the tour chrome. */
function swiftTour(lines, bundle) {
  const tour = bundle.surfaces.firstRun.tour;
  const resolved = bundle.firstRunTour;
  const chrome = (id) => tour.chrome.find((c) => c.id === id);
  const strs = (xs) => `[${xs.map(swiftStr).join(", ")}]`;
  const scene = (card) => {
    const s = card.scene;
    switch (card.mini) {
      case "inboxBand":
        return `.inboxBand(inbox: [${s.inbox.map((t) => `RegistryTourInboxTask(title: ${swiftStr(t.title)}, proposal: ${t.proposal})`).join(", ")}], capture: ${swiftOptStr(s.capture)}, today: ${strs(s.today)})`;
      case "fade":
        return `.fade(before: ${swiftStr(s.before)}, faded: ${swiftStr(s.faded)}, after: ${swiftStr(s.after)})`;
      case "agentTurn":
        return `.agentTurn(title: ${swiftStr(s.title)}, question: ${swiftStr(s.question)}, options: ${strs(s.options)}, answer: ${swiftStr(s.answer)}, artifact: ${swiftStr(s.artifact)})`;
      case "projectNotes":
        return `.projectNotes(project: ${swiftStr(s.project)}, notes: ${swiftStr(s.notes)}, tasks: ${strs(s.tasks)}, agentTitle: ${swiftOptStr(s.agentTitle)}, say: ${swiftStr(s.say)})`;
      default:
        throw new Error(`first-run: no Swift scene for mini "${card.mini}"`);
    }
  };
  lines.push("/// One Inbox row of the tour's `inboxBand` view. `proposal` draws the dashed box of an agent's suggestion.");
  lines.push("struct RegistryTourInboxTask: Sendable, Hashable {");
  lines.push("  let title: String");
  lines.push("  let proposal: Bool");
  lines.push("}");
  lines.push("");
  lines.push("/// What a tour card's small live view draws (`firstRun.tour.cards[].mini`, spec §3.5). The text is the");
  lines.push("/// cast's, resolved by gen-registries, so no client reads `registry/cast/`.");
  lines.push("enum RegistryTourScene: Sendable, Hashable {");
  lines.push("  case inboxBand(inbox: [RegistryTourInboxTask], capture: String?, today: [String])");
  lines.push("  case fade(before: String, faded: String, after: String)");
  lines.push("  case agentTurn(title: String, question: String, options: [String], answer: String, artifact: String)");
  lines.push("  case projectNotes(project: String, notes: String, tasks: [String], agentTitle: String?, say: String)");
  lines.push("}");
  lines.push("");
  lines.push("/// One card of the shape tour (`firstRun.tour.cards`). `label` is the one screen-reader sentence for the");
  lines.push("/// mini view; `url` opens its part of septena.app/anatomy. The card shows only where `featureId` ships.");
  lines.push("struct RegistryTourCard: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let featureId: String");
  lines.push("  let title: String");
  lines.push("  let body: String");
  lines.push("  let label: String");
  lines.push("  let url: String");
  lines.push("  let showLink: Bool");
  lines.push("  let scene: RegistryTourScene");
  lines.push("}");
  lines.push("");
  lines.push("/// The shape tour at the start of the welcome (`firstRun.tour`, ADR 0087).");
  lines.push("enum RegistryFirstRunTour {");
  lines.push("  static let cards: [RegistryTourCard] = [");
  resolved.cards.forEach((card, i) => {
    const src = tour.cards[i];
    lines.push(`    RegistryTourCard(id: ${swiftStr(card.id)}, featureId: ${swiftStr(card.featureId)}, title: ${L(card.title, src, "title")}, body: ${L(card.body, src, "body")}, label: ${L(card.label, src, "label")}, url: ${swiftStr(card.url)}, showLink: ${card.showLink}, scene: ${scene(card)}),`);
  });
  lines.push("  ]");
  lines.push(`  static let linkTitle: String = ${L(tour.link.title, tour.link, "title")}`);
  lines.push(`  static let nextTitle: String = ${L(chrome("tourNext").label, chrome("tourNext"), "label")}`);
  lines.push(`  static let continueTitle: String = ${L(chrome("tourContinue").label, chrome("tourContinue"), "label")}`);
  lines.push(`  static let skipTitle: String = ${L(chrome("tourSkip").label, chrome("tourSkip"), "label")}`);
  const progress = chrome("tourProgress");
  const t = L10N.swiftTemplate(BY_KEY, progress.l10nKeys?.label ?? progress.label);
  lines.push("  /// \"Step n of N\", read to screen readers instead of the dots.");
  lines.push(`  static func progress(${t.params}) -> String { ${t.body} }`);
  lines.push("}");
  lines.push("");
}
