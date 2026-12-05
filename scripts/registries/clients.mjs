import { assert } from "./lib/common.mjs";

export function validateClients(file, caps, icons) {
  assert(file.version === 1, "clients.json: version must be 1");
  const ids = new Set();
  for (const c of file.clients) {
    assert(/^[a-z]+(-[a-z]+)*$/.test(c.id) && !ids.has(c.id), `clients.json: bad or duplicate client "${c.id}"`);
    ids.add(c.id);
    assert(file.statuses.includes(c.status), `clients.json: ${c.id} unknown status "${c.status}"`);
    for (const f of ["name", "detail", "action"]) assert(typeof c[f] === "string" && c[f].length > 0 && !/[–—]/.test(c[f]), `clients.json: ${c.id} needs a ${f} with no em or en dash`);
    assert(/^(lucide:[a-z0-9-]+|agentLogo:[a-z0-9-]+|image:\/[\w./-]+)$/.test(c.mark), `clients.json: ${c.id} mark must be lucide:, agentLogo: or image:`);
    if (c.mark.startsWith("agentLogo:")) {
      const id = c.mark.slice("agentLogo:".length);
      assert(icons.agentLogos.logos.some((l) => l.id === id), `clients.json: ${c.id} names unknown agent logo "${id}"`);
    }
    if (c.featureId !== undefined) {
      const cap = caps.capabilities[c.featureId];
      assert(cap, `clients.json: ${c.id} names unknown capability "${c.featureId}"`);
      if (c.status === "ships") assert(caps.platforms.some((p) => cap[p] === "ships"), `clients.json: ${c.id} ships, but capability "${c.featureId}" ships on no platform`);
    }
    if (c.status === "ships") assert(typeof c.href === "string" && c.href.startsWith("/"), `clients.json: ${c.id} ships and needs an href on the site`);
    else assert(Number.isInteger(c.issue) && c.issue > 0, `clients.json: ${c.id} is ${c.status} and needs an issue`);
    assert(c.command === undefined || (typeof c.command === "string" && c.command.length > 0), `clients.json: ${c.id} command must be a string`);
  }
}
