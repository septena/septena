import Foundation

/// Waiting on a person (docs/REVIEW_SPEC.md §6, ADR 0053). The rules every
/// shell reads: when a task waits, how the row says so, and what Waiting On…
/// writes. The task's When date is the day to chase; there is no other field.
enum TaskWaiting {
  /// The longest name `waitingOn` holds (`registry/entities.json`).
  static let maxNameLength = 80

  /// True when `waitingOn` names someone.
  static func isWaiting(_ waitingOn: String?) -> Bool {
    !(waitingOn?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
  }

  /// The name as stored: trimmed, at most `maxNameLength` UTF-16 units (the
  /// backend counts as JavaScript does), nil when empty (an empty name clears
  /// the wait).
  static func normalizedName(_ raw: String?) -> String? {
    guard var name = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
          !name.isEmpty else { return nil }
    while name.utf16.count > maxNameLength { name.removeLast() }
    return name
  }

  /// Whole days from `since` to `today` (both `YYYY-MM-DD`), never negative.
  static func days(since: String?, today: String) -> Int? {
    guard let start = SeptenaDate.startOfDay(for: since ?? ""),
          let end = SeptenaDate.startOfDay(for: today) else { return nil }
    let days = Calendar.current.dateComponents([.day], from: start, to: end).day ?? 0
    return max(0, days)
  }

  /// "Waiting on Anna · 5 days", or "Waiting on Anna" on the first day and
  /// when the start day is unknown (as on Android and web). nil when the task
  /// does not wait.
  static func label(on waitingOn: String?, since: String?, today: String) -> String? {
    guard let name = normalizedName(waitingOn) else { return nil }
    let head = RegistryWaiting.label(name: name)
    guard let days = days(since: since, today: today), days > 0 else { return head }
    return [head, RegistryPrompts.waitingDaysPhrase(count: days)].joined(separator: " · ")
  }

  /// The check-back day Waiting On… offers for a new wait.
  static func defaultCheckBack(today: String) -> Date? {
    SeptenaDate.parse(SeptenaDate.offsetDays(RegistryWaiting.defaultCheckBackDays, from: today))
  }
}

extension ReviewGroup {
  /// The Review list's rows by group, each group sorted per docs/REVIEW_SPEC.md
  /// §1: FIFO oldest-first for Questions, Finished work, Waiting and Faded;
  /// newest activity first for Working, Queued, Stopped and Tracked. Ties keep
  /// the list's order. Both Apple shells read it.
  ///
  /// `answered` holds the tasks whose tapped answer waits in the undo window
  /// (docs/AGENT_QUESTIONS_SPEC.md §4). Such a task leaves Questions at once
  /// and shows under Queued, where the written answer puts it, so the tap
  /// reads as saved without waiting for the write.
  static func grouped(_ tasks: [SeptenaTask], answered: Set<String> = []) -> [ReviewGroup: [SeptenaTask]] {
    var byGroup: [ReviewGroup: [SeptenaTask]] = [:]
    for task in tasks {
      guard var group = task.reviewGroup else { continue }
      if group == .questions, answered.contains(task.id) { group = .queued }
      byGroup[group, default: []].append(task)
    }

    func providerTurnDate(_ task: SeptenaTask) -> Date? {
      task.conversation.thread.filter { $0.role == .provider }.max { $0.seq < $1.seq }?.ts
    }
    func sortByDate(_ rows: [SeptenaTask], ascending: Bool, date: (SeptenaTask) -> Date?) -> [SeptenaTask] {
      rows.enumerated().sorted { a, b in
        switch (date(a.element), date(b.element)) {
        case let (da?, db?) where da != db:
          return ascending ? da < db : da > db
        case (_?, nil): return true
        case (nil, _?): return false
        default: return a.offset < b.offset
        }
      }.map(\.element)
    }

    if let rows = byGroup[.questions] {
      byGroup[.questions] = sortByDate(rows, ascending: false, date: providerTurnDate)
    }
    if let rows = byGroup[.finished] {
      byGroup[.finished] = sortByDate(rows, ascending: false) { $0.conversation.endStateAt }
    }
    if let rows = byGroup[.failed] {
      byGroup[.failed] = sortByDate(rows, ascending: false) { AgentRuns.latestFailedRunSnapshot(for: $0.id)?.sortDate }
    }
    if let waiting = byGroup[.waiting] {
      byGroup[.waiting] = waiting.enumerated().sorted { a, b in
        // A wait with no start day sorts last; ties keep the list's order.
        let da = a.element.effectiveWaitingSince ?? "9999-12-31"
        let db = b.element.effectiveWaitingSince ?? "9999-12-31"
        return da == db ? a.offset < b.offset : da < db
      }.map(\.element)
    }
    for group in [ReviewGroup.working, .queued, .stopped] {
      if let rows = byGroup[group] {
        byGroup[group] = sortByDate(rows, ascending: false, date: providerTurnDate)
      }
    }
    if let rows = byGroup[.tracked] {
      byGroup[.tracked] = sortByDate(rows, ascending: false) { $0.conversation.endStateAt }
    }
    if let rows = byGroup[.faded] {
      byGroup[.faded] = sortByDate(rows, ascending: true) { $0.fadedAt }
    }
    return byGroup
  }

  /// The ordered Zone 1 ("Needs you") triage queue: Questions, Finished work,
  /// then Failed starts (docs/REVIEW_SPEC.md §2.2, #1914).
  static func needsYouQueue(_ tasks: [SeptenaTask]) -> [SeptenaTask] {
    let byGroup = grouped(tasks)
    return (byGroup[.questions] ?? []) + (byGroup[.finished] ?? []) + (byGroup[.failed] ?? [])
  }
}

/// What one Review row shows (docs/REVIEW_SPEC.md §2, "The Review row"): the
/// context line and the meta line's age, from `registry/surfaces.json`
/// `reviewRow`. Every group but Faded draws this row; the iOS row
/// (`ReviewTaskRow`) and the AppKit cell (`KitReviewTaskCell`) both read it.
struct ReviewRowContent: Equatable {
  let group: ReviewGroup
  /// The question, the hand-off note, "Waiting on Anna" or the agent's newest
  /// turn. Nil when there is no text.
  let context: String?
  /// "asked 4 hours ago"; nil when the group has no stamp to count from.
  let age: String?

  @MainActor
  init(task: SeptenaTask, group: ReviewGroup) {
    self.init(task: task, group: group, now: DayClock.appNow, today: DayClock.appToday)
  }

  init(task: SeptenaTask, group: ReviewGroup, now: Date, today: String) {
    self.group = group
    let convo = task.conversation
    // The agent's newest turn: the question it asks, or what it narrates.
    let newest = convo.thread.filter { $0.role == .provider }.max { $0.seq < $1.seq }
    func clean(_ s: String?) -> String? {
      let t = s?.trimmingCharacters(in: .whitespacesAndNewlines)
      return t?.isEmpty == false ? t : nil
    }
    var stamp: Date?
    switch group {
    case .questions:
      context = clean(newest?.question) ?? clean(newest?.note)
      stamp = newest?.ts
    case .finished:
      context = clean(convo.endStateNote) ?? RegistrySurfaces.agentPromptReviewFallback
      stamp = convo.endStateAt
    case .failed:
      let run = AgentRuns.latestFailedRunSnapshot(for: task.id)
      context = run?.reasonText
      stamp = run?.sortDate
    case .waiting:
      let name = TaskWaiting.normalizedName(task.waitingOn) ?? task.sharedWaitingTarget?.name
      context = name.map { RegistryWaiting.label(name: $0) }
      // A wait is a day, not a moment: "today", "yesterday", "5 days ago".
      if let days = TaskWaiting.days(since: task.effectiveWaitingSince, today: today) {
        age = RegistryReviewRow.age(group: group.rawValue, ago: Self.daysAgo(days))
      } else {
        age = nil
      }
      return
    case .working, .queued, .stopped:
      context = clean(newest?.note) ?? clean(newest?.question)
      stamp = newest?.ts
    case .tracked:
      // Same note and stamp as Finished: when the agent set the end state.
      context = clean(convo.endStateNote)
      stamp = convo.endStateAt
    case .faded:
      // Faded draws its own row (docs/REVIEW_SPEC.md §2).
      context = nil
      stamp = nil
    }
    age = stamp.flatMap { at in
      let ago = Self.ago(at, now: now)
      return ago.isEmpty ? nil : RegistryReviewRow.age(group: group.rawValue, ago: ago)
    }
  }

  /// The full relative time: "4 hours ago", never "4 hr." (#854).
  static func ago(_ date: Date, now: Date) -> String {
    let f = RelativeDateTimeFormatter()
    f.unitsStyle = .full
    f.dateTimeStyle = .named
    return f.localizedString(for: date, relativeTo: now)
  }

  /// Whole days as "today", "yesterday" or "5 days ago".
  static func daysAgo(_ days: Int) -> String {
    let f = RelativeDateTimeFormatter()
    f.unitsStyle = .full
    f.dateTimeStyle = .named
    return f.localizedString(from: DateComponents(day: -days))
  }

  /// The meta line: the list, then the age.
  static func meta(list: String?, age: String?) -> String? {
    let parts = [list, age].compactMap { $0 }.filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}
