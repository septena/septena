/**
 * features.json: the capability ledger in the house feature-map format (the
 * factory standard standards/feature-map.md). Generated from
 * `registry/capabilities.json`, the one source. The vendored tool
 * `vendor/factory/features.mjs --write` renders FEATURES.md from it.
 */

const STATUS = { ships: "ships", partial: "partial", planned: "planned", not_applicable: "no" };

/** `widgets.quickAdd` becomes `widgets-quick-add`: the standard wants lower case kebab ids. */
export function featureId(id) {
  return id.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/\./g, "-");
}

export function generateFeaturesJson({ caps }) {
  const surfaces = caps.platforms.map((p) => {
    const s = caps.surfaces[p];
    return { id: s.id, name: s.name, job: s.job, paths: s.paths };
  });
  const features = Object.entries(caps.capabilities).map(([id, c]) => {
    const f = { id: featureId(id), name: c.title, area: caps.areas[id.split(".")[0]] };
    if (c.owner) f.owner = c.owner;
    f.surfaces = Object.fromEntries(caps.platforms.map((p) => [caps.surfaces[p].id, STATUS[c[p]]]));
    if (c.notes) f.notes = c.notes;
    if (c.refs?.length) f.refs = c.refs;
    return f;
  });
  return `${JSON.stringify({ surfaces, features }, null, 2)}\n`;
}

export function validateFeaturesSource(caps, assert) {
  const ids = new Set();
  for (const p of caps.platforms) {
    const s = caps.surfaces?.[p];
    assert(s && s.id && s.name && s.job, `capabilities.json: surfaces.${p} needs id, name and job`);
    assert(!s.paths || (Array.isArray(s.paths) && s.paths.length > 0), `capabilities.json: surfaces.${p}.paths is a non-empty list of globs`);
  }
  for (const [id, c] of Object.entries(caps.capabilities)) {
    const fid = featureId(id);
    assert(!ids.has(fid), `capabilities.json: ${id} makes the feature id "${fid}" twice`);
    ids.add(fid);
    assert(caps.areas?.[id.split(".")[0]], `capabilities.json: ${id} has no area; add "${id.split(".")[0]}" to "areas"`);
    for (const r of c.refs ?? []) assert(/^[a-z0-9-]+#\d+$/.test(r), `capabilities.json: ${id}.refs has "${r}"; use repo#12`);
    const gap = caps.platforms.filter((p) => c[p] === "partial" || c[p] === "planned");
    assert(!gap.length || c.refs?.length, `capabilities.json: ${id} is partial or planned on ${gap.join(", ")} and has no "refs" (an open issue)`);
  }
}
