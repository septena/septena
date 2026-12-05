import { assert } from "./lib/common.mjs";

export function validateImportSources(file, caps) {
  assert(file.version === 1, "import-sources.json: version must be 1");
  const ids = new Set();
  for (const s of file.sources) {
    assert(/^[a-z][a-z-]*$/.test(s.id) && !ids.has(s.id), `import-sources.json: bad or duplicate id "${s.id}"`);
    ids.add(s.id);
    assert(typeof s.name === "string" && s.name.length > 0, `import-sources.json: ${s.id} needs a name`);
    assert(file.statuses.includes(s.status), `import-sources.json: ${s.id} unknown status "${s.status}"`);
    assert(file.inputs.includes(s.input), `import-sources.json: ${s.id} unknown input "${s.input}"`);
    assert(Number.isInteger(s.issue) && s.issue > 0, `import-sources.json: ${s.id} needs an issue`);
    assert(!/[–—]/.test(s.detail ?? ""), `import-sources.json: ${s.id} detail contains an em or en dash`);
    // "ships" here and in the capability ledger must be the same claim.
    if (s.status === "ships") {
      const cap = caps.capabilities[s.featureId];
      assert(cap && caps.platforms.some((p) => cap[p] === "ships"), `import-sources.json: ${s.id} ships, but capability "${s.featureId}" ships on no platform`);
      assert(s.detail, `import-sources.json: ${s.id} ships and needs a detail`);
    } else {
      assert(!s.featureId || !caps.platforms.some((p) => caps.capabilities[s.featureId]?.[p] === "ships"), `import-sources.json: ${s.id} is ${s.status}, but its capability ships`);
    }
  }
  const listed = new Set(file.sources.map((s) => s.featureId).filter(Boolean));
  for (const id of Object.keys(caps.capabilities)) assert(!id.startsWith("import.") || listed.has(id), `import-sources.json: capability "${id}" has no source`);
}
