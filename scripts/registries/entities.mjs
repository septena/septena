import { assert } from "./lib/common.mjs";
import { SERVER_ONLY, swiftStr } from "./lib/swift.mjs";

export function validateEntities(entities) {
  assert(entities.version === 1, "entities.json: version must be 1");
  assert(entities.patterns && typeof entities.patterns === "object", "entities.json: missing patterns");
  for (const [k, pattern] of Object.entries(entities.patterns)) {
    assert(typeof pattern === "string" && pattern.length > 0, `entities.json: pattern ${k} must be non-empty string`);
    new RegExp(pattern);
  }
  assert(entities.limits && typeof entities.limits === "object", "entities.json: missing limits");
  for (const [k, v] of Object.entries(entities.limits)) {
    assert(typeof v === "number" && Number.isInteger(v) && v > 0, `entities.json: limit ${k} must be positive int`);
  }
  assert(entities.enums && typeof entities.enums === "object", "entities.json: missing enums");
  for (const [k, vals] of Object.entries(entities.enums)) {
    assert(Array.isArray(vals) && vals.length > 0, `entities.json: enum ${k} must be non-empty array`);
    const seen = new Set();
    for (const v of vals) {
      assert(typeof v === "string" && v.length > 0, `entities.json: enum ${k} contains invalid item`);
      assert(!seen.has(v), `entities.json: enum ${k} contains duplicate "${v}"`);
      seen.add(v);
    }
  }
  assert(Array.isArray(entities.turnFields) && entities.turnFields.length > 0, "entities.json: missing turnFields");
  assert(entities.turnFields.every((field) => typeof field === "string" && field.length > 0), "entities.json: turnFields must contain non-empty strings");
  assert(new Set(entities.turnFields).size === entities.turnFields.length, "entities.json: turnFields contains duplicates");
  const validKinds = new Set(["text", "int", "real", "bool", "json"]);
  assert(entities.calendarEvent && typeof entities.calendarEvent === "object", "entities.json: missing calendarEvent");
  assert(entities.calendarEvent.fields && typeof entities.calendarEvent.fields === "object", "entities.json: missing calendarEvent.fields");
  for (const reqField of ["id", "title", "start", "end", "allDay", "calendarTitle", "color"]) {
    assert(reqField in entities.calendarEvent.fields, `entities.json: calendarEvent.fields missing "${reqField}"`);
  }
  for (const [fieldName, spec] of Object.entries(entities.calendarEvent.fields)) {
    assert(validKinds.has(spec.kind), `entities.json: calendarEvent.fields.${fieldName}: invalid kind "${spec.kind}"`);
    assert(typeof spec.nullable === "boolean", `entities.json: calendarEvent.fields.${fieldName}: nullable must be boolean`);
  }
  assert(entities.entities && typeof entities.entities === "object", "entities.json: missing entities");
  for (const [name, spec] of Object.entries(entities.entities)) {
    assert(typeof spec.table === "string" && spec.table.length > 0, `entity ${name}: missing table`);
    assert(typeof spec.deletable === "boolean", `entity ${name}: deletable must be boolean`);
    assert(Array.isArray(spec.requiredOnInsert), `entity ${name}: requiredOnInsert must be array`);
    assert(spec.columns && typeof spec.columns === "object", `entity ${name}: missing columns`);
    for (const req of spec.requiredOnInsert) {
      assert(req in spec.columns, `entity ${name}: requiredOnInsert "${req}" not in columns`);
    }
    if (spec.updatable !== undefined) {
      assert(Array.isArray(spec.updatable), `entity ${name}: updatable must be array`);
      for (const up of spec.updatable) {
        assert(up in spec.columns, `entity ${name}: updatable "${up}" not in columns`);
      }
    }
    for (const [colName, col] of Object.entries(spec.columns)) {
      assert(validKinds.has(col.kind), `entity ${name}.${colName}: invalid kind "${col.kind}"`);
      if (col.format !== undefined) {
        assert(col.format in entities.patterns, `entity ${name}.${colName}: unknown format "${col.format}"`);
      }
      if (col.enum !== undefined) {
        assert(col.enum in entities.enums, `entity ${name}.${colName}: unknown enum "${col.enum}"`);
      }
    }
  }
}


export function swiftEntities(lines, bundle, ctx) {
  const { entities } = bundle;
  // 1. Entities & Limits
  lines.push("/// Wire schema size and count limits shared with the backend (`registry/entities.json`).");
  lines.push("enum RegistryEntityLimits {");
  for (const [k, v] of Object.entries(entities.limits)) {
    if (SERVER_ONLY.has(k)) continue;
    const type = v > 2_000_000_000 || k.endsWith("Bytes") ? "Int64" : "Int";
    lines.push(`  static let ${k}: ${type} = ${v}`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/// Wire schema regex strings shared with the backend (`registry/entities.json`).");
  lines.push("enum RegistryEntityPatterns {");
  for (const [k, v] of Object.entries(entities.patterns)) {
    if (SERVER_ONLY.has(k)) continue;
    lines.push(`  static let ${k} = ${swiftStr(v)}`);
  }
  lines.push("}");
  lines.push("");
  lines.push("/// Canonical enum wire strings shared with the backend (`registry/entities.json`).");
  lines.push("enum RegistryEntityEnums {");
  for (const [k, vals] of Object.entries(entities.enums)) {
    lines.push(`  static let ${k}: [String] = [${vals.map(swiftStr).join(", ")}]`);
  }
  const entityNames = Object.keys(entities.entities);
  const deletable = entityNames.filter((n) => entities.entities[n].deletable);
  lines.push(`  static let entityNames: [String] = [${entityNames.map(swiftStr).join(", ")}]`);
  lines.push(`  static let deletableEntities: [String] = [${deletable.map(swiftStr).join(", ")}]`);
  lines.push("}");
  lines.push("");
  lines.push("/// Canonical conversation turn fields shared with the backend (`registry/entities.json`).");
  lines.push("enum RegistryTurnFields {");
  lines.push(`  static let all: Set<String> = [${entities.turnFields.map(swiftStr).join(", ")}]`);
  lines.push("}");
  lines.push("");
  const swiftWireType = (spec) => {
    const base = spec.kind === "bool" ? "Bool" : spec.kind === "int" ? "Int" : spec.kind === "real" ? "Double" : "String";
    return spec.nullable ? `${base}?` : base;
  };
  const calFields = Object.entries(entities.calendarEvent.fields);
  lines.push("/// Calendar event wire shape shared across clients (`registry/entities.json`, `GET /v1/calendar/events`).");
  lines.push("/// Timed events carry UTC ISO-8601 instants (`YYYY-MM-DDTHH:mm:ssZ`); all-day events carry local calendar dates (`YYYY-MM-DD`, exclusive `end`).");
  lines.push("struct RegistryCalendarEvent: Codable, Hashable, Identifiable, Sendable {");
  for (const [fieldName, spec] of calFields) {
    lines.push(`  let ${fieldName}: ${swiftWireType(spec)}`);
  }
  lines.push("}");
  lines.push("");
  lines.push("enum RegistryCalendarEventFields {");
  lines.push(`  static let all: [String] = [${calFields.map(([f]) => swiftStr(f)).join(", ")}]`);
  lines.push("}");
  lines.push("");
}
