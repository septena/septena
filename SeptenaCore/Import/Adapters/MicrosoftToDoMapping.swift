import Foundation

// The pure half of the Microsoft To Do adapter: what Graph returned in, an
// `ImportBundle` out (docs/MOVING_IN_SPEC.md §8). No network, no UI, so
// SeptenaCoreTests replays saved responses through it.

/// One list and its tasks, as Graph returned them.
struct MicrosoftToDoListRead: Sendable {
  var list: [String: ImportJSON]
  var tasks: [MicrosoftToDoTaskRead]
}

struct MicrosoftToDoTaskRead: Sendable {
  var task: [String: ImportJSON]
  var checklist: [[String: ImportJSON]] = []
  var linked: [[String: ImportJSON]] = []
}

enum MicrosoftToDoMapping {
  /// Builds the bundle from what Graph returned. Pure, so a saved response
  /// replays the same bundle.
  static func bundle(from lists: [MicrosoftToDoListRead], account: String? = nil, now: Date = Date()) -> ImportBundle {
    var projects: [ImportProject] = []
    var tasks: [ImportTask] = []
    var unsupported: [ImportUnsupported] = []
    var sharedLists = 0
    var attachments = 0
    var openTasks = 0
    var otherStatus = 0
    var unfitRepeats = 0
    var repeatEnds = 0
    var inexactReminders = 0

    for read in lists {
      guard let listID = read.list.msString("id") else { continue }
      let isDefault = read.list.msString("wellknownListName") == "defaultList"
      if read.list["isShared"]?.boolValue == true { sharedLists += 1 }
      if !isDefault {
        projects.append(ImportProject(sourceId: listID, title: read.list.msString("displayName") ?? "",
                                      position: Double(projects.count), original: read.list))
      }

      for (index, item) in read.tasks.enumerated() {
        let task = item.task
        guard let taskID = task.msString("id") else { continue }
        let completed = task.msString("status") == "completed"
        if !completed { openTasks += 1 }
        if ["waitingOnOthers", "deferred"].contains(task.msString("status") ?? "") { otherStatus += 1 }
        if task["hasAttachments"]?.boolValue == true { attachments += 1 }

        let due = dateTime(task["dueDateTime"])
        let start = dateTime(task["startDateTime"])

        var reminder: ImportReminder?
        if task["isReminderOn"]?.boolValue == true, let when = dateTime(task["reminderDateTime"])?.reminder {
          reminder = ImportReminder(fireAt: when.fireAt, mode: when.fixed ? .fixed : .floating)
          if !when.exact { inexactReminders += 1 }
        }

        var recurrence: ImportRecurrence?
        if let rule = task["recurrence"]?.objectValue, !completed {
          let pattern = rule["pattern"]?.objectValue ?? [:]
          let range = rule["range"]?.objectValue ?? [:]
          if let fit = MicrosoftToDoRepeatReader.read(
            type: pattern.msString("type"), interval: pattern["interval"]?.intValue,
            daysOfWeek: (pattern["daysOfWeek"]?.arrayValue ?? []).compactMap(\.stringValue),
            dayOfMonth: pattern["dayOfMonth"]?.intValue, month: pattern["month"]?.intValue,
            index: pattern.msString("index"), rangeType: range.msString("type"), anchor: due?.day ?? start?.day) {
            recurrence = importRecurrence(fit)
            if fit.hasEnd { repeatEnds += 1 }
          } else {
            unfitRepeats += 1
          }
        }

        let checklist = item.checklist
          .sorted { ($0.msString("createdDateTime") ?? "") < ($1.msString("createdDateTime") ?? "") }
          .compactMap { step -> ImportChecklistItem? in
            guard let title = step.msString("displayName"), !title.isEmpty else { return nil }
            return ImportChecklistItem(title: title, done: step["isChecked"]?.boolValue == true)
          }
        let refs = item.linked.compactMap(reference)
        let categories = (task["categories"]?.arrayValue ?? []).compactMap(\.stringValue).filter { !$0.isEmpty }

        var original = task
        if !item.checklist.isEmpty { original["checklistItems"] = .array(item.checklist.map(ImportJSON.object)) }
        if !item.linked.isEmpty { original["linkedResources"] = .array(item.linked.map(ImportJSON.object)) }

        let body = task["body"]?.objectValue
        tasks.append(ImportTask(
          sourceId: taskID,
          title: task.msString("title") ?? "",
          notes: body?.msString("content").flatMap { MicrosoftToDoGraph.plainText(content: $0, contentType: body?.msString("contentType")) },
          project: isDefault ? nil : listID,
          status: completed ? .done : .open,
          scheduled: start?.day,
          deadline: due?.day,
          completedAt: completed ? (dateTime(task["completedDateTime"])?.instant ?? parseDate(task.msString("lastModifiedDateTime"))) : nil,
          createdAt: parseDate(task.msString("createdDateTime")),
          position: Double(index),
          reminder: reminder,
          recurrence: recurrence,
          checklist: checklist.isEmpty ? nil : checklist,
          tags: categories.isEmpty ? nil : categories,
          starred: task.msString("importance") == "high" ? true : nil,
          refs: refs.isEmpty ? nil : refs,
          original: original))
      }
    }

    if !projects.isEmpty || !tasks.isEmpty {
      unsupported.append(ImportUnsupported(
        entity: "project", field: "listGroups", count: lists.count,
        note: "Microsoft does not give apps list groups. Lists import without their groups."))
      unsupported.append(ImportUnsupported(
        entity: "task", field: "order", count: tasks.count,
        note: "Microsoft does not give apps the order you set by hand. Tasks keep the order Microsoft returns them in."))
    }
    if openTasks > 0 {
      unsupported.append(ImportUnsupported(
        entity: "task", field: "myDay", count: openTasks,
        note: "Microsoft does not give apps My Day. Tasks you added to My Day come in without it."))
    }
    if sharedLists > 0 {
      unsupported.append(ImportUnsupported(
        entity: "project", field: "collaborators", count: sharedLists,
        note: "Members of shared lists and the people tasks are assigned to are not available."))
    }
    if attachments > 0 {
      unsupported.append(ImportUnsupported(
        entity: "task", field: "attachments", count: attachments, note: "Files stay in Microsoft To Do."))
    }
    if otherStatus > 0 {
      unsupported.append(ImportUnsupported(
        entity: "task", field: "status", count: otherStatus,
        note: "Tasks marked waiting on others or deferred import as open."))
    }
    if unfitRepeats > 0 {
      unsupported.append(ImportUnsupported(
        entity: "task", field: "recurrence", count: unfitRepeats,
        note: "Septena cannot hold these repeat rules. The tasks import once, without repeating. The rule stays in the import record."))
    }
    if repeatEnds > 0 {
      unsupported.append(ImportUnsupported(
        entity: "task", field: "recurrenceEnd", count: repeatEnds,
        note: "Septena repeats do not end. These repeats keep going."))
    }
    if inexactReminders > 0 {
      unsupported.append(ImportUnsupported(
        entity: "task", field: "reminderTimeZone", count: inexactReminders,
        note: "The time zone of these reminders is not known to Septena. They import at the same clock time."))
    }

    return ImportBundle(
      source: ImportBundleSource(app: MicrosoftToDoImportSource.id, adapter: "microsoft-graph-todo-v1@1", account: account, exportedAt: now), // septena-lint:allow vocab-task-not-todo — Microsoft product and API names
      projects: projects,
      tasks: tasks,
      unsupported: unsupported)
  }

  private static func dateTime(_ value: ImportJSON?) -> MicrosoftToDoDateTime? {
    guard let object = value?.objectValue, let text = object.msString("dateTime") else { return nil }
    return MicrosoftToDoDateTime(dateTime: text, timeZone: object.msString("timeZone") ?? "UTC")
  }

  /// A linked resource with a web address becomes a reference. One without
  /// stays in the task's original.
  private static func reference(_ resource: [String: ImportJSON]) -> ImportTaskRef? {
    guard let raw = resource.msString("webUrl"), let url = URL(string: raw),
          ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
    return ImportTaskRef(
      key: raw, role: nil,
      snapshot: TaskRefSnapshot(title: resource.msString("displayName"), subtitle: resource.msString("applicationName"),
                                url: raw, rawId: resource.msString("externalId")))
  }

  private static func importRecurrence(_ rule: MicrosoftToDoRepeat) -> ImportRecurrence {
    let unit: Recurrence.Unit = switch rule.unit {
    case .day: .day
    case .week: .week
    case .month: .month
    case .year: .year
    }
    return ImportRecurrence(
      unit: unit, interval: rule.interval, afterCompletion: false,
      weekdays: rule.weekdays, monthDay: rule.monthDay,
      ordinalWeekday: rule.ordinal.flatMap { o in
        rule.ordinalWeekday.map { RecurrenceOrdinalWeekday(ordinal: o, weekday: $0) }
      })
  }

  /// Graph writes up to seven fraction digits (`...51.1743795Z`). Three are
  /// enough, and `ISO8601DateFormatter` reads them reliably.
  static func parseDate(_ raw: String?) -> Date? {
    guard var text = raw, !text.isEmpty else { return nil }
    text = text.replacingOccurrences(of: "(\\.\\d{3})\\d+", with: "$1", options: .regularExpression)
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: text) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: text)
  }
}

extension Dictionary where Key == String, Value == ImportJSON {
  /// A string field. Graph ids and dates are strings.
  func msString(_ key: String) -> String? {
    if case .string(let v) = self[key] { v } else { nil }
  }
}
