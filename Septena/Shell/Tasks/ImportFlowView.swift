import SwiftUI
import SwiftData
import UniformTypeIdentifiers

// The moving-in UI on the import engine (docs/MOVING_IN_SPEC.md §4, phase I1):
// source picker from `ImportSourceCatalog`, preview from `ImportPlanner`,
// apply with progress through `ImportApplier`, and the batch list from
// `ImportLedger` with Undo per batch. Every source runs the same flow; only
// the file help text knows a source by id.

// MARK: - Source picker

/// The "Move from another app" rows: every catalog source, built or planned.
struct ImportSourcesSection: View {
  private static let section = RegistrySettings.section("move_in", page: RegistrySettings.PageID.dataImport)

  var body: some View {
    Section {
      ForEach(ImportSourceCatalog.all) { source in
        if ImportSourceCatalog.opensFlow(source) {
          NavigationLink {
            // A library on this device keeps its own screen: its items wait in
            // the Inbox instead of going through the engine.
            if source.inputKind == .localLibrary {
              RemindersInboxDetail()
            } else {
              ImportFlowView(sourceID: source.id)
            }
          } label: {
            Label {
              VStack(alignment: .leading, spacing: 2) {
                Text(source.displayName)
                if source.state == .planned {
                  Text(RegistrySettings.copy("import_sources", "betaLabel"))
                    .font(.septenaCaption)
                    .foregroundStyle(.secondary)
                } else if let detail = source.detail {
                  Text(detail)
                    .font(.septenaCaption)
                    .foregroundStyle(.secondary)
                }
              }
            } icon: {
              Image(systemName: RegistryIcons.sfSymbol(for: "settings.import"))
            }
          }
        } else {
          LabeledContent {
            Text(ImportCopy.plannedLabel(source))
              .foregroundStyle(.secondary)
          } label: {
            Label(source.displayName, systemImage: RegistryIcons.sfSymbol(for: "import.planned"))
              .foregroundStyle(.secondary)
          }
        }
      }
      NavigationLink {
        ImportBatchListView()
      } label: {
        Label(RegistrySettings.copy("import_sources", "pastImports"), systemImage: RegistryIcons.sfSymbol(for: "action.history"))
      }
    } header: {
      Text(Self.section?.header ?? "")
    } footer: {
      if let footer = Self.section?.footer { Text(footer) }
    }
  }
}

// MARK: - One source: pick, preview, apply

struct ImportFlowView: View {
  let sourceID: String

  @Environment(\.modelContext) private var modelContext
  @Environment(TaskMutator.self) private var taskMutator
  @Environment(AreasMutator.self) private var areasMutator
  @Environment(ProjectsMutator.self) private var projectsMutator

  @State private var options = ImportOptions()
  @State private var bundle: ImportBundle?
  @State private var existing: ImportExisting?
  @State private var plan: ImportPlan?
  @State private var result: ImportLedgerBatch?
  @State private var readError: String?
  @State private var planError: String?
  @State private var applyError: String?
  @State private var isReading = false
  @State private var isApplying = false
  @State private var progress: Double = 0
  @State private var showFileImporter = false
  @State private var pickedName: String?
  /// An `account` source's token. Kept only in this view's state: never
  /// stored, never logged, gone when the screen closes.
  @State private var token = ""

  private var descriptor: ImportSourceDescriptor? {
    ImportSourceCatalog.descriptor(id: sourceID)
  }

  private var displayName: String { descriptor?.displayName ?? sourceID }

  var body: some View {
    Form {
      if let result {
        ImportResultSection(batch: result)
      } else if let plan {
        previewSections(plan)
      } else {
        if sourceID == MicrosoftToDoImportSource.id {
          microsoftSection
        } else if descriptor?.inputKind == .account {
          tokenSection
        } else {
          pickSection
        }
        if let planError {
          Section { Text(planError).foregroundStyle(OverdueRed.color).font(.callout) }
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle(RegistrySettings.importSourcesImportFrom(source: displayName))
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .fileImporter(
      isPresented: $showFileImporter,
      allowedContentTypes: Self.fileTypes,
      allowsMultipleSelection: false
    ) { picked in
      switch picked {
      case .success(let urls):
        guard let url = urls.first else { return }
        Task { await read(url) }
      case .failure(let error):
        readError = error.localizedDescription
      }
    }
    .onChange(of: options) { _, _ in replan() }
    .disabled(isApplying || isReading)
  }

  // MARK: Pick

  private var pickSection: some View {
    Section {
      Button {
        showFileImporter = true
      } label: {
        Label(RegistrySettings.importSourcesChooseSourceFile(source: displayName), systemImage: RegistryIcons.sfSymbol(for: "import.choose_file"))
      }
      if isReading {
        ProgressView(RegistrySettings.importSourcesReadingSource(source: pickedName ?? displayName))
      } else if let pickedName {
        Text(pickedName).font(.callout).foregroundStyle(.secondary)
      }
      if let readError {
        Text(readError).foregroundStyle(OverdueRed.color).font(.callout)
      }
    } header: {
      Text(RegistrySettings.copy("import_sources", "fileHeader"))
    } footer: {
      fileHelp
    }
  }

  /// An `account` source: the user pastes a read token from the source's
  /// settings. Todoist is the one account source today (#100).
  private var tokenSection: some View {
    Section {
      SecureField(RegistrySettings.importSourcesTokenField(source: displayName), text: $token)
        .textContentType(.password)
        #if os(iOS)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        #endif
        .onSubmit { Task { await readAccount() } }
      Button {
        Task { await readAccount() }
      } label: {
        Label(RegistrySettings.importSourcesReadAccount(source: displayName), systemImage: RegistryIcons.sfSymbol(for: "import.read_account"))
      }
      .disabled(token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      if isReading {
        ProgressView(RegistrySettings.importSourcesReadingSource(source: displayName))
      }
      if let readError {
        Text(readError).foregroundStyle(OverdueRed.color).font(.callout)
      }
    } header: {
      Text(RegistrySettings.copy("import_sources", "accountHeader"))
    } footer: {
      accountHelp
    }
  }

  /// Microsoft To Do: sign in with Microsoft instead of pasting a token.
  private var microsoftSection: some View {
    Section {
      if MicrosoftToDoConfig.isConfigured {
        Button {
          Task { await readMicrosoft() }
        } label: {
          Label(RegistrySettings.copy("import_sources", "microsoftSignIn"), systemImage: RegistryIcons.sfSymbol(for: "import.account_sign_in"))
        }
      } else {
        Text(RegistrySettings.copy("import_sources", "microsoftNotConfigured"))
          .foregroundStyle(.secondary)
      }
      if isReading {
        ProgressView(RegistrySettings.importSourcesReadingSource(source: displayName))
      }
      if let readError {
        Text(readError).foregroundStyle(OverdueRed.color).font(.callout)
      }
    } header: {
      Text(RegistrySettings.copy("import_sources", "microsoftAccountHeader"))
    } footer: {
      Text(RegistrySettings.copy("import_sources", "microsoftHelp"))
    }
  }

  @ViewBuilder
  private var accountHelp: some View {
    if sourceID == TodoistImportSource.id {
      VStack(alignment: .leading, spacing: 8) {
        Text(RegistrySettings.copy("import_sources", "todoistTokenHelp"))
        Link(RegistrySettings.copy("import_sources", "todoistTokenLink"), destination: TodoistImportSource.tokenSettingsURL)
      }
    }
  }

  @ViewBuilder
  private var fileHelp: some View {
    if sourceID == ThingsImportSource.id {
      VStack(alignment: .leading, spacing: 8) {
        Text(RegistrySettings.copy("import_sources", "thingsFileHelp"))
        Link(RegistrySettings.copy("import_sources", "thingsExportLink"), destination: ThingsImportSource.exportHelpURL)
        #if os(iOS)
        Text(RegistrySettings.copy("import_sources", "thingsFileHelpIOS"))
          .padding(.top, 4)
        #else
        Text(RegistrySettings.copy("import_sources", "thingsFileHelpMac"))
          .padding(.top, 4)
        #endif
      }
    }
  }

  // MARK: Preview

  @ViewBuilder
  private func previewSections(_ plan: ImportPlan) -> some View {
    ImportReportSections(report: plan.report, descriptor: descriptor)
    optionsSection
    applySection(plan)
  }

  private var optionsSection: some View {
    Section {
      Toggle(RegistrySettings.copy("import_sources", "optionIncludeCompleted"), isOn: $options.includeCompleted)
      Toggle(RegistrySettings.copy("import_sources", "optionIncludeCancelled"), isOn: $options.includeCancelled)
      Toggle(RegistrySettings.copy("import_sources", "optionIncludeTrashed"), isOn: $options.includeTrashed)
      Toggle(RegistrySettings.copy("import_sources", "mergeMatchingTitles"), isOn: $options.mergeMatchingTitles)
      Toggle(RegistrySettings.copy("import_sources", "reimportDeleted"), isOn: $options.reimportDeleted)
    } header: {
      Text(RegistrySettings.copy("import_sources", "optionsHeader"))
    } footer: {
      Text(RegistrySettings.copy("import_sources", "optionsFooter"))
    }
  }

  @ViewBuilder
  private func applySection(_ plan: ImportPlan) -> some View {
    if let applyError {
      Section { Text(applyError).foregroundStyle(OverdueRed.color).font(.callout) }
    }
    Section {
      if isApplying {
        ProgressView(value: progress) { Text(RegistrySettings.copy("import_sources", "importing")) }
      } else {
        let count = plan.report.tasksToCreate
        Button {
          Task { await apply(plan) }
        } label: {
          Text(count == 1 ? RegistrySettings.copy("import_sources", "importButtonOne") : RegistrySettings.importSourcesImportButtonCount(count: count))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .disabled(!Self.hasWork(plan))

        if descriptor?.inputKind == .account {
          Button(RegistrySettings.copy("import_sources", "startOver")) { reset() }
        } else {
          Button(RegistrySettings.copy("import_sources", "chooseDifferentFile")) {
            reset()
            showFileImporter = true
          }
        }
      }
    }
  }

  private static func hasWork(_ plan: ImportPlan) -> Bool {
    !plan.areas.filter { $0.action == .create }.isEmpty
      || !plan.projects.filter { $0.action == .create }.isEmpty
      || !plan.headings.isEmpty || !plan.tasks.isEmpty
  }

  // MARK: Actions

  private func readAccount() async {
    guard let adapter = ImportSourceCatalog.adapter(id: sourceID), !isReading else { return }
    readError = nil
    planError = nil
    isReading = true
    defer { isReading = false }
    do {
      bundle = try await adapter.read(ImportReadRequest(token: token))
      token = ""
      existing = ImportApplier.existing(context: modelContext)
      replan()
    } catch {
      readError = error.localizedDescription
      bundle = nil
      plan = nil
    }
  }

  /// Signs in to Microsoft, reads To Do with the access token, and drops it.
  private func readMicrosoft() async {
    guard let adapter = ImportSourceCatalog.adapter(id: sourceID), !isReading else { return }
    readError = nil
    planError = nil
    isReading = true
    defer { isReading = false }
    do {
      let accessToken = try await MicrosoftToDoSignIn.accessToken()
      bundle = try await adapter.read(ImportReadRequest(token: accessToken))
      existing = ImportApplier.existing(context: modelContext)
      replan()
    } catch MicrosoftToDoSignInError.cancelled {
      return
    } catch {
      readError = error.localizedDescription
      bundle = nil
      plan = nil
    }
  }

  private func read(_ url: URL) async {
    guard let adapter = ImportSourceCatalog.adapter(id: sourceID) else { return }
    readError = nil
    planError = nil
    pickedName = url.lastPathComponent
    isReading = true
    let accessed = url.startAccessingSecurityScopedResource()
    defer {
      if accessed { url.stopAccessingSecurityScopedResource() }
      isReading = false
    }
    do {
      bundle = try await adapter.read(ImportReadRequest(fileURL: url))
      existing = ImportApplier.existing(context: modelContext)
      replan()
    } catch {
      readError = error.localizedDescription
      bundle = nil
      plan = nil
    }
  }

  private func replan() {
    guard let bundle, let existing else { return }
    do {
      plan = try ImportPlanner.plan(bundle: bundle, existing: existing, options: options)
      planError = nil
    } catch {
      plan = nil
      planError = error.localizedDescription
    }
  }

  private func apply(_ plan: ImportPlan) async {
    applyError = nil
    isApplying = true
    progress = 0
    await SeptenaServices.shared.start()
    do {
      result = try await ImportApplier.apply(
        plan: plan,
        context: modelContext,
        taskMutator: taskMutator,
        areasMutator: areasMutator,
        projectsMutator: projectsMutator
      ) { value in
        progress = value
      }
      TaskNotices.completeStep(.importTasks)
    } catch {
      // A partial batch is in the ledger; running the import again resumes it.
      applyError = error.localizedDescription
      existing = ImportApplier.existing(context: modelContext)
      replan()
    }
    isApplying = false
  }

  private func reset() {
    bundle = nil
    existing = nil
    plan = nil
    result = nil
    readError = nil
    planError = nil
    applyError = nil
    pickedName = nil
  }

  private static var fileTypes: [UTType] {
    var types: [UTType] = [.data, .folder]
    for ext in ["sqlite", "sqlite3", "thingsdatabase"] {
      if let type = UTType(filenameExtension: ext) { types.append(type) }
    }
    return types
  }
}

// MARK: - Preview report

/// Counts, field dispositions, dangling references and losses for one plan.
struct ImportReportSections: View {
  let report: ImportReport
  let descriptor: ImportSourceDescriptor?

  private var unsupportedCoverage: [ImportCoverage] {
    descriptor?.coverage.filter { $0.disposition == .unsupported } ?? []
  }

  var body: some View {
    Section(RegistrySettings.copy("import_sources", "whatComesIn")) {
      ForEach(ImportEntity.allCases, id: \.self) { entity in
        if let counts = report.counts[entity], counts.inSource > 0 {
          VStack(alignment: .leading, spacing: 2) {
            Text(ImportCopy.entityName(entity))
            Text(ImportCopy.countsLine(counts))
              .font(.callout)
              .foregroundStyle(.secondary)
          }
        }
      }
      if report.danglingReferences > 0 {
        Text(report.danglingReferences == 1
             ? RegistrySettings.copy("import_sources", "danglingOne")
             : RegistrySettings.importSourcesDanglingMany(count: report.danglingReferences))
          .font(.callout)
          .foregroundStyle(.secondary)
      }
    }

    if !report.fields.isEmpty {
      Section(RegistrySettings.copy("import_sources", "fieldsHeader")) {
        ForEach(report.fields, id: \.field) { field in
          VStack(alignment: .leading, spacing: 2) {
            LabeledContent(ImportCopy.fieldName(field.field)) {
              Text("\(ImportCopy.dispositionName(field.disposition)), \(field.count)")
            }
            if let note = field.note {
              Text(note).font(.callout).foregroundStyle(.secondary)
            }
          }
        }
      }
    }

    if !report.adapterUnsupported.isEmpty || !unsupportedCoverage.isEmpty {
      Section {
        ForEach(Array(report.adapterUnsupported.enumerated()), id: \.offset) { _, loss in
          LabeledContent(loss.note ?? "\(loss.entity) \(loss.field)") {
            Text("\(loss.count)")
          }
        }
        ForEach(unsupportedCoverage, id: \.field) { item in
          VStack(alignment: .leading, spacing: 2) {
            Text(ImportCopy.fieldName(item.field))
            if let note = item.note {
              Text(note).font(.callout).foregroundStyle(.secondary)
            }
          }
        }
      } header: {
        Text(RegistrySettings.copy("import_sources", "notImportedHeader"))
      }
    }
  }
}

// MARK: - Apply result

/// Planned against written counts for a finished (or stopped) batch.
struct ImportResultSection: View {
  let batch: ImportLedgerBatch

  var body: some View {
    Section {
      ForEach(ImportEntity.allCases, id: \.self) { entity in
        let planned = batch.report.counts[entity].map { $0.create + $0.merge } ?? 0
        let items = batch.items.filter { $0.entity == entity }
        let created = items.filter { $0.action == .create }.count
        let merged = items.filter { $0.action == .merge }.count
        if planned > 0 || !items.isEmpty {
          LabeledContent(ImportCopy.entityName(entity)) {
            Text(ImportCopy.resultLine(created: created, merged: merged, planned: planned))
          }
        }
      }
      if let error = batch.lastError {
        Text(error).foregroundStyle(OverdueRed.color).font(.callout)
      }
    } header: {
      Text(batch.state == .partial
           ? RegistrySettings.copy("import_sources", "importStoppedEarly")
           : RegistrySettings.copy("import_sources", "importComplete"))
    } footer: {
      Text(batch.state == .partial
           ? RegistrySettings.copy("import_sources", "importStoppedFooter")
           : RegistrySettings.copy("import_sources", "importCompleteFooter"))
    }
  }
}

// MARK: - Past imports

struct ImportBatchListView: View {
  @Environment(\.modelContext) private var modelContext
  @Environment(TaskMutator.self) private var taskMutator
  @Environment(AreasMutator.self) private var areasMutator
  @Environment(ProjectsMutator.self) private var projectsMutator

  @State private var batches: [ImportLedgerBatch] = []
  @State private var loaded = false
  @State private var undoResults: [String: ImportUndoResult] = [:]
  @State private var confirming: ImportLedgerBatch?
  @State private var undoingID: String?
  @State private var undoError: String?
  /// Per batch: what a fill would change now. Absent or empty: no button.
  @State private var fillPreviews: [String: ImportFillRecord] = [:]
  @State private var fillingID: String?

  var body: some View {
    Form {
      if let undoError {
        Section { Text(undoError).foregroundStyle(OverdueRed.color).font(.callout) }
      }
      if loaded, batches.isEmpty {
        Section { Text(RegistrySettings.copy("import_sources", "noPastImports")).foregroundStyle(.secondary) }
      }
      ForEach(batches) { batch in
        Section { batchRow(batch) }
      }
    }
    .formStyle(.grouped)
    .navigationTitle(RegistrySettings.copy("import_sources", "pastImports"))
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { await reload() }
    .confirmationDialog(
      RegistrySettings.copy("import_sources", "undoConfirmTitle"),
      isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
      presenting: confirming
    ) { batch in
      Button(RegistrySettings.copy("import_sources", "undoImport"), role: .destructive) {
        Task { await undo(batch) }
      }
    } message: { _ in
      Text(RegistrySettings.copy("import_sources", "undoConfirmBody"))
    }
  }

  @ViewBuilder
  private func batchRow(_ batch: ImportLedgerBatch) -> some View {
    let name = ImportSourceCatalog.descriptor(id: batch.source.app)?.displayName ?? batch.source.app
    VStack(alignment: .leading, spacing: 4) {
      Text(name).font(.headline)
      if batch.isLegacy {
        Text(RegistrySettings.copy("import_sources", "legacyBatchNote"))
          .font(.callout).foregroundStyle(.secondary)
      } else {
        Text(batch.startedAt, format: .dateTime.day().month().year().hour().minute())
          .font(.callout).foregroundStyle(.secondary)
        Text(ImportCopy.batchCounts(batch)).font(.callout)
      }
      if let state = ImportCopy.stateLine(batch, undoResult: undoResults[batch.id]) {
        Text(state).font(.callout).foregroundStyle(.secondary)
      }
      if let fill = batch.fills?.last {
        Text(ImportCopy.fillLine(fill)).font(.callout).foregroundStyle(.secondary)
      }
    }
    if let preview = fillPreviews[batch.id], !preview.isEmpty, undoingID == nil {
      if fillingID == batch.id {
        ProgressView()
      } else {
        Button(RegistrySettings.copy("import_sources", "fillIn")) { fill(batch) }
          .disabled(fillingID != nil)
      }
    }
    if !batch.isLegacy, batch.state != .undone {
      if undoingID == batch.id {
        ProgressView()
      } else {
        Button(RegistrySettings.copy("import_sources", "undoImport"), role: .destructive) { confirming = batch }
          .disabled(undoingID != nil)
      }
    }
  }

  private func reload() async {
    ImportLegacyThingsLineage.migrateIfNeeded(context: modelContext)
    // Batches hold the whole bundle; decode them off the main actor.
    batches = await Task.detached(priority: .userInitiated) { ImportLedger.all() }.value
    fillPreviews = Dictionary(uniqueKeysWithValues: batches.map {
      ($0.id, ImportApplier.fillPreview(batch: $0, context: modelContext))
    })
    loaded = true
  }

  private func fill(_ batch: ImportLedgerBatch) {
    undoError = nil
    fillingID = batch.id
    do {
      _ = try ImportApplier.fillMapped(batchID: batch.id, context: modelContext, taskMutator: taskMutator)
    } catch {
      undoError = error.localizedDescription
    }
    fillingID = nil
    Task { await reload() }
  }

  private func undo(_ batch: ImportLedgerBatch) async {
    undoError = nil
    undoingID = batch.id
    await SeptenaServices.shared.start()
    do {
      undoResults[batch.id] = try await ImportApplier.undo(
        batchID: batch.id, context: modelContext, taskMutator: taskMutator,
        areasMutator: areasMutator, projectsMutator: projectsMutator)
    } catch {
      undoError = error.localizedDescription
    }
    undoingID = nil
    await reload()
  }
}

// MARK: - Copy

/// Labels for engine values. The engine keeps raw field keys; the UI names them.
enum ImportCopy {
  static func plannedLabel(_ source: ImportSourceDescriptor) -> String {
    if let issue = source.issue { return RegistrySettings.importSourcesPlannedIssue(issue: "\(issue)") }
    return RegistrySettings.copy("import_sources", "planned")
  }

  static func entityName(_ entity: ImportEntity) -> String {
    switch entity {
    case .area: RegistrySettings.copy("import_sources", "entityArea")
    case .project: RegistrySettings.copy("import_sources", "entityProject")
    case .heading: RegistrySettings.copy("import_sources", "entityHeading")
    case .task: RegistrySettings.copy("import_sources", "entityTask")
    }
  }

  static func countsLine(_ c: ImportEntityCounts) -> String {
    var parts: [String] = []
    if c.create > 0 { parts.append(RegistrySettings.importSourcesCountNew(count: c.create)) }
    if c.merge > 0 { parts.append(RegistrySettings.importSourcesCountMatched(count: c.merge)) }
    if c.alreadyImported > 0 { parts.append(RegistrySettings.importSourcesCountAlreadyImported(count: c.alreadyImported)) }
    if c.filtered > 0 { parts.append(RegistrySettings.importSourcesCountFiltered(count: c.filtered)) }
    return parts.isEmpty ? RegistrySettings.copy("import_sources", "nothingToAdd") : parts.joined(separator: ", ")
  }

  static func resultLine(created: Int, merged: Int, planned: Int) -> String {
    merged > 0
      ? RegistrySettings.importSourcesResultCreatedMerged(created: "\(created)", merged: "\(merged)", planned: "\(planned)")
      : RegistrySettings.importSourcesResultCreated(created: "\(created)", planned: "\(planned)")
  }

  static func batchCounts(_ batch: ImportLedgerBatch) -> String {
    let tasks = batch.items.filter { $0.entity == .task && $0.action == .create }.count
    let containers = batch.items.filter { ($0.entity == .area || $0.entity == .project) && $0.action == .create }.count
    return RegistrySettings.importSourcesBatchSummary(tasks: "\(tasks)", containers: "\(containers)")
  }

  static func stateLine(_ batch: ImportLedgerBatch, undoResult: ImportUndoResult?) -> String? {
    switch batch.state {
    case .applying, .partial:
      return RegistrySettings.copy("import_sources", "statePartial")
    case .applied:
      return nil
    case .undone:
      if let r = undoResult {
        let kept = r.keptEdited + r.keptNonEmpty
        return kept > 0
          ? RegistrySettings.importSourcesUndoDoneKept(deleted: "\(r.deleted)", kept: "\(kept)")
          : RegistrySettings.importSourcesUndoDone(deleted: "\(r.deleted)")
      }
      let kept = batch.keptOnUndo?.count ?? 0
      return kept > 0
        ? RegistrySettings.importSourcesUndoSummaryKept(kept: "\(kept)")
        : RegistrySettings.copy("import_sources", "undoSummary")
    }
  }

  static func fillLine(_ fill: ImportFillRecord) -> String {
    var parts: [String] = []
    if fill.checklists > 0 { parts.append(RegistrySettings.importSourcesFillChecklists(count: fill.checklists)) }
    if fill.tags > 0 { parts.append(RegistrySettings.importSourcesFillTags(count: fill.tags)) }
    if fill.stars > 0 { parts.append(RegistrySettings.importSourcesFillStars(count: fill.stars)) }
    return RegistrySettings.importSourcesFillSummary(parts: parts.joined(separator: ", "))
  }

  static func dispositionName(_ d: ImportFieldDisposition) -> String {
    switch d {
    case .mapped: RegistrySettings.copy("import_sources", "dispositionMapped")
    case .transformed: RegistrySettings.copy("import_sources", "dispositionTransformed")
    case .preserved: RegistrySettings.copy("import_sources", "dispositionPreserved")
    case .unsupported: RegistrySettings.copy("import_sources", "dispositionUnsupported")
    }
  }

  static func fieldName(_ field: String) -> String {
    switch field {
    case "checklist": RegistrySettings.copy("import_sources", "fieldChecklist")
    case "tags": RegistrySettings.copy("import_sources", "fieldTags")
    case "starred": RegistrySettings.copy("import_sources", "fieldStarred")
    case "sourceURL", "refs": RegistrySettings.copy("import_sources", "fieldLinks")
    case "completedAt": RegistrySettings.copy("import_sources", "fieldCompletedAt")
    case "reminder": RegistrySettings.copy("import_sources", "fieldReminder")
    case "recurrence": RegistrySettings.copy("import_sources", "fieldRecurrence")
    case "someday": RegistrySettings.copy("import_sources", "fieldSomeday")
    case "reminderTime": RegistrySettings.copy("import_sources", "fieldReminderTime")
    case "repeating": RegistrySettings.copy("import_sources", "fieldRepeating")
    case "trashedAreasProjects": RegistrySettings.copy("import_sources", "fieldTrashedAreasProjects")
    case "completedTasks": RegistrySettings.copy("import_sources", "fieldCompletedTasks")
    case "duration": RegistrySettings.copy("import_sources", "fieldDuration")
    case "assignee": RegistrySettings.copy("import_sources", "fieldAssignee")
    case "inboxSections": RegistrySettings.copy("import_sources", "fieldInboxSections")
    default: field
    }
  }
}
