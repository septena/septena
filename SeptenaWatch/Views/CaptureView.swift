import SwiftUI

// Capture, dictation first. The + opens the system text input at once
// (dictation, Scribble or keyboard, the user's last choice); the task goes
// straight to the Inbox when the input closes.

struct CaptureButton: View {
  let onTitle: (String) -> Void
  private var store: WatchStore { .shared }

  var body: some View {
    TextFieldLink(prompt: Text(RegistryActions.titles[.appNewTask] ?? "")) {
      Image(systemName: RegistryIcons.sfSymbol(for: "action.add"))
        .foregroundStyle(store.accentInkColor)
    } onSubmit: { text in
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty { onTitle(trimmed) }
    }
    .buttonStyle(.glassProminent)
    .buttonBorderShape(.circle)
    .tint(store.accentColor)
    .accessibilityLabel(RegistryActions.titles[.appNewTask] ?? "")
  }
}

/// Quick Add from the watch control. The system text input opens only on a
/// tap, so the sheet shows the + alone, and closes once the task is saved.
struct QuickAddSheet: View {
  let onDone: () -> Void

  var body: some View {
    CaptureButton { title in
      // `create` plays the success haptic, for this sheet and the + on Today.
      WatchStore.shared.create(title: title, when: .inbox)
      onDone()
    }
    .controlSize(.large)
  }
}
