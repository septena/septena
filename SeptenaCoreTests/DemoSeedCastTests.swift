import Foundation
import Testing

/// Verifies that `DemoCastSeed` / `DemoSeed` reads sample tasks from
/// `registry/cast/*.json` (ADR 0030), decodes every cast persona cleanly,
/// resolves relative dates/placeholders/agent turns, and leaves zero pre-cast
/// cliché copy in `DemoSeed.swift` while preserving `-SeptenaTaskContractSeed`.
@Suite struct DemoSeedCastTests {
  private static var repoRoot: URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent() // SeptenaCoreTests
      .deletingLastPathComponent() // repo root
  }

  private static var castDirectory: URL {
    repoRoot.appendingPathComponent("registry/cast")
  }

  private static func diskCastFiles() throws -> [URL] {
    try FileManager.default
      .contentsOfDirectory(at: castDirectory, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "json" }
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
  }

  // MARK: - Fixtures match registry/cast/*.json on disk

  @Test func generatedFixturesMatchRegistryCastFilesOnDisk() throws {
    let files = try Self.diskCastFiles()
    #expect(!files.isEmpty)

    let diskIDs = files.map { $0.deletingPathExtension().lastPathComponent }
    #expect(DemoCastFixtures.personIDs == diskIDs)
    #expect(DemoCastFixtures.defaultPersonID == "founder")

    for url in files {
      let diskData = try Data(contentsOf: url)
      let diskPerson = try DemoCastSeed.decodePerson(from: diskData)
      let fixturePerson = try DemoCastSeed.loadPerson(id: diskPerson.id)
      #expect(fixturePerson == diskPerson, "Fixture drifted from \(url.lastPathComponent)")
    }
  }

  // MARK: - Every cast persona builds a complete, valid seed plan

  @Test func everyCastPersonaProducesValidSeedPlan() throws {
    let today = "2027-01-06" // Wednesday

    for personID in DemoCastSeed.availablePersonIDs {
      let person = try DemoCastSeed.loadPerson(id: personID)
      let moment = try #require(person.moments.first)
      let plan = try #require(DemoCastSeed.makePlan(personID: personID, today: today))

      #expect(plan.personID == person.id)
      #expect(plan.momentID == moment.id)

      // Areas & projects preserve cast titles, emojis, links, and 1-based positions.
      #expect(plan.areas.map(\.title) == person.areas.map(\.title))
      #expect(plan.areas.map(\.emoji) == person.areas.map(\.emoji))
      #expect(plan.areas.map(\.position) == Array(1...person.areas.count))

      #expect(plan.projects.map(\.title) == person.projects.map(\.title))
      #expect(plan.projects.map(\.position) == Array(1...person.projects.count))
      let areaIDs = Set(plan.areas.map(\.id))
      for project in plan.projects {
        #expect(project.area.map { areaIDs.contains($0) } == true,
                "\(personID): project \(project.title) must reference a seeded area")
      }

      // Unique task IDs and strictly ascending positions well below the keyboard-contract band (1_000_000).
      let ids = plan.tasks.map(\.id)
      #expect(Set(ids).count == ids.count, "\(personID): duplicate task IDs")
      var prevPos = 0.0
      for task in plan.tasks {
        #expect(task.position > prevPos)
        #expect(task.position < 1_000_000)
        prevPos = task.position
      }

      // Inbox proposal task sits in triage band (`area == nil`, `project == nil`, `today == false`, `source == "mcp"`).
      let proposals = plan.tasks.filter { $0.source == "mcp" }
      #expect(proposals.count == 1, "\(personID): expected 1 MCP proposal task")
      let proposal = try #require(proposals.first)
      #expect(proposal.area == nil && proposal.project == nil)
      #expect(proposal.today == false)
      #expect(proposal.acknowledgedAt == nil)

      // Today tasks (pinned, open, filed in project/area).
      let todayTasks = plan.tasks.filter { $0.today && $0.statusRaw == "open" }
      #expect(todayTasks.count >= 5, "\(personID): expected populated Today list")

      // Completed task from the main project.
      let doneTasks = plan.tasks.filter { $0.statusRaw == "done" }
      #expect(!doneTasks.isEmpty, "\(personID): expected at least one done task")
      #expect(doneTasks.allSatisfy { $0.completedAt != nil })

      // Upcoming scheduled tasks (> today) and deadlines.
      let upcomingTasks = plan.tasks.filter { ($0.scheduled ?? "") > today }
      #expect(upcomingTasks.count >= 4, "\(personID): expected populated Upcoming list")

      // Repeating tasks carry parsed Recurrence values.
      let repeatingTasks = plan.tasks.filter { $0.recurrence != nil }
      #expect(!repeatingTasks.isEmpty, "\(personID): expected at least one repeating task")

      // Agent question task decodes into a valid TaskConvo with an open question.
      let agentTask = try #require(plan.tasks.first { $0.id.hasSuffix("-agent") })
      let agentJSON = try #require(agentTask.conversationJSON)
      let agentConvo = try JSONDecoder.taskConvo.decode(TaskConvo.self, from: Data(agentJSON.utf8))
      #expect(agentConvo.hasOpenProviderQuestion)
      #expect(agentConvo.reviewGroup() == .questions)
      if moment.agent.ask != nil {
        let asked = agentConvo.thread.first?.askedQuestions ?? []
        #expect(asked.count == 2)
        #expect(asked[0].multiSelect == false)
        #expect(asked[1].multiSelect == true)
      }

      // Finished review task decodes into a valid TaskConvo in Review ▸ Finished work.
      let reviewTask = try #require(plan.tasks.first { $0.id.hasSuffix("-review-1") })
      let reviewJSON = try #require(reviewTask.conversationJSON)
      let reviewConvo = try JSONDecoder.taskConvo.decode(TaskConvo.self, from: Data(reviewJSON.utf8))
      #expect(reviewConvo.needsHumanReview)
      #expect(reviewConvo.reviewGroup() == .finished)
      #expect(reviewConvo.artifact != nil)

      // Faded tasks are marked faded so they stay out of working lists and populate Review ▸ Faded.
      let fadedTasks = plan.tasks.filter { $0.fadedAt != nil }
      #expect(fadedTasks.count == moment.faded.count)
      #expect(fadedTasks.allSatisfy { $0.statusRaw == "open" && !$0.today })

      // Zero unresolved `{weekday...}` placeholders anywhere in titles, notes, or conversations.
      for task in plan.tasks {
        #expect(!task.title.contains("{weekday"), "\(personID): unresolved placeholder in title: \(task.title)")
        if let notes = task.notes {
          #expect(!notes.contains("{weekday"), "\(personID): unresolved placeholder in notes: \(notes)")
        }
        if let convo = task.conversationJSON {
          #expect(!convo.contains("{weekday"), "\(personID): unresolved placeholder in convo: \(convo)")
        }
      }
    }
  }

  // MARK: - Placeholder & recurrence resolution

  @Test func resolvesWeekdayPlaceholdersAndRecurrences() throws {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone.current
    var comps = DateComponents()
    comps.year = 2027; comps.month = 1; comps.day = 6 // Wednesday
    let wednesday = try #require(cal.date(from: comps))

    #expect(DemoCastSeed.resolvePlaceholders("Every {weekday}", baseDate: wednesday, calendar: cal) == "Every Wednesday")
    #expect(DemoCastSeed.resolvePlaceholders("from {weekday-3}", baseDate: wednesday, calendar: cal) == "from Sunday")
    #expect(DemoCastSeed.resolvePlaceholders("on {weekday+2}", baseDate: wednesday, calendar: cal) == "on Friday")

    let weekly = try #require(DemoCastSeed.parseRecurrence("Every {weekday}", anchorDate: wednesday, calendar: cal))
    #expect(weekly.unit == .week)
    #expect(weekly.interval == 1)
    #expect(weekly.weekdays == [4]) // 4 = Wednesday

    let monthly = try #require(DemoCastSeed.parseRecurrence("Every month", anchorDate: wednesday, calendar: cal))
    #expect(monthly.unit == .month && monthly.interval == 1)

    let quarterly = try #require(DemoCastSeed.parseRecurrence("Every three months", anchorDate: wednesday, calendar: cal))
    #expect(quarterly.unit == .month && quarterly.interval == 3)
  }

  // MARK: - Launch argument selection & fallback

  @Test func launchArgumentsSelectCastPersonAndFallbackToDefault() throws {
    #expect(DemoSeedMode.castPersonID(arguments: ["Septena", "-SeptenaSeed", "demo"]) == nil)
    #expect(DemoSeedMode.castPersonID(arguments: ["Septena", "-SeptenaSeed", "demo", "-SeptenaCastPerson", "indie"]) == "indie")
    #expect(DemoSeedMode.castPersonID(arguments: ["Septena", "-SeptenaSeed", "manager"]) == "manager")
    #expect(DemoSeedMode.castPersonID(arguments: ["Septena", "-SeptenaSeed", "manager", "-SeptenaCastPerson", "techlead"]) == "techlead")

    // Default & unknown IDs both resolve cleanly to `founder`.
    let defaultPerson = try DemoCastSeed.loadPerson(id: nil)
    #expect(defaultPerson.id == "founder")
    let fallbackPerson = try DemoCastSeed.loadPerson(id: "nonexistent-person")
    #expect(fallbackPerson.id == "founder")
  }

  // MARK: - Guardrail: zero pre-cast clichés in DemoSeed.swift

  @Test func demoSeedSourceContainsNoPreCastClichesAndKeepsKeyboardContract() throws {
    let sourceURL = Self.repoRoot.appendingPathComponent("SeptenaCore/DemoSeed.swift")
    let source = try String(contentsOf: sourceURL, encoding: .utf8)

    let bannedCliches = [
      "Q3 launch",
      "Website redesign",
      "Apartment move",
      "Marathon training",
      "Reply to the landlord",
      "Renew the parking permit",
      "Text Mom back",
      "Cancel the unused subscription",
      "Call the dentist",
      "Draft the Q3 plan",
      "Finalize the launch checklist",
      "Review the design doc",
      "Book flights for the trip",
      "Pack the kitchen",
      "20-mile long run",
      "Buy new running shoes",
      "SeededRNG",
    ]
    for cliche in bannedCliches {
      #expect(!source.contains(cliche), "Pre-cast cliché '\(cliche)' must not appear in DemoSeed.swift")
    }

    // Keyboard-contract seed must remain intact for existing UI tests.
    #expect(source.contains("-SeptenaTaskContractSeed"))
    #expect(source.contains("demo-keyboard-task-"))
    #expect(source.contains("demo-keyboard-hidden-completed"))
  }
}
