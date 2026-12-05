import { assert } from "./lib/common.mjs";

// registry/interop.json: the open task model (ADR 0081, #1343). Every
// Septena column it names must exist in entities.json, so the mapping cannot
// drift from the store.
export function validateInterop(interop, entities) {
  assert(interop.version === 1, "interop.json: version must be 1");
  const stds = Object.keys(interop.standards ?? {});
  for (const k of ["jscalendar", "vtodo", "caldav", "todotxt"]) assert(stds.includes(k), `interop.json: missing standard ${k}`);
  const ruleIds = new Set();
  for (const r of interop.rules) {
    assert(/^[a-z][a-z-]*$/.test(r.id) && !ruleIds.has(r.id), `interop.json: bad or duplicate rule id "${r.id}"`);
    ruleIds.add(r.id);
    assert(typeof r.text === "string" && r.text.length > 0 && !/[–—]/.test(r.text), `interop.json: rule ${r.id} needs text with no em or en dash`);
  }
  const ids = new Set();
  for (const f of interop.fields) {
    assert(/^[a-z][a-z-]*$/.test(f.id) && !ids.has(f.id), `interop.json: bad or duplicate field id "${f.id}"`);
    ids.add(f.id);
    assert(typeof f.label === "string" && f.label.length > 0 && !/[–—]/.test(f.label + (f.note ?? "")), `interop.json: ${f.id} needs a label with no em or en dash`);
    assert(Array.isArray(f.septena) && f.septena.length > 0, `interop.json: ${f.id} names no Septena column`);
    for (const ref of f.septena) {
      const [entity, column] = ref.includes(".") ? ref.split(".") : ["task", ref];
      assert(entities.entities[entity]?.columns?.[column] || column === "id", `interop.json: ${f.id} names unknown column ${entity}.${column}`);
    }
    for (const k of ["jscalendar", "vtodo", "todotxt"]) assert(f[k] === null || typeof f[k] === "string", `interop.json: ${f.id}.${k} must be a string or null`);
    if (f.jscalendar === null || f.vtodo === null) assert(/^[a-z][a-z-]*$/.test(f.extension ?? ""), `interop.json: ${f.id} has no home in a standard and needs an extension name`);
  }
}
