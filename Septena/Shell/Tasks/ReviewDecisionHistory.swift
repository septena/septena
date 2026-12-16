import SwiftUI

struct ReviewHistoryButton: View {
  let open: ((String) -> Void)?
  @State private var presented = false

  var body: some View {
    Button { presented = true } label: {
      Label(RegistryReviewRow.historyTitle, systemImage: RegistryIcons.sfSymbol(for: "action.history"))
    }
    .sheet(isPresented: $presented) { ReviewDecisionHistory(open: open) }
  }
}

struct ReviewDecisionHistory: View {
  let open: ((String) -> Void)?
  @Environment(\.dismiss) private var dismiss
  @State private var rows: [ReviewDecisionRecord] = []
  @State private var loading = false
  @State private var more = true
  @State private var failed = false

  var body: some View {
    NavigationStack {
      List {
        ForEach(rows, id: \.rev) { row in
          if let open {
            Button {
              dismiss()
              open(row.id)
            } label: { summary(row) }
          } else {
            summary(row)
          }
        }
        if loading { ProgressView() }
        else if failed { Button(RegistryReviewRow.historyRetry) { Task { await load() } } }
        else if more { Button(RegistryReviewRow.historyMore) { Task { await load() } } }
        else if rows.isEmpty { Text(RegistryReviewRow.historyEmpty) }
      }
      .navigationTitle(RegistryReviewRow.historyTitle)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(RegistryReviewRow.historyDone) { dismiss() } }
      }
    }
    .task { if rows.isEmpty { await load() } }
  }

  private func summary(_ row: ReviewDecisionRecord) -> some View {
    VStack(alignment: .leading) {
      Text(String(row.at.prefix(10)) + " · " + row.title).font(.caption).foregroundStyle(.secondary)
      if row.request != row.title { Text(row.request) }
      Text(row.kind == "accepted" ? RegistryReviewRow.historyAccepted :
           row.kind == "returned" ? RegistryReviewRow.historyReturned : row.outcome).fontWeight(.medium)
    }
  }

  private func load() async {
    guard !loading else { return }
    loading = true
    failed = false
    defer { loading = false }
    do {
      #if os(watchOS)
      let page = try await WatchAPI.shared.decisionHistory(before: rows.last?.rev)
      #else
      let page = try await TaskBackendClient.shared.decisionHistory(before: rows.last?.rev)
      #endif
      rows += page
      more = page.count == 50
    } catch { failed = true }
  }
}
