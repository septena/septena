import Foundation
import Testing

/// Executes the import engine golden fixtures under `registry/conformance/`:
/// - `import-bundle.schema.json`
/// - `import-planner.json`
/// - `import-todoist.json`
/// against the Apple reference implementation (`ImportBundle`, `ImportPlanner`,
/// `ImportFill`, `TodoistImportSource`, `TodoistRepeatParser`).
@Suite struct ImportConformanceTests {
  private static var conformanceDir: URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent() // SeptenaCoreTests
      .deletingLastPathComponent() // repo root
      .appendingPathComponent("registry/conformance")
  }

  private static func loadData(_ filename: String) throws -> Data {
    try Data(contentsOf: conformanceDir.appendingPathComponent(filename))
  }

  private static func load<T: Decodable>(_ filename: String, as type: T.Type) throws -> T {
    try ImportBundle.decoder.decode(T.self, from: loadData(filename))
  }

  // MARK: - Bundle JSON Schema (`import-bundle.schema.json`)

  @Test func bundleSchemaCoversWireShapeAndValidatesFixtureBundles() throws {
    let schemaData = try Self.loadData("import-bundle.schema.json")
    let schema = try #require(try JSONSerialization.jsonObject(with: schemaData) as? [String: Any])
    #expect(schema["$schema"] as? String == "https://json-schema.org/draft/2020-12/schema")
    #expect(schema["type"] as? String == "object")
    let required = Set(schema["required"] as? [String] ?? [])
    #expect(required == ["format", "version", "source", "areas", "projects", "headings", "tasks", "unsupported"])

    let defs = try #require(schema["$defs"] as? [String: Any])
    for expectedDef in [
      "ImportBundleSource", "ImportArea", "ImportProject", "ImportHeading",
      "ImportTask", "ImportChecklistItem", "ImportTaskRef", "TaskRefSnapshot",
      "ImportReminder", "ImportRecurrence", "RecurrenceOrdinalWeekday",
      "ImportUnsupported", "ImportOriginal",
    ] {
      #expect(defs[expectedDef] != nil, "missing $defs.\(expectedDef)")
    }

    // Validate every valid bundle in import-planner.json and every expected bundle in import-todoist.json.
    let plannerJSON = try #require(try JSONSerialization.jsonObject(with: Self.loadData("import-planner.json")) as? [String: Any])
    let plannerCases = try #require(plannerJSON["cases"] as? [[String: Any]])
    for c in plannerCases {
      let name = c["name"] as? String ?? "<unnamed>"
      let bundle = try #require(c["bundle"], "missing bundle in \(name)")
      try validateJSON(bundle, against: schema, rootDefs: defs, path: "planner[\(name)].bundle")
    }

    let todoistJSON = try #require(try JSONSerialization.jsonObject(with: Self.loadData("import-todoist.json")) as? [String: Any])
    let todoistCases = try #require(todoistJSON["bundles"] as? [[String: Any]])
    for c in todoistCases {
      let name = c["name"] as? String ?? "<unnamed>"
      let expected = try #require(c["expected"], "missing expected bundle in \(name)")
      try validateJSON(expected, against: schema, rootDefs: defs, path: "todoist[\(name)].expected")
    }
  }

  /// Minimal Draft 2020-12 validator covering the subset used by `import-bundle.schema.json`.
  private func validateJSON(
    _ value: Any,
    against schema: [String: Any],
    rootDefs: [String: Any],
    path: String
  ) throws {
    if let ref = schema["$ref"] as? String, ref.hasPrefix("#/$defs/") {
      let name = String(ref.dropFirst("#/$defs/".count))
      let target = try #require(rootDefs[name] as? [String: Any], "\(path): unresolved $ref \(ref)")
      try validateJSON(value, against: target, rootDefs: rootDefs, path: path)
      return
    }
    if let oneOf = schema["oneOf"] as? [[String: Any]] {
      let matches = oneOf.filter { sub in
        (try? validateJSON(value, against: sub, rootDefs: rootDefs, path: path)) != nil
      }
      if matches.count != 1 {
        throw SchemaValidationError("\(path): expected exactly 1 oneOf match, got \(matches.count)")
      }
      return
    }

    let isNull = value is NSNull
    if let typeSpec = schema["type"] {
      let allowed: [String]
      if let s = typeSpec as? String { allowed = [s] }
      else if let arr = typeSpec as? [String] { allowed = arr }
      else { allowed = [] }
      if !allowed.contains(where: { matchesType(value, $0) }) {
        throw SchemaValidationError("\(path): value \(value) does not match type \(allowed)")
      }
    }
    if isNull { return }

    if let constant = schema["const"] {
      if !jsonEqual(value, constant) {
        throw SchemaValidationError("\(path): expected const \(constant), got \(value)")
      }
    }
    if let allowed = schema["enum"] as? [Any] {
      if !allowed.contains(where: { jsonEqual(value, $0) }) {
        throw SchemaValidationError("\(path): value \(value) not in enum \(allowed)")
      }
    }
    if let s = value as? String {
      if let minLength = schema["minLength"] as? Int, s.count < minLength {
        throw SchemaValidationError("\(path): string shorter than \(minLength)")
      }
      if let pattern = schema["pattern"] as? String {
        let regex = try NSRegularExpression(pattern: pattern)
        let range = NSRange(s.startIndex..., in: s)
        if regex.firstMatch(in: s, range: range) == nil {
          throw SchemaValidationError("\(path): '\(s)' does not match pattern \(pattern)")
        }
      }
    }
    if let num = value as? NSNumber, !isBool(num) {
      if let min = schema["minimum"] as? Double, num.doubleValue < min {
        throw SchemaValidationError("\(path): \(num) < minimum \(min)")
      }
      if let max = schema["maximum"] as? Double, num.doubleValue > max {
        throw SchemaValidationError("\(path): \(num) > maximum \(max)")
      }
    }
    if let arr = value as? [Any], let itemSchema = schema["items"] as? [String: Any] {
      for (i, item) in arr.enumerated() {
        try validateJSON(item, against: itemSchema, rootDefs: rootDefs, path: "\(path)[\(i)]")
      }
    }
    if let obj = value as? [String: Any] {
      if let req = schema["required"] as? [String] {
        for key in req where obj[key] == nil {
          throw SchemaValidationError("\(path): missing required property '\(key)'")
        }
      }
      let props = schema["properties"] as? [String: Any] ?? [:]
      let allowExtra = (schema["additionalProperties"] as? Bool) ?? true
      for (k, v) in obj {
        if let propSchema = props[k] as? [String: Any] {
          try validateJSON(v, against: propSchema, rootDefs: rootDefs, path: "\(path).\(k)")
        } else if !allowExtra {
          throw SchemaValidationError("\(path): unexpected property '\(k)'")
        }
      }
    }
  }

  private struct SchemaValidationError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
  }

  private func isBool(_ num: NSNumber) -> Bool {
    CFGetTypeID(num) == CFBooleanGetTypeID()
  }

  private func matchesType(_ value: Any, _ type: String) -> Bool {
    switch type {
    case "null": return value is NSNull
    case "string": return value is String
    case "boolean": return (value as? NSNumber).map(isBool) ?? false
    case "integer":
      guard let n = value as? NSNumber, !isBool(n) else { return false }
      return n.doubleValue.rounded() == n.doubleValue
    case "number":
      guard let n = value as? NSNumber, !isBool(n) else { return false }
      return true
    case "array": return value is [Any]
    case "object": return value is [String: Any]
    default: return false
    }
  }

  private func jsonEqual(_ a: Any, _ b: Any) -> Bool {
    if let sa = a as? String, let sb = b as? String { return sa == sb }
    if let na = a as? NSNumber, let nb = b as? NSNumber {
      return isBool(na) == isBool(nb) && na.doubleValue == nb.doubleValue
    }
    return false
  }

  // MARK: - Planner (`import-planner.json`)

  private struct PlannerFixture: Decodable {
    struct Existing: Decodable {
      struct Area: Decodable { let id: String; let title: String }
      struct Project: Decodable { let id: String; let title: String; let area: String? }
      struct LineageEntry: Decodable {
        let app: String
        let account: String?
        let entity: ImportEntity
        let sourceId: String
        let septenaID: String
      }
      let areas: [Area]
      let projects: [Project]
      let liveTaskIDs: [String]
      let liveAreaIDs: [String]
      let liveProjectIDs: [String]
      let lineage: [LineageEntry]

      var importExisting: ImportExisting {
        var map: [ImportLineageKey: String] = [:]
        for entry in lineage {
          map[ImportLineageKey(app: entry.app, account: entry.account, entity: entry.entity, sourceId: entry.sourceId)] = entry.septenaID
        }
        return ImportExisting(
          areas: areas.map { ($0.id, $0.title) },
          projects: projects.map { ($0.id, $0.title, $0.area) },
          liveTaskIDs: Set(liveTaskIDs),
          liveAreaIDs: Set(liveAreaIDs),
          liveProjectIDs: Set(liveProjectIDs),
          lineage: map)
      }
    }

    struct ExpectedArea: Decodable, Equatable {
      let sourceId: String
      let title: String
      let notes: String?
      let emoji: String?
      let septenaID: String
      let action: ImportItemAction
    }

    struct ExpectedProject: Decodable, Equatable {
      let sourceId: String
      let title: String
      let notes: String?
      let status: ImportProjectStatus
      let areaSeptenaID: String?
      let septenaID: String
      let action: ImportItemAction
    }

    struct ExpectedHeading: Decodable, Equatable {
      let sourceId: String
      let title: String
      let projectSeptenaID: String
      let position: Double
    }

    struct ExpectedTask: Decodable, Equatable {
      let sourceId: String
      let title: String
      let notes: String?
      let areaSeptenaID: String?
      let projectSeptenaID: String?
      let headingSourceId: String?
      let existingHeadingID: String?
      let status: ImportTaskStatus
      let trashed: Bool
      let today: Bool
      let scheduled: String?
      let deadline: String?
      let position: Double
      let reminder: ImportReminder?
      let recurrence: ImportRecurrence?
      let refs: [ImportTaskRef]
      let checklist: [ImportChecklistItem]
      let tags: [String]
      let starred: Bool
    }

    struct ExpectedPlan: Decodable, Equatable {
      let areas: [ExpectedArea]
      let projects: [ExpectedProject]
      let headings: [ExpectedHeading]
      let tasks: [ExpectedTask]
      let report: ImportReport
    }

    struct PlanCase: Decodable {
      let name: String
      let bundle: ImportBundle
      let existing: Existing
      let options: ImportOptions
      let expected: ExpectedPlan
    }

    struct ErrorCase: Decodable {
      struct ExpectedError: Decodable {
        let error: String
        let entity: String?
        let version: Int?
      }
      let name: String
      let bundle: ImportBundle
      let expected: ExpectedError
    }

    struct FillCase: Decodable {
      struct Input: Decodable {
        struct Source: Decodable { let checklistCount: Int; let tagCount: Int; let starred: Bool }
        struct Current: Decodable { let hasChecklist: Bool; let hasTags: Bool; let starred: Bool }
        let source: Source
        let current: Current?
        let alreadyWritten: [String]
      }
      struct Expected: Decodable, Equatable {
        let checklist: Bool
        let tags: Bool
        let star: Bool
      }
      let name: String
      let input: Input
      let expected: Expected
    }

    let idPrefix: String
    let cases: [PlanCase]
    let errors: [ErrorCase]
    let fill: [FillCase]
  }

  @Test func plannerConformance() throws {
    let fixture = try Self.load("import-planner.json", as: PlannerFixture.self)
    #expect(!fixture.cases.isEmpty)

    for c in fixture.cases {
      var seq = 0
      let plan = try ImportPlanner.plan(
        bundle: c.bundle,
        existing: c.existing.importExisting,
        options: c.options,
        batchID: "test-batch",
        idGenerator: {
          seq += 1
          return "\(fixture.idPrefix)\(seq)"
        }
      )

      let actualAreas = plan.areas.map {
        PlannerFixture.ExpectedArea(
          sourceId: $0.sourceId, title: $0.title, notes: $0.notes,
          emoji: $0.emoji, septenaID: $0.septenaID, action: $0.action)
      }
      let actualProjects = plan.projects.map {
        PlannerFixture.ExpectedProject(
          sourceId: $0.sourceId, title: $0.title, notes: $0.notes, status: $0.status,
          areaSeptenaID: $0.areaSeptenaID, septenaID: $0.septenaID, action: $0.action)
      }
      let actualHeadings = plan.headings.map {
        PlannerFixture.ExpectedHeading(
          sourceId: $0.sourceId, title: $0.title,
          projectSeptenaID: $0.projectSeptenaID, position: $0.position)
      }
      let actualTasks = plan.tasks.map {
        PlannerFixture.ExpectedTask(
          sourceId: $0.sourceId,
          title: $0.title,
          notes: $0.notes,
          areaSeptenaID: $0.areaSeptenaID,
          projectSeptenaID: $0.projectSeptenaID,
          headingSourceId: $0.headingSourceId,
          existingHeadingID: $0.existingHeadingID,
          status: $0.status,
          trashed: $0.trashed,
          today: $0.today,
          scheduled: $0.scheduled.map(ImportPlanner.dayString),
          deadline: $0.deadline.map(ImportPlanner.dayString),
          position: $0.position,
          reminder: $0.reminder,
          recurrence: $0.recurrence,
          refs: $0.refs,
          checklist: $0.checklist,
          tags: $0.tags,
          starred: $0.starred)
      }

      #expect(actualAreas == c.expected.areas, "areas mismatch in: \(c.name)")
      #expect(actualProjects == c.expected.projects, "projects mismatch in: \(c.name)")
      #expect(actualHeadings == c.expected.headings, "headings mismatch in: \(c.name)")
      #expect(actualTasks == c.expected.tasks, "tasks mismatch in: \(c.name)")
      #expect(plan.report == c.expected.report, "report mismatch in: \(c.name)")
    }
  }

  @Test func plannerErrorConformance() throws {
    let fixture = try Self.load("import-planner.json", as: PlannerFixture.self)
    #expect(!fixture.errors.isEmpty)

    for c in fixture.errors {
      let expectedError: ImportError
      switch c.expected.error {
      case "notABundle": expectedError = .notABundle
      case "unknownVersion": expectedError = .unknownVersion(try #require(c.expected.version))
      case "duplicateSourceIDs": expectedError = .duplicateSourceIDs(entity: try #require(c.expected.entity))
      case "emptySource": expectedError = .emptySource
      default:
        Issue.record("Unknown expected error '\(c.expected.error)' in \(c.name)")
        continue
      }

      #expect(throws: expectedError, "expected \(expectedError) in: \(c.name)") {
        _ = try ImportPlanner.plan(bundle: c.bundle, existing: ImportExisting(), options: ImportOptions())
      }
    }
  }

  @Test func fillConformance() throws {
    let fixture = try Self.load("import-planner.json", as: PlannerFixture.self)
    #expect(!fixture.fill.isEmpty)

    for c in fixture.fill {
      let actual = ImportFill.decide(
        source: ImportFill.Source(
          checklistCount: c.input.source.checklistCount,
          tagCount: c.input.source.tagCount,
          starred: c.input.source.starred),
        current: c.input.current.map {
          ImportFill.Current(hasChecklist: $0.hasChecklist, hasTags: $0.hasTags, starred: $0.starred)
        },
        alreadyWritten: Set(c.input.alreadyWritten))
      let expected = ImportFill.Decision(
        checklist: c.expected.checklist, tags: c.expected.tags, star: c.expected.star)
      #expect(actual == expected, "fill mismatch in: \(c.name)")
    }
  }

  // MARK: - Todoist adapter (`import-todoist.json`)

  private struct TodoistFixture: Decodable {
    struct RepeatCase: Decodable {
      struct Expected: Decodable {
        let unit: String
        let interval: Int
        let afterCompletion: Bool
        let weekdays: [Int]?
        let monthDay: Int?
        let ordinal: Int?
        let ordinalWeekday: Int?

        var todoistRepeat: TodoistRepeat {
          TodoistRepeat(
            unit: TodoistRepeat.Unit(rawValue: unit)!,
            interval: interval,
            afterCompletion: afterCompletion,
            weekdays: weekdays,
            monthDay: monthDay,
            ordinal: ordinal,
            ordinalWeekday: ordinalWeekday)
        }
      }
      let name: String
      let input: String
      let expected: Expected?
    }

    struct BundleCase: Decodable {
      let name: String
      let now: Date
      let payload: [String: ImportJSON]
      let expected: ImportBundle
    }

    let repeats: [RepeatCase]
    let bundles: [BundleCase]
  }

  @Test func todoistRepeatConformance() throws {
    let fixture = try Self.load("import-todoist.json", as: TodoistFixture.self)
    #expect(!fixture.repeats.isEmpty)

    for c in fixture.repeats {
      let actual = TodoistRepeatParser.parse(c.input)
      #expect(actual == c.expected?.todoistRepeat, "repeat mismatch for '\(c.input)' (\(c.name))")
    }
  }

  @Test func todoistBundleConformance() throws {
    let fixture = try Self.load("import-todoist.json", as: TodoistFixture.self)
    #expect(!fixture.bundles.isEmpty)

    for c in fixture.bundles {
      let actual = TodoistImportSource.bundle(from: c.payload, now: c.now)
      try actual.validate()
      #expect(actual == c.expected, "bundle mismatch in: \(c.name)")

      // Prove wire round-trip stability through ImportBundle.encoder / decoder.
      let encoded = try ImportBundle.encoder.encode(actual)
      let decoded = try ImportBundle.decoder.decode(ImportBundle.self, from: encoded)
      #expect(decoded == c.expected, "round-trip mismatch in: \(c.name)")
    }
  }
}
