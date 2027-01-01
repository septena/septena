import SwiftUI

// Lists: the phone's sidebar, from the registry (`destinations.json`): the
// top lists in registry order (a `whenNonEmpty` list only with tasks),
// standalone projects, areas with their projects, the bottom lists, and Sync.

struct ListsView: View {
  private var store: WatchStore { .shared }

  var body: some View {
    let counts = store.structure?.counts
    let areas = store.structure?.areas ?? []
    let projects = store.structure?.projects ?? []
    let standaloneProjects = projects.filter { $0.area == nil }

    List {
      Section {
        ForEach(WatchRegistry.sidebar("top")) { destinationRow($0, counts: counts) }
      }

      if store.structure == nil, store.connection == .connected, !store.loadFailed {
        Section {
          HStack {
            Spacer()
            ProgressView()
            Spacer()
          }
          .listRowBackground(Color.clear)
        }
      }

      if !standaloneProjects.isEmpty {
        Section(RegistrySurfaces.projectsHeading) {
          ForEach(standaloneProjects) { project in
            NavigationLink(value: WatchRoute.project(project)) {
              ListCountRow(title: project.title, symbol: WatchRegistry.projectSymbol, count: project.count)
            }
          }
        }
      }

      ForEach(areas) { area in
        let areaProjects = projects.filter { $0.area == area.id }
        Section {
          NavigationLink(value: WatchRoute.area(area)) {
            ListCountRow(title: area.title, emoji: area.emoji, symbol: WatchRegistry.areaSymbol, count: area.count)
          }
          ForEach(areaProjects) { project in
            NavigationLink(value: WatchRoute.project(project)) {
              ListCountRow(title: project.title, symbol: WatchRegistry.projectSymbol, count: project.count)
            }
          }
        }
      }

      let bottom = WatchRegistry.sidebar("bottom")
      if !bottom.isEmpty {
        Section {
          ForEach(bottom) { destinationRow($0, counts: counts) }
        }
      }

      Section {
        NavigationLink(value: WatchRoute.status) {
          SyncFooter()
        }
        .buttonStyle(.plain)
      }
      .listRowBackground(Color.clear)
    }
    .navigationTitle(RegistryTaskChrome.listListsHeading)
    .task { await store.refreshStructure() }
  }

  private func count(_ id: RegistryDestinationID, _ counts: WatchListCounts?) -> Int {
    switch id {
    case .today: return counts?.today ?? store.todayRows.count
    case .review: return counts?.review ?? 0
    case .upcoming: return counts?.upcoming ?? 0
    case .repeating: return counts?.repeating ?? 0
    case .anytime: return counts?.anytime ?? 0
    case .starred: return counts?.starred ?? 0
    default: return 0
    }
  }

  @ViewBuilder
  private func destinationRow(_ d: RegistryDestination, counts: WatchListCounts?) -> some View {
    let n = count(d.id, counts)
    if d.visibility == "whenNonEmpty", n == 0 {
      EmptyView()
    } else if let route = WatchRegistry.route(for: d.id) {
      NavigationLink(value: route) { ListCountRow(title: d.title, symbol: d.sfSymbol, count: n) }
    }
  }
}

private struct ListCountRow: View {
  let title: String
  var emoji: String? = nil
  let symbol: String
  let count: Int

  var body: some View {
    HStack(spacing: 8) {
      if let emoji, !emoji.isEmpty {
        Text(emoji)
          .frame(width: 20, alignment: .center)
      } else {
        Image(systemName: symbol)
          .foregroundStyle(.secondary)
          .frame(width: 20, alignment: .center)
      }
      Text(title)
        .lineLimit(1)
      Spacer(minLength: 4)
      if count > 0 {
        Text("\(count)")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
    }
  }
}

struct UpcomingView: View {
  @State private var open: WatchTask?
  private var store: WatchStore { .shared }

  var body: some View {
    let rows = store.upcomingRows
    let today = store.todayDay
    let groups = Dictionary(grouping: rows) { $0.scheduled ?? $0.deadline ?? "" }
    let days = groups.keys.sorted()
    Group {
      if rows.isEmpty, store.upcoming != nil {
        EmptyList(.upcoming)
      } else if rows.isEmpty {
        LoadingList { await store.refreshNow(.upcoming) }
      } else {
        List {
          ForEach(days, id: \.self) { day in
            Section {
              ForEach(groups[day] ?? []) { task in
                LaterRow(task: task, today: today) { open = task }
              }
            } header: {
              Text(Self.title(day, today: today))
            }
          }
        }
      }
    }
    .navigationTitle(WatchRegistry.destination(.upcoming).title)
    .navigationDestination(item: $open) { TaskDetailView(task: $0, onToday: false) }
    .task { await store.refreshNow(.upcoming) }
  }

  static func title(_ ymd: String, today: String) -> String {
    guard let date = WatchDay.date(from: ymd), let now = WatchDay.date(from: today) else { return ymd }
    let days = Calendar.current.dateComponents([.day], from: now, to: date).day ?? 0
    if days == 1 { return RegistrySurfaces.tomorrowLabel }
    if days < 7 { return date.formatted(.dateTime.weekday(.wide)) }
    return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
  }
}

struct AnytimeView: View {
  @State private var open: WatchTask?
  private var store: WatchStore { .shared }

  var body: some View {
    let rows = store.anytimeRows
    Group {
      if rows.isEmpty, store.anytime != nil {
        EmptyList(.anytime)
      } else if rows.isEmpty {
        LoadingList { await store.refreshNow(.anytime) }
      } else {
        List {
          ForEach(rows) { task in
            LaterRow(task: task, today: store.todayDay) { open = task }
          }
        }
      }
    }
    .navigationTitle(WatchRegistry.destination(.anytime).title)
    .navigationDestination(item: $open) { TaskDetailView(task: $0, onToday: false) }
    .task { await store.refreshNow(.anytime) }
  }
}

struct RepeatingView: View {
  @State private var open: WatchTask?
  private var store: WatchStore { .shared }

  var body: some View {
    let rows = store.repeatingRows
    ZStack {
      if rows.isEmpty, store.repeating != nil {
        EmptyList(.repeating)
      } else if rows.isEmpty {
        LoadingList { await store.refreshNow(.repeating) }
      } else {
        List {
          ForEach(rows) { task in
            LaterRow(task: task, today: store.todayDay) { open = task }
          }
        }
      }
    }
    .navigationTitle(WatchRegistry.destination(.repeating).title)
    .navigationDestination(item: $open) { TaskDetailView(task: $0, onToday: false) }
    .task { await store.refreshNow(.repeating) }
  }
}

struct SmartView: View {
  let destination: RegistryDestination
  let view: WatchTaskList.View

  @State private var open: WatchTask?
  private var store: WatchStore { .shared }

  private var rows: [WatchTask] {
    switch view {
    case .review: return store.reviewRows
    case .starred: return store.starredRows
    default: return []
    }
  }

  private var loaded: Bool {
    switch view {
    case .review: return store.review != nil
    case .starred: return store.starred != nil
    default: return true
    }
  }

  var body: some View {
    ZStack {
      if rows.isEmpty, loaded {
        EmptyList(destination.id)
      } else if rows.isEmpty {
        LoadingList { await store.refreshNow(view) }
      } else {
        List {
          ForEach(rows) { task in
            if view == .review {
              Button { open = task } label: {
                VStack(alignment: .leading) {
                  if let failedRun = task.failedRun {
                    Text(task.title).lineLimit(3)
                    if let reason = failedRun.reasonText {
                      Text(reason).font(.caption).foregroundStyle(OverdueRed.color).lineLimit(3)
                    }
                  } else {
                    Text(task.question ?? task.reviewNote ?? task.title).lineLimit(4)
                    if task.question != nil || task.reviewNote != nil {
                      Text(task.title).font(.caption).foregroundStyle(.secondary)
                    }
                  }
                }
              }
            } else {
              LaterRow(task: task, today: store.todayDay) { open = task }
            }
          }
        }
      }
    }
    .navigationTitle(destination.title)
    .toolbar {
      if view == .review { ToolbarItem { ReviewHistoryButton(open: nil) } }
    }
    .navigationDestination(item: $open) { task in
      if view == .review { WatchDecision(task: task) }
      else { TaskDetailView(task: task, onToday: false) }
    }
    .task { await store.refreshNow(view) }
  }
}

struct LogbookView: View {
  private var store: WatchStore { .shared }

  var body: some View {
    let rows = store.logbookRows
    ZStack {
      if rows.isEmpty, store.logbook != nil {
        EmptyList(.logbook)
      } else if rows.isEmpty {
        LoadingList { await store.refreshNow(.completed) }
      } else {
        List {
          ForEach(rows) { task in
            VStack(alignment: .leading, spacing: 2) {
              Text(task.title)
                .font(.body)
                .lineLimit(3)
                .foregroundStyle(.secondary)
              if let container = task.container {
                Text(container)
                  .font(.footnote)
                  .foregroundStyle(.tertiary)
              }
            }
            .padding(.vertical, 2)
          }
        }
      }
    }
    .navigationTitle(WatchRegistry.destination(.logbook).title)
    .task { await store.refreshNow(.completed) }
  }
}

struct ContainerTasksView: View {
  let title: String
  let areaID: String?
  let projectID: String?

  @State private var open: WatchTask?
  private var store: WatchStore { .shared }

  private var key: String {
    projectID.map { "project:\($0)" } ?? areaID.map { "area:\($0)" } ?? ""
  }

  var body: some View {
    let rows = store.containerRows(key: key)
    let loaded = store.containers[key] != nil
    ZStack {
      if rows.isEmpty, loaded {
        EmptyList(symbol: projectID != nil ? WatchRegistry.projectSymbol : WatchRegistry.areaSymbol,
                  text: RegistryDestinations.GenericEmpty.title)
      } else if rows.isEmpty {
        LoadingList { await store.refreshContainer(area: areaID, project: projectID) }
      } else {
        List {
          ForEach(rows) { task in
            LaterRow(task: task, today: store.todayDay) { open = task }
          }
        }
      }
    }
    .navigationTitle(title)
    .navigationDestination(item: $open) { TaskDetailView(task: $0, onToday: false) }
    .task { await store.refreshContainer(area: areaID, project: projectID) }
  }
}

/// A row outside Today: same look, swipe left to bring it to Today.
private struct LaterRow: View {
  let task: WatchTask
  let today: String
  let onOpen: () -> Void
  private var store: WatchStore { .shared }

  var body: some View {
    TaskRowView(task: task, today: today, onComplete: { store.complete(task) }, onOpen: onOpen)
      .watchSwipes(task, onToday: false)
  }
}

/// An empty list that has not loaded yet: a spinner while the fetch runs, and
/// a way out when it fails or the watch is not connected.
struct LoadingList: View {
  let retry: () async -> Void
  private var store: WatchStore { .shared }

  var body: some View {
    if store.connection == .notConnected {
      NotConnectedView()
    } else if store.loadFailed {
      ScrollView {
        VStack(spacing: 8) {
          if store.offline {
            Label(RegistrySettings.copy("syncStatus", "offline"), systemImage: RegistryIcons.sfSymbol(for: "status.offline"))
          } else {
            Text(store.lastError ?? RegistryTaskChrome.watchBadResponse)
          }
          Button(RegistrySettings.copy("access_devices", "tryAgain")) { Task { await retry() } }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
      }
    } else {
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }
}

private struct EmptyList: View {
  let symbol: String
  let text: String

  init(symbol: String, text: String) {
    self.symbol = symbol
    self.text = text
  }

  /// The list's own empty state from the registry (`emptyState.title`).
  init(_ id: RegistryDestinationID) {
    let d = WatchRegistry.destination(id)
    self.init(symbol: d.sfSymbol, text: d.emptyTitle)
  }

  var body: some View {
    VStack(spacing: 8) {
      Image(systemName: symbol).font(.title2).foregroundStyle(.secondary)
      Text(text).font(.footnote).foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// Connection, last sync, waiting changes, the last error — everything
/// needed to tell what's wrong on the wrist without Xcode.
struct StatusView: View {
  @Bindable private var store = WatchStore.shared

  var body: some View {
    List {
      Section {
        LabeledContent(RegistryTaskChrome.watchIphoneLink, value: store.connection == .connected
          ? RegistryTaskChrome.watchConnected : RegistryTaskChrome.watchNotConnected)
        if let at = store.lastSyncedAt {
          LabeledContent(RegistryTaskChrome.watchUpdatedLabel, value: at.formatted(date: .omitted, time: .shortened))
        }
        LabeledContent(RegistryTaskChrome.watchWaitingLabel, value: "\(store.queue.count)")
        if store.offline { Label(RegistrySettings.copy("syncStatus", "offline"), systemImage: RegistryIcons.sfSymbol(for: "status.offline")).foregroundStyle(.orange) }
        if let error = store.lastError {
          Text(error).font(.footnote).foregroundStyle(OverdueRed.color)
        }
      }
      Section {
        Button {
          Task { await store.refreshNow(.today) }
        } label: {
          Label(store.isRefreshing ? RegistryDestinations.GenericEmpty.syncingTitle : RegistryTaskChrome.watchSyncNow, systemImage: RegistryIcons.sfSymbol(for: "action.repeat"))
        }
        .disabled(store.isRefreshing)
        if store.connection == .notConnected {
          Button {
            WatchPhoneLink.shared.requestSession(force: true)
          } label: {
            Label(RegistryTaskChrome.watchConnectToPhone, systemImage: RegistryIcons.sfSymbol(for: "plans.free"))
          }
        }
      }
      #if DEBUG
      Section(RegistryTaskChrome.watchDebugSection) {
        Toggle(RegistryTaskChrome.watchSampleData, isOn: $store.sampleMode)
      }
      #endif
      Section {
        Text(Self.version).font(.footnote).foregroundStyle(.secondary)
      }
    }
    .navigationTitle(RegistrySettings.section("sync", page: RegistrySettings.PageID.account)?.header ?? "")
  }

  private static var version: String {
    let info = Bundle.main.infoDictionary
    let v = info?["CFBundleShortVersionString"] as? String ?? "?"
    let b = info?["CFBundleVersion"] as? String ?? "?"
    return "Septena \(v) (\(b))"
  }
}

private struct WatchDecision: View {
  let task: WatchTask
  @Environment(\.dismiss) private var dismiss
  @State private var answers: [Int: WatchTask.Answer] = [:]
  @State private var busy = false
  @State private var failed = false
  @State private var errorMessage: String?

  private var response: [WatchTask.Answer] {
    task.prompts.indices.map { answers[$0] ?? .init() }
  }

  var body: some View {
    List {
      Text(task.title).font(.caption).foregroundStyle(.secondary)
      if let errorMessage { Text(errorMessage).foregroundStyle(OverdueRed.color) }
      else if failed { Text(RegistryPrompts.fixed[.changeNotSaved]?.title ?? "").foregroundStyle(OverdueRed.color) }
      if task.turnSeq != nil {
        ForEach(task.prompts.indices, id: \.self) { i in
          question(task.prompts[i], index: i)
        }
        Button(RegistrySurfaces.agentPromptSubmitTitle) { submit() }
          .disabled(response.isEmpty || !response.allSatisfy(\.ready))
      } else if let failedRun = task.failedRun {
        if let reason = failedRun.reasonText {
          Text(reason)
        }
        Button(RegistryAgentAccess.Runs.tryAgain) { retryRun(failedRun.id) }
      } else {
        if let note = task.reviewNote { Text(note) }
        if let notes = task.notes { Text(notes).font(.footnote) }
        Button(WatchRegistry.title(.taskAcceptReview)) { submit() }
        Button(WatchRegistry.title(.taskSendBackReview)) { submit(sendBack: true) }
      }
      if busy { ProgressView() }
    }
    .disabled(busy)
    .navigationTitle(WatchRegistry.destination(.review).title)
    .task(id: task.turnSeq) {
      if let sequence = task.turnSeq { try? await WatchAPI.shared.markRead(task.id, sequence: sequence) }
    }
  }

  @ViewBuilder private func question(_ prompt: WatchTask.Question, index: Int) -> some View {
    Text(prompt.question).font(.headline)
    ForEach(prompt.options, id: \.label) { option in
      let selected = answers[index]?.chosen.contains(option.label) == true
      Button {
        var labels = answers[index]?.chosen ?? []
        if selected { labels.removeAll { $0 == option.label } }
        else if prompt.multiSelect == true { labels.append(option.label) }
        else { labels = [option.label] }
        answers[index] = .init(chosen: labels)
      } label: {
        VStack(alignment: .leading) {
          HStack {
            if selected { Image(systemName: WatchRegistry.symbol(.taskToggleComplete)) }
            Text(option.label)
          }
          if option.recommended == true { Text(RegistrySurfaces.agentPromptRecommendedLabel).font(.caption) }
          if let detail = option.description { Text(detail).font(.caption).foregroundStyle(.secondary) }
        }
      }
      .accessibilityAddTraits(selected ? .isSelected : [])
    }
    if let other = RegistryPrompts.text[.conversationOther] {
      TextField(other.placeholder, text: Binding(
        get: { answers[index]?.otherText ?? "" },
        set: { answers[index] = .init(otherText: $0) }
      ))
    }
  }

  private func retryRun(_ runID: String) {
    guard !busy else { return }
    busy = true
    failed = false
    errorMessage = nil
    Task {
      do {
        if let refusal = try await WatchAPI.shared.retryAgentRun(taskID: task.id, runID: runID) {
          errorMessage = refusal
        } else {
          dismiss()
        }
      } catch { failed = true }
      await WatchStore.shared.refreshNow(.review)
      await WatchStore.shared.refreshStructure()
      busy = false
    }
  }

  private func submit(sendBack: Bool = false) {
    guard !busy else { return }
    busy = true
    failed = false
    Task {
      do {
        try await WatchAPI.shared.decide(task, answers: response, sendBack: sendBack)
        dismiss()
      } catch { failed = true }
      await WatchStore.shared.refreshNow(.review)
      await WatchStore.shared.refreshStructure()
      busy = false
    }
  }
}
