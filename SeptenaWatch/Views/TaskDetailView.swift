import SwiftUI

// The task, read in full, with its actions. Complete is the big button and
// answers the double-tap gesture; Cancel is last, the one destructive act.

struct TaskDetailView: View {
  let task: WatchTask
  /// False when opened from Upcoming / Anytime: offers "Today" instead of
  /// "Remove from Today".
  let onToday: Bool

  @Environment(\.dismiss) private var dismiss
  @State private var confirmCancel = false
  private var store: WatchStore { .shared }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) {
        Text(task.title)
          .font(.headline)
          .fixedSize(horizontal: false, vertical: true)

        facts

        if let notes = task.notes, !notes.isEmpty {
          Text(notes)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
        }

        Button {
          act { store.complete(task) }
        } label: {
          Label(WatchRegistry.title(.taskToggleComplete, "shortTitle"), systemImage: WatchRegistry.symbol(.taskToggleComplete))
            .foregroundStyle(store.accentInkColor)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.roundedRectangle(radius: 10))
        .tint(store.accentColor)
        .handGestureShortcut(.primaryAction)
        .padding(.top, 4)

        let tomorrow = (WatchRegistry.title(.taskTomorrow), WatchRegistry.symbol(.taskTomorrow))
        if onToday {
          action(tomorrow.0, tomorrow.1) { store.tomorrow(task) }
          action(WatchRegistry.title(.taskToggleToday, "removeTitle"), RegistryIcons.sfSymbol(for: "action.today_remove")) { store.removeFromToday(task) }
        } else {
          action(WatchRegistry.title(.taskToggleToday, "shortTitle"), WatchRegistry.symbol(.taskToggleToday)) { store.moveToToday(task) }
          action(tomorrow.0, tomorrow.1) { store.tomorrow(task) }
        }

        Button(role: .destructive) { confirmCancel = true } label: {
          Label(WatchRegistry.title(.taskCancel), systemImage: WatchRegistry.symbol(.taskCancel))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .buttonBorderShape(.roundedRectangle(radius: 10))
        .tint(OverdueRed.color)
        .padding(.top, 6)
      }
      .padding(.horizontal, 2)
    }
    .navigationTitle(task.container ?? RegistryTaskChrome.a11yTask)
    .navigationBarTitleDisplayMode(.inline)
    .confirmationDialog(RegistryTaskChrome.watchCancelTaskConfirm, isPresented: $confirmCancel, titleVisibility: .visible) {
      Button(WatchRegistry.title(.taskCancel), role: .destructive) { act { store.cancel(task) } }
      Button(WatchRegistry.title(.taskKeepFaded), role: .cancel) {}
    }
  }

  @ViewBuilder
  private var facts: some View {
    let today = store.todayDay
    VStack(alignment: .leading, spacing: 3) {
      switch task.due(today: today) {
      case .overdue:
        fact("flag.fill", "Due \(TaskMetaLine.short(task.deadline ?? ""))", OverdueRed.color)
      case .dueToday:
        fact(RegistryIcons.sfSymbol(for: "action.deadline_filled"), RegistryTaskChrome.watchDueToday, OverdueRed.color)
      case .none:
        if let d = task.deadline { fact("flag", "Due \(TaskMetaLine.short(d))", .secondary) }
      }
      if let s = task.scheduled, s > today {
        fact("calendar", TaskMetaLine.short(s), .secondary)
      }
      if let t = task.startTime { fact("clock", t, .secondary) }
      if task.isRepeating { fact(RegistryIcons.sfSymbol(for: "action.repeat"), RegistryTaskChrome.a11yRepeats, .secondary) }
      if let total = task.checklistCount, total > 0 {
        fact("checklist", "\(task.checklistDoneCount ?? 0) of \(total) steps", .secondary)
      }
    }
    .font(.footnote)
  }

  private func fact(_ symbol: String, _ text: String, _ color: Color) -> some View {
    Label(text, systemImage: symbol).foregroundStyle(color)
  }

  private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
    Button { act(run) } label: {
      Label(title, systemImage: symbol)
        .foregroundStyle(.primary)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .buttonStyle(.bordered)
    .buttonBorderShape(.roundedRectangle(radius: 10))
    .tint(.gray)
  }

  /// Back to the list first, so the change (and its Undo) plays there.
  private func act(_ run: @escaping () -> Void) {
    dismiss()
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(250))
      run()
    }
  }
}
