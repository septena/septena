import SwiftUI
import WatchKit

// Today: where the app opens (docs/WATCH.md §3). It sits on top of Lists, so
// the top-left control is the system back chevron to Lists. The Inbox section
// first, then the rest of Today, in the phone's order: one section per list
// when the phone groups Today by list, else one flat section. The circle completes;
// the row opens the task. Swipe right to complete, left for Tomorrow /
// Remove from Today.

enum WatchRoute: Hashable {
  case task(WatchTask, onToday: Bool)
  case today
  case review
  case upcoming
  case repeating
  case anytime
  case logbook
  case starred
  case area(WatchArea)
  case project(WatchProject)
  case status
}

struct TodayView: View {
  @Bindable private var store = WatchStore.shared
  /// Lists is the root and Today opens on top of it, so the top-left
  /// control is always the system back chevron, never a custom button.
  @State private var path: [WatchRoute] = [.today]
  @State private var captured: String?
  /// The Quick Add control opened the app (`TasksWidgetDeepLink.quickAdd`).
  @State private var quickAdd = false
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    NavigationStack(path: $path) {
      ListsView()
        .navigationDestination(for: WatchRoute.self) { route in
          switch route {
          case .today:
            content
              .navigationTitle(WatchRegistry.destination(.today).title)
              .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                  CaptureButton { captured = $0 }
                }
              }
          case .task(let task, let onToday): TaskDetailView(task: task, onToday: onToday)
          case .review: SmartView(destination: WatchRegistry.destination(.review), view: .review)
          case .upcoming: UpcomingView()
          case .repeating: RepeatingView()
          case .anytime: AnytimeView()
          case .logbook: LogbookView()
          case .starred: SmartView(destination: WatchRegistry.destination(.starred), view: .starred)
          case .area(let area): ContainerTasksView(title: area.title, areaID: area.id, projectID: nil)
          case .project(let project): ContainerTasksView(title: project.title, areaID: nil, projectID: project.id)
          case .status: StatusView()
          }
        }
    }
    .undoToast()
    .sheet(item: Binding(get: { captured.map(CapturedTitle.init) }, set: { captured = $0?.title })) { item in
      WhenPicker(title: item.title) { when in
        store.create(title: item.title, when: when)
        captured = nil
      }
    }
    .sheet(isPresented: $quickAdd) {
      QuickAddSheet { quickAdd = false }
    }
    // The watch controls (docs/WIDGETS_V2_SPEC.md §8.3): Quick Add and Today.
    .onOpenURL { url in
      switch TasksWidgetDeepLink.parse(url) {
      case .quickAdd:
        path = [.today]
        quickAdd = true
      case .list:
        path = [.today]
      default:
        break
      }
    }
    .task { await store.refreshNow(.today) }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { store.refresh(.today) }
    }
    .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged)) { _ in
      store.refresh(.today)
    }
  }

  @ViewBuilder
  private var content: some View {
    let rows = store.todayRows
    if rows.isEmpty, store.connection == .notConnected, !store.sampleMode {
      NotConnectedView()
    } else if rows.isEmpty, store.today == nil {
      LoadingList { await store.refreshNow(.today) }
    } else if rows.isEmpty {
      AllClearView()
    } else if store.todayGroupByList {
      grouped(rows)
    } else {
      let inbox = rows.filter(\.isInbox)
      let rest = rows.filter { !$0.isInbox }
      List {
        noticeSection
        if !inbox.isEmpty {
          Section {
            ForEach(inbox) { row($0) }
          } header: {
            SectionHeader(title: WatchRegistry.destination(.inbox).title, count: inbox.count)
          }
        }
        if !rest.isEmpty {
          Section {
            ForEach(rest) { row($0) }
          } header: {
            if !inbox.isEmpty {
              SectionHeader(title: WatchRegistry.destination(.today).title, count: rest.count)
            }
          }
        }
        Section {
          SyncFooter()
        }
        .listRowBackground(Color.clear)
      }
    }
  }

  /// Group Today by List is on (the phone's setting): Inbox with the loose
  /// rows, then one section per area and project (`TodayGroups`).
  private func grouped(_ rows: [WatchTask]) -> some View {
    let split = TodayGroups.split(rows, structure: store.structure)
    return List {
      noticeSection
      if !split.inbox.isEmpty {
        Section {
          ForEach(split.inbox) { row($0) }
        } header: {
          SectionHeader(title: WatchRegistry.destination(.inbox).title, count: split.inbox.count)
        }
      }
      ForEach(split.groups) { group in
        Section {
          ForEach(group.tasks) { row($0) }
        } header: {
          SectionHeader(title: group.emoji.map { "\($0) \(group.title)" } ?? group.title,
                        count: group.tasks.count)
        }
      }
      Section {
        SyncFooter()
      }
      .listRowBackground(Color.clear)
    }
  }

  @ViewBuilder
  private var noticeSection: some View {
    if store.notice != nil {
      Section { NoticeRow() }
    }
  }

  private func row(_ task: WatchTask) -> some View {
    TaskRowView(task: task, today: store.todayDay, inTodayList: true,
                onComplete: { store.complete(task) },
                onOpen: { path.append(.task(task, onToday: true)) })
      .watchSwipes(task, onToday: true)
  }
}

private struct CapturedTitle: Identifiable {
  let title: String
  var id: String { title }
}

struct SectionHeader: View {
  let title: String
  var count: Int? = nil

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 4) {
      Text(title)
      if let count { Text("\(count)").foregroundStyle(.secondary) }
    }
    .accessibilityElement(children: .combine)
  }
}

/// The refused change or the last error, above Today. A tap dismisses it.
struct NoticeRow: View {
  private var store: WatchStore { .shared }

  var body: some View {
    if let notice = store.notice {
      Button { store.dismissNotice() } label: {
        Text(notice)
          .font(.footnote)
          .foregroundStyle(OverdueRed.color)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
    }
  }
}

/// "Updated 10:42", plus "Offline" or the queue when either applies.
struct SyncFooter: View {
  private var store: WatchStore { .shared }

  var body: some View {
    VStack(spacing: 2) {
      if store.offline {
        Label("Offline", systemImage: "wifi.slash")
      } else if store.isRefreshing {
        Text("Syncing…")
      }
      if !store.queue.isEmpty {
        Text(String(localized: "\(store.queue.count) changes waiting"))
      }
      if let at = store.lastSyncedAt, !store.isRefreshing {
        Text("Updated \(at.formatted(date: .omitted, time: .shortened))")
      }
    }
    .font(.footnote)
    .foregroundStyle(.secondary)
    .frame(maxWidth: .infinity)
  }
}

struct AllClearView: View {
  var body: some View {
    ScrollView {
      VStack(spacing: 8) {
        Image(systemName: "checkmark.circle")
          .font(.system(size: 36, weight: .light))
          .foregroundStyle(.green)
        Text("All clear")
          .font(.headline)
        Text("Nothing left for today.")
          .font(.footnote)
          .foregroundStyle(.secondary)
        NoticeRow().multilineTextAlignment(.center)
        SyncFooter().padding(.top, 6)
      }
      .frame(maxWidth: .infinity)
      .padding(.top, 12)
    }
  }
}

struct NotConnectedView: View {
  /// When this binary was built, so a tester can tell an update landed.
  static var build: String {
    guard let url = Bundle.main.executableURL,
          let date = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
    else { return "" }
    return "Built \(date.formatted(date: .abbreviated, time: .shortened))"
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        Image(systemName: "iphone.and.arrow.forward")
          .font(.system(size: 30, weight: .light))
          .foregroundStyle(.secondary)
        Text("Open Septena on your iPhone to connect your watch.")
          .font(.footnote)
          .multilineTextAlignment(.center)
        Button("Try Again") {
          WatchPhoneLink.shared.requestSession(force: true)
          WatchStore.shared.refresh(.today)
        }
        if let asked = WatchPhoneLink.shared.lastAsked {
          Text(asked).font(.footnote).foregroundStyle(.secondary)
        }
        Text(Self.build).font(.footnote).foregroundStyle(.tertiary)
        #if DEBUG
        Button("Use Sample Data") { WatchStore.shared.sampleMode = true }
          .font(.footnote)
        #endif
      }
      .padding(.horizontal, 4)
    }
  }
}
