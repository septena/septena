import Foundation
import Testing

/// Asserts that every compile-time App Intents metadata literal in
/// `SeptenaAppIntents.swift`, `SeptenaItemIntents.swift`, and
/// `TasksWidgetIntents.swift` stays identical to its registry string and icon
/// (`registry/surfaces.json` `appIntents`, `registry/widgets.json`,
/// `registry/icons.json`; #1607).
///
/// Swift's App Intents compiler requires `static var title`,
/// `IntentDescription`, `@Property(title:)`, `@Parameter(title:requestValueDialog:)`,
/// `TypeDisplayRepresentation`, `DisplayRepresentation`, and `AppShortcut`
/// metadata to be compile-time literals. This test parses those literals
/// straight from the source files so they can never drift from the registry.
@Suite struct AppIntentsCopyParityTests {
  private static var repoRoot: URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent() // SeptenaCoreTests
      .deletingLastPathComponent() // repo root
  }

  private static func readSource(_ relPath: String) throws -> String {
    try String(contentsOf: repoRoot.appendingPathComponent(relPath), encoding: .utf8)
  }

  private static func matches(_ pattern: String, in text: String) throws -> [[String]] {
    let regex = try NSRegularExpression(pattern: pattern, options: [.dotMatchesLineSeparators])
    let ns = text as NSString
    return regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).map { match in
      (1..<match.numberOfRanges).map { idx in
        let r = match.range(at: idx)
        return r.location == NSNotFound ? "" : ns.substring(with: r)
      }
    }
  }

  private static func firstMatch(_ pattern: String, in text: String) throws -> String? {
    try matches(pattern, in: text).first?.first
  }

  /// Extracts the body of a top-level `public struct Name` or `public enum Name`
  /// up to the next top-level `public struct` / `public enum` / `// MARK:` / EOF.
  private static func declarationBlock(named name: String, in source: String) throws -> String {
    let escaped = NSRegularExpression.escapedPattern(for: name)
    let startRegex = try NSRegularExpression(
      pattern: #"(?m)^(?:public )?(?:struct|enum) "# + escaped + #"\b[^\n]*\{"#
    )
    let ns = source as NSString
    guard let start = startRegex.firstMatch(in: source, range: NSRange(location: 0, length: ns.length)) else {
      Issue.record("Declaration `\(name)` not found")
      return ""
    }
    var depth = 0
    var idx = start.range.location
    var started = false
    while idx < ns.length {
      let ch = ns.character(at: idx)
      if ch == UInt16(UnicodeScalar("{").value) {
        depth += 1
        started = true
      } else if ch == UInt16(UnicodeScalar("}").value) {
        depth -= 1
        if started && depth == 0 {
          return ns.substring(with: NSRange(location: start.range.location, length: idx - start.range.location + 1))
        }
      }
      idx += 1
    }
    return ns.substring(from: start.range.location)
  }

  private static func titleLiteral(in block: String) throws -> String? {
    try firstMatch(#"static var title:\s*LocalizedStringResource\s*=\s*"([^"]+)""#, in: block)
  }

  private static func descriptionLiteral(in block: String) throws -> String? {
    try firstMatch(#"IntentDescription\(\s*"([^"]+)""#, in: block)
  }

  private static func typeDisplayName(in block: String) throws -> String? {
    try firstMatch(#"TypeDisplayRepresentation\(\s*name:\s*"([^"]+)""#, in: block)
  }

  private static func propertyTitles(in block: String) throws -> [String] {
    try matches(#"@Property\(\s*title:\s*"([^"]+)""#, in: block).map { $0[0] }
  }

  private static func parameterSpecs(in block: String) throws -> [(title: String, dialog: String?)] {
    try matches(
      #"@Parameter\(\s*title:\s*"([^"]+)"(?:[^)]*requestValueDialog:\s*"([^"]+)")?[^)]*\)"#,
      in: block
    ).map { ($0[0], $0[1].isEmpty ? nil : $0[1]) }
  }

  // MARK: - SeptenaAppIntents.swift

  @Test func appIntentsEntitiesMatchRegistry() throws {
    let source = try Self.readSource("SeptenaCore/SeptenaAppIntents.swift")

    let taskBlock = try Self.declarationBlock(named: "SeptenaTaskEntity", in: source)
    #expect(try Self.typeDisplayName(in: taskBlock) == RegistryAppIntents.entityTask)
    #expect(try Self.propertyTitles(in: taskBlock) == [
      RegistryAppIntents.fieldTitle,
      RegistryAppIntents.fieldNotes,
      RegistryAppIntents.fieldToday,
      RegistryAppIntents.fieldCompleted,
      RegistryAppIntents.fieldAssignedToClaude,
      RegistryAppIntents.fieldScheduledDate,
      RegistryAppIntents.fieldProject,
      RegistryAppIntents.fieldArea,
    ])

    let areaBlock = try Self.declarationBlock(named: "SeptenaAreaEntity", in: source)
    #expect(try Self.typeDisplayName(in: areaBlock) == RegistryAppIntents.entityArea)
    #expect(try Self.propertyTitles(in: areaBlock) == [
      RegistryAppIntents.fieldTitle,
      RegistryAppIntents.fieldEmoji,
    ])

    let projectBlock = try Self.declarationBlock(named: "SeptenaProjectEntity", in: source)
    #expect(try Self.typeDisplayName(in: projectBlock) == RegistryAppIntents.entityProject)
    #expect(try Self.propertyTitles(in: projectBlock) == [
      RegistryAppIntents.fieldTitle,
      RegistryAppIntents.fieldArea,
    ])
  }

  @Test func appIntentsMetadataMatchesRegistry() throws {
    let source = try Self.readSource("SeptenaCore/SeptenaAppIntents.swift")

    let addTask = try Self.declarationBlock(named: "AddTaskIntent", in: source)
    #expect(try Self.titleLiteral(in: addTask) == RegistryAppIntents.intentAddTaskTitle)
    #expect(try Self.descriptionLiteral(in: addTask) == RegistryAppIntents.intentAddTaskDescription)
    let addParams = try Self.parameterSpecs(in: addTask)
    #expect(addParams.map(\.title) == [
      RegistryAppIntents.fieldTitle,
      RegistryAppIntents.fieldToday,
      RegistryAppIntents.fieldScheduledDate,
      RegistryAppIntents.fieldProject,
      RegistryAppIntents.fieldArea,
      RegistryAppIntents.fieldNotes,
      RegistryAppIntents.fieldAssignToClaude,
      RegistryAppIntents.fieldNoteForClaude,
    ])
    #expect(addParams.first?.dialog == RegistryAppIntents.intentAddTaskTitlePrompt)

    let complete = try Self.declarationBlock(named: "CompleteTaskIntent", in: source)
    #expect(try Self.titleLiteral(in: complete) == RegistryAppIntents.intentCompleteTaskTitle)
    #expect(try Self.descriptionLiteral(in: complete) == RegistryAppIntents.intentCompleteTaskDescription)
    let completeParams = try Self.parameterSpecs(in: complete)
    #expect(completeParams.map(\.title) == [RegistryAppIntents.fieldTask])
    #expect(completeParams.first?.dialog == RegistryAppIntents.intentCompleteTaskPrompt)

    let showToday = try Self.declarationBlock(named: "ShowTodayIntent", in: source)
    #expect(try Self.titleLiteral(in: showToday) == RegistryAppIntents.intentShowTodayTitle)
    #expect(try Self.descriptionLiteral(in: showToday) == RegistryAppIntents.intentShowTodayDescription)

    let openConvo = try Self.declarationBlock(named: "OpenTaskConversationIntent", in: source)
    #expect(try Self.titleLiteral(in: openConvo) == RegistryAppIntents.intentOpenTaskConversationTitle)
    #expect(try Self.descriptionLiteral(in: openConvo) == RegistryAppIntents.intentOpenTaskConversationDescription)
    let openConvoParams = try Self.parameterSpecs(in: openConvo)
    #expect(openConvoParams.map(\.title) == [RegistryAppIntents.fieldTask])
    #expect(openConvoParams.first?.dialog == RegistryAppIntents.intentOpenTaskConversationPrompt)

    let assign = try Self.declarationBlock(named: "AssignTaskToAgentIntent", in: source)
    #expect(try Self.titleLiteral(in: assign) == RegistryAppIntents.intentAssignTaskToClaudeTitle)
    #expect(try Self.descriptionLiteral(in: assign) == RegistryAppIntents.intentAssignTaskToClaudeDescription)
    let assignParams = try Self.parameterSpecs(in: assign)
    #expect(assignParams.map(\.title) == [RegistryAppIntents.fieldTask, RegistryAppIntents.fieldNote])
    #expect(assignParams.first?.dialog == RegistryAppIntents.intentAssignTaskToClaudePrompt)
  }

  @Test func appShortcutsMatchRegistry() throws {
    let source = try Self.readSource("SeptenaCore/SeptenaAppIntents.swift")
    let block = try Self.declarationBlock(named: "SeptenaAppShortcuts", in: source)

    let parsed = try Self.matches(
      #"AppShortcut\(\s*intent:\s*(\w+)\(\),\s*phrases:\s*\[([^\]]+)\],\s*shortTitle:\s*"([^"]+)",\s*systemImageName:\s*"([^"]+)""#,
      in: block
    )
    let expected: [(intent: String, key: String, shortTitle: String)] = [
      ("AddTaskIntent", "addTask", RegistryAppIntents.intentAddTaskTitle),
      ("CompleteTaskIntent", "completeTask", RegistryAppIntents.intentCompleteTaskTitle),
      ("ShowTodayIntent", "showToday", RegistryAppIntents.intentShowTodayTitle),
      ("MoveTaskToTodayIntent", "moveToToday", RegistryAppIntents.shortcutMoveToToday),
      ("ScheduleTaskIntent", "scheduleTask", RegistryAppIntents.intentScheduleTaskTitle),
      ("StartDoIntent", "doTask", RegistryAppIntents.intentDoTaskTitle),
      ("OpenTaskConversationIntent", "taskConversation", RegistryAppIntents.shortcutTaskConversation),
      ("AssignTaskToAgentIntent", "assignToClaude", RegistryAppIntents.shortcutAssignToClaude),
    ]

    #expect(parsed.count == expected.count)
    for (row, exp) in zip(parsed, expected) {
      #expect(row[0] == exp.intent)
      let phrases = try Self.matches(#""([^"]+)""#, in: row[1]).map {
        $0[0].replacingOccurrences(of: #"\(.applicationName)"#, with: "{app}")
      }
      #expect(phrases == RegistryAppIntents.shortcutPhrases[exp.key])
      #expect(row[2] == exp.shortTitle)
      let iconId = try #require(RegistryAppIntents.shortcutIcons[exp.key])
      #expect(row[3] == RegistryIcons.sfSymbol(for: iconId))
    }
  }

  // MARK: - SeptenaItemIntents.swift

  @Test func itemIntentsMetadataMatchesRegistry() throws {
    let source = try Self.readSource("SeptenaCore/SeptenaItemIntents.swift")

    let openTask = try Self.declarationBlock(named: "OpenTaskIntent", in: source)
    #expect(try Self.titleLiteral(in: openTask) == RegistryAppIntents.intentOpenTaskTitle)
    #expect(try Self.parameterSpecs(in: openTask).map(\.title) == [RegistryAppIntents.fieldTask])

    let openProject = try Self.declarationBlock(named: "OpenProjectIntent", in: source)
    #expect(try Self.titleLiteral(in: openProject) == RegistryAppIntents.intentOpenProjectTitle)
    #expect(try Self.parameterSpecs(in: openProject).map(\.title) == [RegistryAppIntents.fieldProject])

    let openArea = try Self.declarationBlock(named: "OpenAreaIntent", in: source)
    #expect(try Self.titleLiteral(in: openArea) == RegistryAppIntents.intentOpenAreaTitle)
    #expect(try Self.parameterSpecs(in: openArea).map(\.title) == [RegistryAppIntents.fieldArea])

    let moveToday = try Self.declarationBlock(named: "MoveTaskToTodayIntent", in: source)
    #expect(try Self.titleLiteral(in: moveToday) == RegistryAppIntents.intentMoveTaskToTodayTitle)
    #expect(try Self.descriptionLiteral(in: moveToday) == RegistryAppIntents.intentMoveTaskToTodayDescription)
    let moveTodayParams = try Self.parameterSpecs(in: moveToday)
    #expect(moveTodayParams.map(\.title) == [RegistryAppIntents.fieldTask])
    #expect(moveTodayParams.first?.dialog == RegistryAppIntents.intentWhichTaskPrompt)

    let schedule = try Self.declarationBlock(named: "ScheduleTaskIntent", in: source)
    #expect(try Self.titleLiteral(in: schedule) == RegistryAppIntents.intentScheduleTaskTitle)
    #expect(try Self.descriptionLiteral(in: schedule) == RegistryAppIntents.intentScheduleTaskDescription)
    let scheduleParams = try Self.parameterSpecs(in: schedule)
    #expect(scheduleParams.map(\.title) == [RegistryAppIntents.fieldTask, RegistryAppIntents.fieldDate])
    #expect(scheduleParams.map(\.dialog) == [RegistryAppIntents.intentWhichTaskPrompt, RegistryAppIntents.intentScheduleTaskDatePrompt])

    let moveProject = try Self.declarationBlock(named: "MoveTaskIntent", in: source)
    #expect(try Self.titleLiteral(in: moveProject) == RegistryAppIntents.intentMoveTaskToProjectTitle)
    #expect(try Self.descriptionLiteral(in: moveProject) == RegistryAppIntents.intentMoveTaskToProjectDescription)
    let moveProjectParams = try Self.parameterSpecs(in: moveProject)
    #expect(moveProjectParams.map(\.title) == [RegistryAppIntents.fieldTask, RegistryAppIntents.fieldProject])
    #expect(moveProjectParams.map(\.dialog) == [RegistryAppIntents.intentWhichTaskPrompt, RegistryAppIntents.intentMoveTaskToProjectPrompt])

    let addStep = try Self.declarationBlock(named: "AddChecklistStepIntent", in: source)
    #expect(try Self.titleLiteral(in: addStep) == RegistryAppIntents.intentAddChecklistStepTitle)
    #expect(try Self.descriptionLiteral(in: addStep) == RegistryAppIntents.intentAddChecklistStepDescription)
    let addStepParams = try Self.parameterSpecs(in: addStep)
    #expect(addStepParams.map(\.title) == [RegistryAppIntents.fieldStep, RegistryAppIntents.fieldTask])
    #expect(addStepParams.map(\.dialog) == [RegistryAppIntents.intentAddChecklistStepPrompt, RegistryAppIntents.intentAddChecklistStepTaskPrompt])

    let startDo = try Self.declarationBlock(named: "StartDoIntent", in: source)
    #expect(try Self.titleLiteral(in: startDo) == RegistryAppIntents.intentDoTaskTitle)
    #expect(try Self.descriptionLiteral(in: startDo) == RegistryAppIntents.intentDoTaskDescription)
    let startDoParams = try Self.parameterSpecs(in: startDo)
    #expect(startDoParams.map(\.title) == [RegistryAppIntents.fieldTask])
    #expect(startDoParams.first?.dialog == RegistryAppIntents.intentWhichTaskPrompt)

    let stopDo = try Self.declarationBlock(named: "StopDoIntent", in: source)
    #expect(try Self.titleLiteral(in: stopDo) == RegistryAppIntents.intentStopDoingTitle)
    #expect(try Self.descriptionLiteral(in: stopDo) == RegistryAppIntents.intentStopDoingDescription)
  }

  // MARK: - TasksWidgetIntents.swift

  @Test func widgetIntentsMetadataMatchesRegistry() throws {
    let source = try Self.readSource("SeptenaCore/TasksWidgetIntents.swift")

    let listEntity = try Self.declarationBlock(named: "SeptenaWidgetListEntity", in: source)
    #expect(try Self.typeDisplayName(in: listEntity) == RegistryAppIntents.entityTaskList)

    let tagEntity = try Self.declarationBlock(named: "SeptenaWidgetTagEntity", in: source)
    #expect(try Self.typeDisplayName(in: tagEntity) == RegistryWidgets.option(.tag).title)

    let densityEnum = try Self.declarationBlock(named: "SeptenaWidgetDensity", in: source)
    #expect(try Self.typeDisplayName(in: densityEnum) == RegistryWidgets.option(.density).title)
    let densityCases = try Self.matches(#"\.(\w+):\s*DisplayRepresentation\(\s*title:\s*"([^"]+)""#, in: densityEnum)
    let expectedDensity = RegistryWidgets.option(.density).values.map { ($0.id, $0.title) }
    #expect(densityCases.count == expectedDensity.count)
    for (actual, exp) in zip(densityCases, expectedDensity) {
      #expect(actual[0] == exp.0)
      #expect(actual[1] == exp.1)
    }

    let config = try Self.declarationBlock(named: "SeptenaWidgetConfigurationIntent", in: source)
    #expect(try Self.titleLiteral(in: config) == RegistryAppIntents.intentWidgetConfigTitle)
    #expect(try Self.descriptionLiteral(in: config) == RegistryAppIntents.intentWidgetConfigDescription)
    #expect(try Self.parameterSpecs(in: config).map(\.title) == [
      RegistryWidgets.option(.list).title,
      RegistryWidgets.option(.tag).title,
      RegistryWidgets.option(.density).title,
      RegistryWidgets.option(.showCompleted).title,
      RegistryWidgets.option(.hideSubtitle).title,
    ])

    let complete = try Self.declarationBlock(named: "CompleteTaskWidgetIntent", in: source)
    #expect(try Self.titleLiteral(in: complete) == RegistryAppIntents.intentCompleteTaskTitle)
    #expect(try Self.descriptionLiteral(in: complete) == RegistryAppIntents.intentWidgetCompleteDescription)
    #expect(try Self.parameterSpecs(in: complete).map(\.title) == [RegistryAppIntents.fieldTaskId])

    let reopen = try Self.declarationBlock(named: "ReopenTaskWidgetIntent", in: source)
    #expect(try Self.titleLiteral(in: reopen) == RegistryAppIntents.intentWidgetReopenTitle)
    #expect(try Self.descriptionLiteral(in: reopen) == RegistryAppIntents.intentWidgetReopenDescription)
    #expect(try Self.parameterSpecs(in: reopen).map(\.title) == [RegistryAppIntents.fieldTaskId])

    let doSource = try Self.readSource("SeptenaWidgets/SeptenaDoWidget.swift")
    let stopDo = try Self.declarationBlock(named: "StopDoWidgetIntent", in: doSource)
    #expect(try Self.parameterSpecs(in: stopDo).map(\.title) == [RegistryAppIntents.fieldSessionId])
  }

  // MARK: - Runtime reminder & intent copy smoke checks

  @Test func reminderAndDialogRegistryConstantsAreNonEmpty() {
    #expect(RegistryTaskPickers.reminderNotificationTitle == "Task Reminder")
    #expect(RegistryTaskPickers.reminderComplete == "Complete")
    #expect(RegistryTaskPickers.reminderSnooze15m == "Snooze 15 min")
    #expect(RegistryTaskPickers.reminderSnooze1h == "Snooze 1 hour")
    #expect(RegistryTaskPickers.reminderInOneHour == "In 1 hour")
    #expect(RegistryTaskPickers.reminderTonight == "Tonight 18:00")
    #expect(RegistryTaskPickers.reminderTomorrow == "Tomorrow 09:00")

    #expect(RegistryAppIntents.dialogAddedTo(title: "Milk", destination: "Today") == "Added “Milk” to Today.")
    #expect(RegistryAppIntents.dialogAddedToAndAssigned(title: "Milk", destination: "Today") == "Added “Milk” to Today and assigned it to Claude.")
    #expect(RegistryAppIntents.dialogAlreadyCompleted(title: "Milk") == "“Milk” is already completed.")
    #expect(RegistryAppIntents.dialogCompleted(title: "Milk") == "Completed “Milk”.")
    #expect(RegistryAppIntents.dialogAssignedToClaude(title: "Milk") == "Assigned “Milk” to Claude.")
    #expect(RegistryAppIntents.dialogOnToday(title: "Milk") == "“Milk” is on Today.")
    #expect(RegistryAppIntents.dialogScheduledFor(title: "Milk", date: "May 2") == "Scheduled “Milk” for May 2.")
    #expect(RegistryAppIntents.dialogMovedToProject(title: "Milk", project: "Home") == "Moved “Milk” to Home.")
    #expect(RegistryAppIntents.dialogAddedChecklistStep(title: "Milk") == "Added a step to “Milk”.")
    #expect(RegistryAppIntents.dialogDoing(title: "Milk") == "Doing “Milk”.")
    #expect(RegistryAppIntents.dialogNoDoOpen == "No Do is open.")
    #expect(RegistryAppIntents.dialogStopped == "Stopped.")
  }
}
