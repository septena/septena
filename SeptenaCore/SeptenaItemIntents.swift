#if !WIDGET_EXTENSION
import AppIntents
import Foundation

// Actions on one item (docs/SPOTLIGHT_SPEC.md §4). The three open intents are
// what a system search result runs. The rest write through the mutators.

// MARK: - Open

public struct OpenTaskIntent: OpenIntent {
  public static var title: LocalizedStringResource = "Open Task"
  public static var openAppWhenRun: Bool = true

  @Parameter(title: "Task")
  public var target: SeptenaTaskEntity

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    await SeptenaServices.shared.start()
    _ = try liveTask(target.id)
    SeptenaDeepLinkRouter.routeFromIntent(.openTask(taskID: target.id))
    return .result()
  }
}

public struct OpenProjectIntent: OpenIntent {
  public static var title: LocalizedStringResource = "Open Project"
  public static var openAppWhenRun: Bool = true

  @Parameter(title: "Project")
  public var target: SeptenaProjectEntity

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    await SeptenaServices.shared.start()
    SeptenaDeepLinkRouter.routeFromIntent(.openProject(id: target.id))
    return .result()
  }
}

public struct OpenAreaIntent: OpenIntent {
  public static var title: LocalizedStringResource = "Open Area"
  public static var openAppWhenRun: Bool = true

  @Parameter(title: "Area")
  public var target: SeptenaAreaEntity

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    await SeptenaServices.shared.start()
    SeptenaDeepLinkRouter.routeFromIntent(.openArea(id: target.id))
    return .result()
  }
}

// MARK: - Change

public struct MoveTaskToTodayIntent: AppIntent {
  public static var title: LocalizedStringResource = "Move Task to Today"
  public static var description = IntentDescription("Puts a task on Today.")

  @Parameter(title: "Task", requestValueDialog: "Which task?")
  public var task: SeptenaTaskEntity

  public static var parameterSummary: some ParameterSummary {
    Summary("Move \(\.$task) to Today")
  }

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult & ProvidesDialog {
    await SeptenaServices.shared.start()
    let current = try liveTask(task.id)
    SeptenaServices.shared.taskMutator.apply(.putOnToday, to: current.id)
    await publishChange()
    return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogOnToday(title: current.title))"))
  }
}

public struct ScheduleTaskIntent: AppIntent {
  public static var title: LocalizedStringResource = "Schedule Task"
  public static var description = IntentDescription("Plans a task for a day.")

  @Parameter(title: "Task", requestValueDialog: "Which task?")
  public var task: SeptenaTaskEntity

  @Parameter(title: "Date", requestValueDialog: "For which day?")
  public var date: Date

  public static var parameterSummary: some ParameterSummary {
    Summary("Schedule \(\.$task) for \(\.$date)")
  }

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult & ProvidesDialog {
    await SeptenaServices.shared.start()
    let current = try liveTask(task.id)
    SeptenaServices.shared.taskMutator.apply(.scheduleFor(date), to: current.id)
    await publishChange()
    let day = date.formatted(date: .abbreviated, time: .omitted)
    return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogScheduledFor(title: current.title, date: day))"))
  }
}

public struct MoveTaskIntent: AppIntent {
  public static var title: LocalizedStringResource = "Move Task to Project"
  public static var description = IntentDescription("Files a task in a project.")

  @Parameter(title: "Task", requestValueDialog: "Which task?")
  public var task: SeptenaTaskEntity

  @Parameter(title: "Project", requestValueDialog: "To which project?")
  public var project: SeptenaProjectEntity

  public static var parameterSummary: some ParameterSummary {
    Summary("Move \(\.$task) to \(\.$project)")
  }

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult & ProvidesDialog {
    await SeptenaServices.shared.start()
    let current = try liveTask(task.id)
    SeptenaServices.shared.taskMutator.moveToList(ids: [current.id], area: nil, project: project.id)
    await publishChange()
    return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogMovedToProject(title: current.title, project: project.title))"))
  }
}

public struct AddChecklistStepIntent: AppIntent {
  public static var title: LocalizedStringResource = "Add Checklist Step"
  public static var description = IntentDescription("Adds a step to a task's checklist.")

  @Parameter(title: "Step", requestValueDialog: "What's the step?")
  public var step: String

  @Parameter(title: "Task", requestValueDialog: "To which task?")
  public var task: SeptenaTaskEntity

  public static var parameterSummary: some ParameterSummary {
    Summary("Add \(\.$step) to \(\.$task)")
  }

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult & ProvidesDialog {
    await SeptenaServices.shared.start()
    let current = try liveTask(task.id)
    let title = TaskTitleText.singleLine(step).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { throw SeptenaIntentError.emptyTitle }
    guard SeptenaServices.shared.taskMutator.addChecklistItem(taskID: current.id, title: title) != nil
    else { throw SeptenaIntentError.notSaved }
    await publishChange()
    return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogAddedChecklistStep(title: current.title))"))
  }
}

// MARK: - Do

public struct StartDoIntent: AppIntent {
  public static var title: LocalizedStringResource = "Do Task"
  public static var description = IntentDescription("Starts a Do for a task.")
  public static var openAppWhenRun: Bool = true

  @Parameter(title: "Task", requestValueDialog: "Which task?")
  public var task: SeptenaTaskEntity

  public static var parameterSummary: some ParameterSummary {
    Summary("Do \(\.$task)")
  }

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult & ProvidesDialog {
    await SeptenaServices.shared.start()
    let current = try liveTask(task.id)
    DoStore.shared.begin(taskID: current.id)
    await publishChange()
    guard DoStore.shared.isDoing(current.id) else { throw SeptenaIntentError.notSaved }
    return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogDoing(title: current.title))"))
  }
}

public struct StopDoIntent: AppIntent {
  public static var title: LocalizedStringResource = "Stop Doing"
  public static var description = IntentDescription("Stops the open Do for now.")

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult & ProvidesDialog {
    await SeptenaServices.shared.start()
    guard let current = DoStore.shared.current else {
      return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogNoDoOpen)"))
    }
    DoStore.shared.stop(sessionID: current.sessionID)
    await publishChange()
    return .result(dialog: IntentDialog("\(RegistryAppIntents.dialogStopped)"))
  }
}

// MARK: - Shared

@MainActor
private func liveTask(_ id: String) throws -> SeptenaTask {
  let context = LocalStore.shared.container.mainContext
  guard let task = LocalCache.liveTasks(ids: [id], in: context).first else {
    throw SeptenaIntentError.taskNotFound
  }
  return task
}

@MainActor
private func publishChange() async {
  TasksWidgetSnapshotPublisher.shared.publishNow()
  await TaskSyncEngine.shared.flushForBackgroundIntent()
}
#endif
