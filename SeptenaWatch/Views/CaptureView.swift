import SwiftUI

// Capture, dictation first. The + opens the system text input at once
// (dictation, Scribble or keyboard, the user's last choice); after it, one
// tap says where the task goes. Inbox is first and the default.

struct CaptureButton: View {
  let onTitle: (String) -> Void
  private var store: WatchStore { .shared }

  var body: some View {
    TextFieldLink(prompt: Text("New Task")) {
      Image(systemName: "plus")
        .foregroundStyle(store.accentInkColor)
    } onSubmit: { text in
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty { onTitle(trimmed) }
    }
    .buttonStyle(.glassProminent)
    .buttonBorderShape(.circle)
    .tint(store.accentColor)
    .accessibilityLabel("New Task")
  }
}

/// Quick Add from the watch control: the + first, then where the task goes.
/// The system text input opens only on a tap, so the sheet shows the + alone.
struct QuickAddSheet: View {
  let onDone: () -> Void
  @State private var title: String?

  var body: some View {
    if let title {
      WhenPicker(title: title) { when in
        WatchStore.shared.create(title: title, when: when)
        onDone()
      }
    } else {
      CaptureButton { title = $0 }
        .controlSize(.large)
    }
  }
}

struct WhenPicker: View {
  let title: String
  let onPick: (WatchOp.When) -> Void

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Text(title)
          .font(.headline)
          .lineLimit(4)
          .padding(.bottom, 2)
        let inbox = WatchRegistry.destination(.inbox)
        let today = WatchRegistry.destination(.today)
        choice(.inbox, inbox.title, inbox.sfSymbol)
          .handGestureShortcut(.primaryAction)
        choice(.today, today.title, today.sfSymbol)
        choice(.tomorrow, RegistrySurfaces.tomorrowLabel, WatchRegistry.symbol(.taskTomorrow))
      }
    }
    .navigationTitle("Add to")
  }

  private func choice(_ when: WatchOp.When, _ label: String, _ symbol: String) -> some View {
    let store = WatchStore.shared
    let isDefault = when == .inbox
    return Button { onPick(when) } label: {
      Label(label, systemImage: symbol)
        .foregroundStyle(isDefault ? store.accentInkColor : .primary)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .buttonStyle(.borderedProminent)
    .buttonBorderShape(.roundedRectangle(radius: 10))
    .tint(isDefault ? store.accentColor : Color.gray.opacity(0.3))
  }
}
