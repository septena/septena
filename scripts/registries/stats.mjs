import { assert } from "./lib/common.mjs";
import { swiftStr } from "./lib/swift.mjs";

// ---- stats.json (docs/USER_STATS_SPEC.md §3, ADR 0063) ----
export function validateStats(stats) {
  assert(stats.version === 1, "stats.json: version must be 1");
  assert(Array.isArray(stats.roles) && stats.roles.length > 0, "stats.json: roles missing");
  const ids = new Set();
  for (const m of stats.metrics) {
    assert(/^[a-z]+(_[a-z]+)*$/.test(m.id) && !ids.has(m.id), `stats.json: bad or duplicate metric "${m.id}"`);
    ids.add(m.id);
    assert(stats.roles.includes(m.role), `stats.json: ${m.id} has unknown role "${m.role}"`);
    for (const f of ["period", "foundation", "activity"]) assert(typeof m[f] === "boolean", `stats.json: ${m.id} needs a boolean ${f}`);
    assert(m.maxPerDay === undefined || (Number.isInteger(m.maxPerDay) && m.maxPerDay > 0), `stats.json: ${m.id} maxPerDay must be a positive integer`);
  }
  for (const id of ["done", "done_agent", "let_go", "sweep", "wrap_up", "created", "created_agent", "faded", "deferred", "worked_on"]) {
    assert(ids.has(id), `stats.json: the core counts "${id}", so the catalog needs it`);
  }
  const noteIds = new Set();
  for (const n of stats.notes) {
    assert(/^[a-z]+(_[a-z]+)*$/.test(n.id) && !noteIds.has(n.id), `stats.json: bad or duplicate note "${n.id}"`);
    noteIds.add(n.id);
    assert(Array.isArray(n.params) && typeof n.when === "string" && n.when.length > 0, `stats.json: note ${n.id} needs params and when`);
  }
  for (const [k, v] of Object.entries(stats.rules)) assert(Number.isInteger(v) && v > 0, `stats.json: rules.${k} must be a positive integer`);
  assert(stats.rules.defaultWeekEndsOn <= 7, "stats.json: rules.defaultWeekEndsOn must be 1..7");

  // Agent index (docs/AGENT_INDEX_SPEC.md §3, ADR 0091 §6).
  const ai = stats.agentIndex;
  assert(ai && typeof ai === "object", "stats.json: agentIndex missing");
  assert(Array.isArray(ai.metrics) && ai.metrics.length > 0, "stats.json: agentIndex.metrics missing");
  const aiIds = new Set();
  const buckets = [];
  for (const m of ai.metrics) {
    assert(/^[a-z0-9]+(_[a-z0-9]+)*$/.test(m.id ?? "") && !aiIds.has(m.id), `stats.json: bad or duplicate agentIndex metric "${m.id}"`);
    assert(!ids.has(m.id), `stats.json: agentIndex metric "${m.id}" collides with user stats metric`);
    aiIds.add(m.id);
    assert(m.kind === "event" || m.kind === "answer_bucket", `stats.json: agentIndex metric "${m.id}" has unknown kind "${m.kind}"`);
    if (m.kind === "answer_bucket") {
      assert(Number.isInteger(m.minSeconds) && m.minSeconds >= 0, `stats.json: agentIndex bucket "${m.id}" needs non-negative integer minSeconds`);
      assert(m.maxSeconds === null || (Number.isInteger(m.maxSeconds) && m.maxSeconds > m.minSeconds), `stats.json: agentIndex bucket "${m.id}" maxSeconds must be null or integer > minSeconds`);
      buckets.push(m);
    } else {
      assert(m.minSeconds === undefined && m.maxSeconds === undefined, `stats.json: agentIndex event metric "${m.id}" must not define bucket bounds`);
    }
  }
  const requiredAgentMetrics = [
    "agent_assigned",
    "agent_claimed",
    "agent_handed_off",
    "agent_accepted",
    "agent_sent_back",
    "agent_answer_under_5m",
    "agent_answer_5m_to_1h",
    "agent_answer_1h_to_24h",
    "agent_answer_1d_to_7d",
    "agent_answer_over_7d",
  ];
  for (const id of requiredAgentMetrics) {
    assert(aiIds.has(id), `stats.json: agentIndex requires metric "${id}"`);
  }
  assert(buckets.length > 0 && buckets[0].minSeconds === 0, "stats.json: agentIndex answer buckets must start at 0");
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    if (i < buckets.length - 1) {
      assert(b.maxSeconds !== null && b.maxSeconds === buckets[i + 1].minSeconds, `stats.json: agentIndex answer buckets must be contiguous at "${b.id}"`);
    } else {
      assert(b.maxSeconds === null, `stats.json: last agentIndex answer bucket "${b.id}" must have maxSeconds: null`);
    }
  }
  assert(ai.rules && typeof ai.rules === "object", "stats.json: agentIndex.rules missing");
  for (const k of ["minClientCount", "maxClientSlugLength"]) {
    assert(Number.isInteger(ai.rules[k]) && ai.rules[k] > 0, `stats.json: agentIndex.rules.${k} must be a positive integer`);
  }
  for (const k of ["anyClient", "apiKeyFallbackClient", "unknownClient", "otherClient"]) {
    assert(typeof ai.rules[k] === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(ai.rules[k]), `stats.json: agentIndex.rules.${k} must be lowercase kebab-case`);
  }
}


export function validateWeeklyReflection(surfaces, stats, caps) {
  const wr = surfaces.weeklyReflection;
  assert(wr && wr.featureId in caps.capabilities, "surfaces.json: weeklyReflection missing or unknown featureId");
  for (const f of ["doneLabel", "letGoLabel", "clearTitle", "clearFailed"]) {
    assert(typeof wr[f] === "string" && wr[f].length > 0, `surfaces.json: weeklyReflection.${f} missing`);
  }
  const noteIds = stats.notes.map((n) => n.id);
  assert(Array.isArray(wr.notes) && wr.notes.map((n) => n.id).join() === noteIds.join(),
    `surfaces.json: weeklyReflection.notes must list the stats.json notes in order (${noteIds.join(", ")})`);
  for (const n of wr.notes) {
    const want = stats.notes.find((x) => x.id === n.id).params;
    const got = [...n.text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    assert(got.length === want.length && want.every((p) => got.includes(p)),
      `surfaces.json: weeklyReflection note ${n.id} must use exactly {${want.join("}, {")}}`);
  }
  assert(surfaces.prompts.items.some((p) => p.id === "clearReflectionStats"), "surfaces.json: prompt clearReflectionStats missing");
}

// Logbook Rhythm (surfaces.json `logbookRhythm`, ST3 #818): copy for the
// expanded Logbook card, and the fruit accent of each Recent weeks series.
export function validateLogbookRhythm(surfaces, stats, caps, tokens) {
  const lr = surfaces.logbookRhythm;
  assert(lr && lr.featureId in caps.capabilities, "surfaces.json: logbookRhythm missing or unknown featureId");
  const need = {
    "": ["expandTitle", "collapseTitle"],
    foundations: ["title", "footer", "sweepsLabel", "wrapUpsLabel", "recentSweeps"],
    recentWeeks: ["title", "chartLabel", "weekLabel", "thisWeek"],
    details: ["title", "thisWeek", "thisMonth", "capturedByYou", "capturedByAgents", "moved"],
  };
  for (const [group, fields] of Object.entries(need)) {
    const obj = group ? lr[group] : lr;
    for (const f of fields) {
      assert(typeof obj?.[f] === "string" && obj[f].length > 0, `surfaces.json: logbookRhythm.${group ? group + "." : ""}${f} missing`);
      assert(!obj[f].includes("\u2014"), `surfaces.json: logbookRhythm.${group ? group + "." : ""}${f} has an em dash`);
    }
  }
  const fruits = new Set(tokens.fruitAccents.map((f) => f.id));
  const metrics = new Set(stats.metrics.filter((m) => m.period).map((m) => m.id));
  assert(Array.isArray(lr.marks) && lr.marks.map((m) => m.metric).join() === "done,let_go",
    "surfaces.json: logbookRhythm.marks must list done then let_go");
  for (const m of lr.marks) {
    assert(metrics.has(m.metric), `surfaces.json: logbookRhythm mark ${m.metric} is not a period metric`);
    assert(fruits.has(m.fruit) && m.fruit !== "colorful", `surfaces.json: logbookRhythm mark ${m.metric} needs a fruit accent`);
    for (const v of [m.lightVariant, m.darkVariant]) assert(v === "light" || v === "dark", `surfaces.json: logbookRhythm mark ${m.metric} variant must be light or dark`);
  }
  assert(new Set(lr.marks.map((m) => m.fruit)).size === lr.marks.length, "surfaces.json: logbookRhythm marks need distinct fruits");
}


export function swiftStats(lines, bundle, ctx) {
  lines.push("/// User stats metric IDs and their surface roles (`registry/stats.json`). The core counts; shells show.");
  lines.push("enum RegistryStats {");
  lines.push(`  static let metricIDs: [String] = [${bundle.stats.metrics.map((m) => swiftStr(m.id)).join(", ")}]`);
  lines.push(`  static let metricRoles: [String: String] = [${bundle.stats.metrics.map((m) => `${swiftStr(m.id)}: ${swiftStr(m.role)}`).join(", ")}]`);
  lines.push(`  static let noteIDs: [String] = [${bundle.stats.notes.map((n) => swiftStr(n.id)).join(", ")}]`);
  lines.push("}");
  lines.push("");
}
