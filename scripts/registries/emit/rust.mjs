import { assert } from "../lib/common.mjs";
import { rustConstName, rustModName, rustStr } from "../lib/rust.mjs";

export function generateRustCore(bundle) {
  const { entities, rules, dests, surfaces } = bundle;
  const lines = [
    "// GENERATED FILE — DO NOT EDIT BY HAND.",
    "// Sources: registry/entities.json, registry/rules.json, registry/destinations.json, registry/surfaces.json, registry/stats.json, registry/interop.json",
    "// Regenerate: node scripts/gen-registries.mjs",
    "#![allow(dead_code)]",
    "",
    "/// Numeric domain constants (`registry/rules.json`).",
    "pub mod rules {",
  ];
  for (const [key, value] of Object.entries(rules)) {
    if (key === "version") continue;
    if (Number.isInteger(value)) lines.push(`    pub const ${rustConstName(key)}: i64 = ${value};`);
    else lines.push(`    pub const ${rustConstName(key)}: f64 = ${Number(value)};`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/// Wire limits (`registry/entities.json` `limits`).");
  lines.push("pub mod limits {");
  for (const [key, value] of Object.entries(entities.limits)) {
    lines.push(`    pub const ${rustConstName(key)}: i64 = ${value};`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/// Canonical enum values (`registry/entities.json` `enums`).");
  lines.push("pub mod enums {");
  for (const [key, values] of Object.entries(entities.enums)) {
    lines.push(`    pub mod ${rustModName(key)} {`);
    const seen = new Set();
    for (const value of values) {
      const name = rustConstName(value);
      assert(!seen.has(name), `Rust: enum ${key} values collide at ${value}`);
      seen.add(name);
      lines.push(`        pub const ${name}: &str = ${rustStr(value)};`);
    }
    // rustfmt style (core/rustfmt.toml, max_width 120): core.yml checks it.
    // rustfmt also breaks an array literal wider than `array_width` (60% of
    // max_width = 72) even when the whole line fits.
    const array = `[${values.map(rustStr).join(", ")}]`;
    const all = `        pub const ALL: &[&str] = &${array};`;
    if (all.length <= 120 && array.length <= 72) lines.push(all);
    else {
      lines.push("        pub const ALL: &[&str] = &[");
      for (const value of values) lines.push(`            ${rustStr(value)},`);
      lines.push("        ];");
    }
    lines.push("    }");
  }
  lines.push("}");
  lines.push("");
  lines.push("/// Synced entity names (`registry/entities.json` `entities`).");
  lines.push("pub mod entity_names {");
  for (const name of Object.keys(entities.entities)) {
    lines.push(`    pub const ${rustConstName(name)}: &str = ${rustStr(name)};`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/// Destination IDs (`registry/destinations.json`).");
  lines.push("pub mod destination_ids {");
  const seen = new Set();
  for (const { id } of dests.destinations) {
    const name = rustConstName(id);
    assert(!seen.has(name), `Rust: destination IDs collide at ${id}`);
    seen.add(name);
    lines.push(`    pub const ${name}: &str = ${rustStr(id)};`);
  }
  lines.push("}");
  lines.push("");
  // The core's grocery vocabulary returns these keys; hosts look up the
  // heading title by key. A core test checks that both lists match.
  const groupKeys = Object.keys(surfaces.checklistProjects.groups);
  const groupArray = `[${groupKeys.map(rustStr).join(", ")}]`;
  const rustList = (indent, name, values) => {
    const array = `[${values.map(rustStr).join(", ")}]`;
    const line = `${indent}pub const ${name}: &[&str] = &${array};`;
    if (line.length <= 120 && array.length <= 72) return [line];
    return [`${indent}pub const ${name}: &[&str] = &[`, ...values.map((v) => `${indent}    ${rustStr(v)},`), `${indent}];`];
  };
  const { stats } = bundle;
  lines.push("/// User stats metrics, notes and summary rules (`registry/stats.json`).");
  lines.push("pub mod stats {");
  lines.push("    pub mod metrics {");
  for (const m of stats.metrics) lines.push(`        pub const ${rustConstName(m.id)}: &str = ${rustStr(m.id)};`);
  lines.push(...rustList("        ", "ALL", stats.metrics.map((m) => m.id)));
  lines.push("        /// Totalled per week and per month.");
  lines.push(...rustList("        ", "PERIOD", stats.metrics.filter((m) => m.period).map((m) => m.id)));
  lines.push("        /// All-time totals that never reset.");
  lines.push(...rustList("        ", "FOUNDATION", stats.metrics.filter((m) => m.foundation).map((m) => m.id)));
  lines.push("        /// The user's own activity, for the return note.");
  lines.push(...rustList("        ", "ACTIVITY", stats.metrics.filter((m) => m.activity).map((m) => m.id)));
  lines.push("        /// At most one per day.");
  lines.push(...rustList("        ", "ONCE_A_DAY", stats.metrics.filter((m) => m.maxPerDay === 1).map((m) => m.id)));
  lines.push("    }");
  lines.push("    /// Quiet note IDs, in priority order.");
  lines.push("    pub mod notes {");
  for (const n of stats.notes) lines.push(`        pub const ${rustConstName(n.id)}: &str = ${rustStr(n.id)};`);
  lines.push("    }");
  for (const [key, value] of Object.entries(stats.rules)) lines.push(`    pub const ${rustConstName(key)}: i64 = ${value};`);
  lines.push("}");
  lines.push("");
  const { interop } = bundle;
  lines.push("/// The open task model (`registry/interop.json`, ADR 0081).");
  lines.push("pub mod interop {");
  lines.push(`    pub const JSCALENDAR_PREFIX: &str = ${rustStr(interop.standards.jscalendar.extensionPrefix)};`);
  lines.push(`    pub const VTODO_PREFIX: &str = ${rustStr(interop.standards.vtodo.extensionPrefix)};`);
  lines.push("");
  lines.push("    /// One concept of a task with its home in each standard.");
  lines.push("    pub struct Field {");
  lines.push("        pub id: &'static str,");
  lines.push("        pub septena: &'static [&'static str],");
  lines.push("        pub jscalendar: Option<&'static str>,");
  lines.push("        pub vtodo: Option<&'static str>,");
  lines.push("        pub todotxt: Option<&'static str>,");
  lines.push("        pub extension: Option<&'static str>,");
  lines.push("    }");
  lines.push("");
  lines.push("    /// The five rules of the mapping, by ID.");
  lines.push("    pub mod rules {");
  for (const r of interop.rules) lines.push(`        pub const ${rustConstName(r.id)}: &str = ${rustStr(r.id)};`);
  lines.push(...rustList("        ", "ALL", interop.rules.map((r) => r.id)));
  lines.push("    }");
  lines.push("");
  const rustOpt = (v) => (v === null || v === undefined ? "None" : `Some(${rustStr(v)})`);
  lines.push("    pub const FIELDS: &[Field] = &[");
  for (const f of interop.fields) {
    lines.push("        Field {");
    lines.push(`            id: ${rustStr(f.id)},`);
    const septena = `[${f.septena.map(rustStr).join(", ")}]`;
    if (septena.length <= 74) lines.push(`            septena: &${septena},`);
    else {
      lines.push("            septena: &[");
      for (const column of f.septena) lines.push(`                ${rustStr(column)},`);
      lines.push("            ],");
    }
    lines.push(`            jscalendar: ${rustOpt(f.jscalendar)},`);
    lines.push(`            vtodo: ${rustOpt(f.vtodo)},`);
    lines.push(`            todotxt: ${rustOpt(f.todotxt)},`);
    lines.push(`            extension: ${rustOpt(f.extension)},`);
    lines.push("        },");
  }
  lines.push("    ];");
  lines.push("}");
  lines.push("");
  lines.push("/// Checklist group keys (`registry/surfaces.json` `checklistProjects.groups`).");
  lines.push("pub mod checklist_groups {");
  if (groupArray.length <= 72) lines.push(`    pub const KEYS: &[&str] = &${groupArray};`);
  else {
    lines.push("    pub const KEYS: &[&str] = &[");
    for (const key of groupKeys) lines.push(`        ${rustStr(key)},`);
    lines.push("    ];");
  }
  lines.push("}");
  lines.push("");
  return lines.join("\n");
}
