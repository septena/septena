#if DEBUG
import Foundation

// Pure-Foundation cast decoder and deterministic seed planner for `DemoSeed`
// (ADR 0030). Compiled into both the app targets and `SeptenaCoreTests` so
// every persona in `registry/cast/*.json` is unit-tested without SwiftData.

// MARK: - Cast JSON schema (`registry/cast/*.json`)

struct CastPerson: Decodable, Equatable {
  let version: Int
  let id: String
  let who: String
  let icp: CastICP
  let people: [String]
  let look: CastLook?
  let areas: [CastArea]
  let projects: [CastProject]
  let moments: [CastMoment]
}

struct CastICP: Decodable, Equatable {
  let core: Bool
  let cohort: String
}

struct CastLook: Decodable, Equatable {
  let accent: String
  let texture: String
  let appearance: String
}

struct CastArea: Decodable, Equatable {
  let title: String
  let emoji: String
}

struct CastProject: Decodable, Equatable {
  let title: String
  let area: String
  let progress: Double?
}

struct CastMoment: Decodable, Equatable {
  let id: String
  let plot: String
  let project: String
  let order: [String]
  let rolledIn: Int?
  let tasks: [CastTask]
  let capture: CastCapture
  let anytime: [String]
  let picked: [String]
  let open: [String]
  let file: CastFile
  let dated: CastDated
  let repeating: CastRepeating
  let attachments: CastAttachments
  let upcoming: [CastUpcomingDay]
  let agent: CastAgent
  let discuss: CastDiscuss
  let review: [CastReviewItem]
  let faded: [String]
}

struct CastTask: Decodable, Equatable {
  let id: String
  let title: String
  let group: String
  let today: Bool?
  let done: Bool?
  let proposal: Bool?
  let unread: Bool?
  let muted: Bool?
  let notes: String?
  let due: Int?
  let `repeat`: String?
  let files: [String]?
}

struct CastCapture: Decodable, Equatable {
  let title: String
  let group: String
}

struct CastFile: Decodable, Equatable {
  let title: String
  let notes: String
  let with: [String]
}

struct CastDated: Decodable, Equatable {
  let title: String
  let notes: String
  let when: Int
  let due: Int
}

struct CastRepeating: Decodable, Equatable {
  let title: String
  let group: String
  let notes: String
  let `repeat`: String
  let with: [String]
}

struct CastAttachments: Decodable, Equatable {
  let task: String
  let notes: String
  let files: [String]
}

struct CastUpcomingDay: Decodable, Equatable {
  let `in`: Int
  let tasks: [CastUpcomingEntry]
}

enum CastUpcomingEntry: Decodable, Equatable {
  case repeating
  case taskID(String)
  case ref(id: String, due: Int)
  case inline(CastTask)

  private struct RefPayload: Decodable {
    let ref: String
    let due: Int
  }

  init(from decoder: Decoder) throws {
    if let single = try? decoder.singleValueContainer(),
       let token = try? single.decode(String.self) {
      self = token == "repeating" ? .repeating : .taskID(token)
      return
    }
    if let ref = try? RefPayload(from: decoder) {
      self = .ref(id: ref.ref, due: ref.due)
      return
    }
    self = .inline(try CastTask(from: decoder))
  }
}

struct CastAgent: Decodable, Equatable {
  let title: String
  let notes: String
  let due: Int
  let question: String
  let options: [String]
  let artifact: String
  let bodies: [String]
  let otherBody: String
  let otherAnswer: String
  let handoff: String
  let acceptance: String
  let ask: CastAsk?
}

struct CastAsk: Decodable, Equatable {
  let header: String
  let descriptions: [String]
  let next: CastAskNext
}

struct CastAskNext: Decodable, Equatable {
  let header: String
  let question: String
  let options: [CastAskOption]
}

struct CastAskOption: Decodable, Equatable {
  let label: String
  let description: String
}

struct CastDiscuss: Decodable, Equatable {
  let title: String
  let group: String
  let notes: String
  let question: String
  let options: [String]
  let artifact: String
  let bodies: [String]
  let otherBody: String
  let otherAnswer: String
  let draftHandoff: String
  let handoff: String
  let acceptance: String
  let with: [String]
}

struct CastReviewItem: Decodable, Equatable {
  let title: String
  let group: String
  let note: String
  let artifact: String
}

// MARK: - Seed plan (SwiftData-free representation)

struct DemoSeedPlan: Equatable {
  struct Area: Equatable {
    let id: String
    let title: String
    let emoji: String
    let position: Int
  }

  struct Project: Equatable {
    let id: String
    let title: String
    let area: String?
    let created: String
    let position: Int
  }

  struct Task: Equatable {
    let id: String
    let title: String
    let statusRaw: String
    let created: String?
    let createdAt: Date
    let touchedAt: Date?
    let fadedAt: Date?
    let scheduled: String?
    let deadline: String?
    let today: Bool
    let todaySetOn: String?
    let completedAt: String?
    let area: String?
    let project: String?
    let notes: String?
    let conversationJSON: String?
    let recurrence: Recurrence?
    let source: String?
    let sourceClient: String?
    let addedVia: String?
    let acknowledgedAt: Date?
    let position: Double
  }

  let personID: String
  let momentID: String
  let areas: [Area]
  let projects: [Project]
  let tasks: [Task]
}

// MARK: - Planner

enum DemoCastSeed {
  private static let inboxTitle: String =
    RegistryDestinations.byNavigationKey["inbox"]?.title ?? "Inbox"

  private static let englishWeekdays = [
    "", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
  ]

  static var availablePersonIDs: [String] { DemoCastFixtures.personIDs }

  static func decodePerson(from data: Data) throws -> CastPerson {
    try JSONDecoder().decode(CastPerson.self, from: data)
  }

  /// Loads a cast person from the DEBUG-only generated fixtures. Unknown or
  /// omitted IDs fall back to `DemoCastFixtures.defaultPersonID` (`"founder"`).
  static func loadPerson(id requestedID: String? = nil) throws -> CastPerson {
    let key: String
    if let requestedID, DemoCastFixtures.jsonByPersonID[requestedID] != nil {
      key = requestedID
    } else {
      key = DemoCastFixtures.defaultPersonID
    }
    guard let json = DemoCastFixtures.jsonByPersonID[key],
          let data = json.data(using: .utf8) else {
      throw NSError(domain: "DemoCastSeed", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Missing cast fixture for \(key)"])
    }
    return try decodePerson(from: data)
  }

  static func makePlan(personID: String? = nil, today: String) -> DemoSeedPlan? {
    guard let person = try? loadPerson(id: personID) else { return nil }
    return makePlan(person: person, momentID: nil, today: today)
  }

  static func makePlan(person: CastPerson, momentID: String? = nil, today: String) -> DemoSeedPlan? {
    guard let moment = momentID.flatMap({ id in person.moments.first { $0.id == id } })
            ?? person.moments.first else {
      return nil
    }

    let cal = gregorianCalendar()
    let baseDate = parseDay(today, calendar: cal) ?? cal.startOfDay(for: Date())
    let anchorNow = cal.date(bySettingHour: 9, minute: 41, second: 0, of: baseDate) ?? baseDate
    let day: (Int) -> String = { offset in
      let d = cal.date(byAdding: .day, value: offset, to: baseDate) ?? baseDate
      return formatDay(d, calendar: cal)
    }
    let dateAt: (Int) -> Date = { offset in
      cal.date(byAdding: .day, value: offset, to: anchorNow) ?? anchorNow
    }
    let resolve: (String) -> String = { text in
      resolvePlaceholders(text, baseDate: baseDate, calendar: cal)
    }

    // 1. Areas and projects (1-based sidebar positions per TaskStructureOrder).
    var areaIDByTitle: [String: String] = [:]
    let areas: [DemoSeedPlan.Area] = person.areas.enumerated().map { idx, a in
      let id = "cast-\(person.id)-area-\(idx)"
      areaIDByTitle[a.title] = id
      return DemoSeedPlan.Area(id: id, title: a.title, emoji: a.emoji, position: idx + 1)
    }

    var projectByTitle: [String: (id: String, areaID: String?)] = [:]
    let projects: [DemoSeedPlan.Project] = person.projects.enumerated().map { idx, p in
      let id = "cast-\(person.id)-project-\(idx)"
      let areaID = areaIDByTitle[p.area]
      projectByTitle[p.title] = (id: id, areaID: areaID)
      return DemoSeedPlan.Project(
        id: id, title: p.title, area: areaID, created: day(-30), position: idx + 1
      )
    }

    let placeFor: (String) -> (area: String?, project: String?) = { group in
      if group == inboxTitle { return (nil, nil) }
      if let proj = projectByTitle[group] { return (proj.areaID, proj.id) }
      if let areaID = areaIDByTitle[group] { return (areaID, nil) }
      return (nil, nil)
    }

    // Collect upcoming overrides targeting existing `moment.tasks` IDs, plus the
    // day offset where `"repeating"` appears.
    var upcomingScheduleByTaskID: [String: Int] = [:]
    var upcomingDeadlineByTaskID: [String: Int] = [:]
    var repeatingDayOffset: Int = 7
    for entryDay in moment.upcoming {
      for entry in entryDay.tasks {
        switch entry {
        case .repeating:
          repeatingDayOffset = entryDay.in
        case .taskID(let id):
          upcomingScheduleByTaskID[id] = entryDay.in
        case .ref(let id, let due):
          upcomingScheduleByTaskID[id] = entryDay.in
          upcomingDeadlineByTaskID[id] = due
        case .inline:
          break
        }
      }
    }

    var tasks: [DemoSeedPlan.Task] = []
    var pos = 1024.0
    func nextPos() -> Double { defer { pos += 1024.0 }; return pos }

    // 2. Primary moment tasks (Inbox, Today, main project, done).
    for task in moment.tasks {
      let isInbox = task.group == inboxTitle
      let place = placeFor(task.group)
      let isDone = task.done == true
      let isProposal = task.proposal == true
      let isMuted = task.muted == true
      // Inbox tasks stay unpinned (`today == false`) so Septena's shared core
      // places them in the Inbox triage band at the top of Today.
      let onToday = !isInbox && !isDone && task.today == true

      var scheduled: String?
      if !onToday, !isDone, let offset = upcomingScheduleByTaskID[task.id] {
        scheduled = day(offset)
      }
      let deadlineOffset = task.due ?? upcomingDeadlineByTaskID[task.id]
      let deadline = deadlineOffset.map(day)

      var rawNotes = task.notes
      if rawNotes == nil, moment.attachments.task == task.id {
        rawNotes = moment.attachments.notes
      }
      let notes = rawNotes.map(resolve)

      let createdOffset = isDone ? -5 : (isMuted ? -5 : (isInbox ? 0 : -2))
      let createdDate = dateAt(createdOffset)
      let recurrence = task.repeat.flatMap { parseRecurrence($0, anchorDate: baseDate, calendar: cal) }

      var convoJSON: String?
      if task.unread == true {
        let turn = ConvoTurn(
          seq: 1,
          role: .provider,
          step: .work,
          provider: .claude,
          sourceClient: "Claude",
          note: notes ?? resolve(task.title),
          ts: anchorNow.addingTimeInterval(-1800)
        )
        let convo = TaskConvo(thread: [turn])
        convoJSON = encodeConvo(convo)
      }

      tasks.append(DemoSeedPlan.Task(
        id: "cast-\(person.id)-\(moment.id)-\(task.id)",
        title: resolve(task.title),
        statusRaw: isDone ? "done" : "open",
        created: day(createdOffset),
        createdAt: createdDate,
        touchedAt: isMuted ? createdDate : nil,
        fadedAt: nil,
        scheduled: scheduled,
        deadline: deadline,
        today: onToday,
        todaySetOn: onToday ? day(0) : nil,
        completedAt: isDone ? day(-1) : nil,
        area: place.area,
        project: place.project,
        notes: notes,
        conversationJSON: convoJSON,
        recurrence: recurrence,
        source: isProposal ? "mcp" : "app",
        sourceClient: isProposal ? "Claude" : nil,
        addedVia: isProposal ? "agent" : "typed",
        acknowledgedAt: nil,
        position: nextPos()
      ))
    }

    // 3. Inline upcoming tasks & the repeating task.
    let repPlace = placeFor(moment.repeating.group)
    let repAnchor = cal.date(byAdding: .day, value: repeatingDayOffset, to: baseDate) ?? baseDate
    tasks.append(DemoSeedPlan.Task(
      id: "cast-\(person.id)-\(moment.id)-repeating",
      title: resolve(moment.repeating.title),
      statusRaw: "open",
      created: day(-14),
      createdAt: dateAt(-14),
      touchedAt: nil,
      fadedAt: nil,
      scheduled: day(repeatingDayOffset),
      deadline: nil,
      today: false,
      todaySetOn: nil,
      completedAt: nil,
      area: repPlace.area,
      project: repPlace.project,
      notes: resolve(moment.repeating.notes),
      conversationJSON: nil,
      recurrence: parseRecurrence(moment.repeating.repeat, anchorDate: repAnchor, calendar: cal),
      source: "app",
      sourceClient: nil,
      addedVia: "typed",
      acknowledgedAt: nil,
      position: nextPos()
    ))

    for entryDay in moment.upcoming {
      for entry in entryDay.tasks {
        guard case .inline(let inlineTask) = entry else { continue }
        let place = placeFor(inlineTask.group)
        let entryDate = cal.date(byAdding: .day, value: entryDay.in, to: baseDate) ?? baseDate
        tasks.append(DemoSeedPlan.Task(
          id: "cast-\(person.id)-\(moment.id)-up-\(inlineTask.id)",
          title: resolve(inlineTask.title),
          statusRaw: "open",
          created: day(-3),
          createdAt: dateAt(-3),
          touchedAt: nil,
          fadedAt: nil,
          scheduled: day(entryDay.in),
          deadline: inlineTask.due.map(day),
          today: false,
          todaySetOn: nil,
          completedAt: nil,
          area: place.area,
          project: place.project,
          notes: inlineTask.notes.map(resolve),
          conversationJSON: nil,
          recurrence: inlineTask.repeat.flatMap { parseRecurrence($0, anchorDate: entryDate, calendar: cal) },
          source: "app",
          sourceClient: nil,
          addedVia: "typed",
          acknowledgedAt: nil,
          position: nextPos()
        ))
      }
    }

    // 4. Dated milestone task (scheduled + deadline, filed in main project).
    let mainPlace = placeFor(moment.project)
    tasks.append(DemoSeedPlan.Task(
      id: "cast-\(person.id)-\(moment.id)-dated",
      title: resolve(moment.dated.title),
      statusRaw: "open",
      created: day(-4),
      createdAt: dateAt(-4),
      touchedAt: nil,
      fadedAt: nil,
      scheduled: day(moment.dated.when),
      deadline: day(moment.dated.due),
      today: false,
      todaySetOn: nil,
      completedAt: nil,
      area: mainPlace.area,
      project: mainPlace.project,
      notes: resolve(moment.dated.notes),
      conversationJSON: nil,
      recurrence: nil,
      source: "app",
      sourceClient: nil,
      addedVia: "typed",
      acknowledgedAt: nil,
      position: nextPos()
    ))

    // 5. Anytime & Inbox extras (`capture`, `file`, `discuss`).
    let capturePlace = placeFor(moment.capture.group)
    tasks.append(DemoSeedPlan.Task(
      id: "cast-\(person.id)-\(moment.id)-capture",
      title: resolve(moment.capture.title),
      statusRaw: "open",
      created: day(-1),
      createdAt: dateAt(-1),
      touchedAt: nil,
      fadedAt: nil,
      scheduled: nil,
      deadline: nil,
      today: false,
      todaySetOn: nil,
      completedAt: nil,
      area: capturePlace.area,
      project: capturePlace.project,
      notes: nil,
      conversationJSON: nil,
      recurrence: nil,
      source: "app",
      sourceClient: nil,
      addedVia: "typed",
      acknowledgedAt: nil,
      position: nextPos()
    ))

    tasks.append(DemoSeedPlan.Task(
      id: "cast-\(person.id)-\(moment.id)-file",
      title: resolve(moment.file.title),
      statusRaw: "open",
      created: day(0),
      createdAt: dateAt(0),
      touchedAt: nil,
      fadedAt: nil,
      scheduled: nil,
      deadline: nil,
      today: false,
      todaySetOn: nil,
      completedAt: nil,
      area: nil,
      project: nil,
      notes: resolve(moment.file.notes),
      conversationJSON: nil,
      recurrence: nil,
      source: "app",
      sourceClient: nil,
      addedVia: "typed",
      acknowledgedAt: nil,
      position: nextPos()
    ))

    let discussPlace = placeFor(moment.discuss.group)
    tasks.append(DemoSeedPlan.Task(
      id: "cast-\(person.id)-\(moment.id)-discuss",
      title: resolve(moment.discuss.title),
      statusRaw: "open",
      created: day(-2),
      createdAt: dateAt(-2),
      touchedAt: nil,
      fadedAt: nil,
      scheduled: nil,
      deadline: nil,
      today: false,
      todaySetOn: nil,
      completedAt: nil,
      area: discussPlace.area,
      project: discussPlace.project,
      notes: resolve(moment.discuss.notes),
      conversationJSON: nil,
      recurrence: nil,
      source: "app",
      sourceClient: nil,
      addedVia: "typed",
      acknowledgedAt: nil,
      position: nextPos()
    ))

    // 6. Agent question task (Review ▸ Questions).
    let agentGroup = moment.review.first?.group ?? moment.project
    let agentPlace = placeFor(agentGroup)
    let agentConvo = makeAgentQuestionConvo(moment.agent, resolve: resolve, at: anchorNow.addingTimeInterval(-3600))
    tasks.append(DemoSeedPlan.Task(
      id: "cast-\(person.id)-\(moment.id)-agent",
      title: resolve(moment.agent.title),
      statusRaw: "open",
      created: day(-2),
      createdAt: dateAt(-2),
      touchedAt: nil,
      fadedAt: nil,
      scheduled: nil,
      deadline: day(moment.agent.due),
      today: false,
      todaySetOn: nil,
      completedAt: nil,
      area: agentPlace.area,
      project: agentPlace.project,
      notes: resolve(moment.agent.notes),
      conversationJSON: encodeConvo(agentConvo),
      recurrence: nil,
      source: "app",
      sourceClient: nil,
      addedVia: "typed",
      acknowledgedAt: nil,
      position: nextPos()
    ))

    // 7. Additional Review items (Review ▸ Finished work, `needs_verify`).
    for (idx, item) in moment.review.dropFirst().enumerated() {
      let itemPlace = placeFor(item.group)
      let note = resolve(item.note)
      let finishedAt = anchorNow.addingTimeInterval(-7200)
      let convo = TaskConvo(
        thread: [
          ConvoTurn(
            seq: 1,
            role: .provider,
            step: .work,
            provider: .claude,
            sourceClient: "Claude",
            note: note,
            ts: finishedAt
          )
        ],
        artifact: ConvoArtifact(
          kind: "summary",
          title: resolve(item.artifact),
          body: note,
          refs: nil
        ),
        endState: .needsVerify,
        endStateNote: note,
        assignee: .claude,
        endStateAt: finishedAt
      )
      tasks.append(DemoSeedPlan.Task(
        id: "cast-\(person.id)-\(moment.id)-review-\(idx + 1)",
        title: resolve(item.title),
        statusRaw: "open",
        created: day(-3),
        createdAt: dateAt(-3),
        touchedAt: nil,
        fadedAt: nil,
        scheduled: nil,
        deadline: nil,
        today: false,
        todaySetOn: nil,
        completedAt: nil,
        area: itemPlace.area,
        project: itemPlace.project,
        notes: note,
        conversationJSON: encodeConvo(convo),
        recurrence: nil,
        source: "app",
        sourceClient: nil,
        addedVia: "typed",
        acknowledgedAt: nil,
        position: nextPos()
      ))
    }

    // 8. Faded pile (Review ▸ Faded; `fadedAt != nil` keeps them out of working lists).
    for (idx, fadedTitle) in moment.faded.enumerated() {
      let createdOffset = -21 - idx
      let touchedOffset = -14 - (idx % 5)
      tasks.append(DemoSeedPlan.Task(
        id: "cast-\(person.id)-\(moment.id)-faded-\(idx)",
        title: resolve(fadedTitle),
        statusRaw: "open",
        created: day(createdOffset),
        createdAt: dateAt(createdOffset),
        touchedAt: dateAt(touchedOffset),
        fadedAt: dateAt(-2),
        scheduled: nil,
        deadline: nil,
        today: false,
        todaySetOn: nil,
        completedAt: nil,
        area: nil,
        project: nil,
        notes: nil,
        conversationJSON: nil,
        recurrence: nil,
        source: "app",
        sourceClient: nil,
        addedVia: "typed",
        acknowledgedAt: nil,
        position: nextPos()
      ))
    }

    return DemoSeedPlan(
      personID: person.id,
      momentID: moment.id,
      areas: areas,
      projects: projects,
      tasks: tasks
    )
  }

  // MARK: - Helpers

  private static func makeAgentQuestionConvo(
    _ agent: CastAgent,
    resolve: (String) -> String,
    at ts: Date
  ) -> TaskConvo {
    let resolvedQuestion = resolve(agent.question)
    let resolvedOptions = agent.options.map(resolve)
    var structured: [ConvoQuestion]?
    if let ask = agent.ask {
      let firstOptions = zip(resolvedOptions, ask.descriptions).map { label, desc in
        ConvoQuestionOption(label: label, description: resolve(desc))
      }
      let nextOptions = ask.next.options.map { opt in
        ConvoQuestionOption(label: resolve(opt.label), description: resolve(opt.description))
      }
      structured = [
        ConvoQuestion(
          header: resolve(ask.header),
          question: resolvedQuestion,
          multiSelect: false,
          options: firstOptions
        ),
        ConvoQuestion(
          header: resolve(ask.next.header),
          question: resolve(ask.next.question),
          multiSelect: true,
          options: nextOptions
        ),
      ]
    }
    let turn = ConvoTurn(
      seq: 1,
      role: .provider,
      step: .decide,
      provider: .claude,
      sourceClient: "Claude",
      question: resolvedQuestion,
      options: resolvedOptions,
      questions: structured,
      ts: ts
    )
    return TaskConvo(
      acceptance: resolve(agent.acceptance),
      thread: [turn],
      assignee: .claude
    )
  }

  private static func encodeConvo(_ convo: TaskConvo) -> String? {
    (try? JSONEncoder.taskConvo.encode(convo)).flatMap { String(data: $0, encoding: .utf8) }
  }

  static func resolvePlaceholders(_ text: String, baseDate: Date, calendar: Calendar) -> String {
    guard text.contains("{weekday") else { return text }
    let pattern = #"\{weekday([+-]\d+)?\}"#
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return text }
    let ns = text as NSString
    let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
    guard !matches.isEmpty else { return text }

    var result = text
    for match in matches.reversed() {
      let offset: Int
      if match.range(at: 1).location != NSNotFound {
        offset = Int(ns.substring(with: match.range(at: 1))) ?? 0
      } else {
        offset = 0
      }
      let target = calendar.date(byAdding: .day, value: offset, to: baseDate) ?? baseDate
      let weekday = calendar.component(.weekday, from: target)
      let name = (1...7).contains(weekday) ? englishWeekdays[weekday] : "Monday"
      if let range = Range(match.range, in: result) {
        result.replaceSubrange(range, with: name)
      }
    }
    return result
  }

  static func parseRecurrence(_ spec: String, anchorDate: Date, calendar: Calendar) -> Recurrence? {
    let lower = spec.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if lower.contains("{weekday") {
      let weekday = calendar.component(.weekday, from: anchorDate)
      return Recurrence(unit: .week, interval: 1, afterCompletion: false, weekdays: [weekday])
    }
    let wordsToNumbers: [String: Int] = [
      "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    ]
    let tokens = lower.split(separator: " ").map(String.init)
    guard tokens.first == "every", tokens.count >= 2 else { return nil }

    var interval = 1
    let unitToken: String
    if tokens.count >= 3 {
      if let n = Int(tokens[1]) ?? wordsToNumbers[tokens[1]] {
        interval = max(1, n)
        unitToken = tokens[2]
      } else {
        unitToken = tokens[1]
      }
    } else {
      unitToken = tokens[1]
    }

    switch unitToken {
    case "day", "days":
      return Recurrence(unit: .day, interval: interval, afterCompletion: false)
    case "week", "weeks":
      return Recurrence(unit: .week, interval: interval, afterCompletion: false)
    case "month", "months":
      return Recurrence(unit: .month, interval: interval, afterCompletion: false)
    case "year", "years":
      return Recurrence(unit: .year, interval: interval, afterCompletion: false)
    default:
      for (idx, name) in englishWeekdays.enumerated() where idx > 0 && unitToken == name.lowercased() {
        return Recurrence(unit: .week, interval: 1, afterCompletion: false, weekdays: [idx])
      }
      return nil
    }
  }

  private static func gregorianCalendar() -> Calendar {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone.current
    return cal
  }

  private static func parseDay(_ s: String, calendar: Calendar) -> Date? {
    let parts = s.prefix(10).split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    var comps = DateComponents()
    comps.year = parts[0]
    comps.month = parts[1]
    comps.day = parts[2]
    return calendar.date(from: comps)
  }

  private static func formatDay(_ date: Date, calendar: Calendar) -> String {
    let comps = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", comps.year ?? 2026, comps.month ?? 1, comps.day ?? 1)
  }
}
#endif
