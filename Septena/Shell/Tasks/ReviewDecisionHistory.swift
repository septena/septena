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
  @State private var reopeningIds: Set<String> = []
  @State private var reopenedIds: Set<String> = []
  @State private var reopenError: String?

  private var autoVerifiedRows: [ReviewDecisionRecord] {
    rows.filter { $0.kind == "auto_verified" }
  }

  private var humanDecisionRows: [ReviewDecisionRecord] {
    rows.filter { $0.kind != "auto_verified" }
  }

  var body: some View {
    NavigationStack {
      List {
        if let reopenError {
          Text(reopenError).font(.caption).foregroundStyle(OverdueRed.color)
        }
        if !autoVerifiedRows.isEmpty {
          Section(RegistryReviewRow.historyAutoVerified) {
            ForEach(autoVerifiedRows, id: \.rev) { row in
              decisionRow(row)
            }
          }
        }
        if !humanDecisionRows.isEmpty {
          Section(RegistryReviewRow.historyTitle) {
            ForEach(humanDecisionRows, id: \.rev) { row in
              decisionRow(row)
            }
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

  @ViewBuilder
  private func decisionRow(_ row: ReviewDecisionRecord) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      if let open {
        Button {
          dismiss()
          open(row.id)
        } label: {
          summary(row).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      } else {
        summary(row)
      }
      if row.kind == "auto_verified" {
        if let receipt = row.receipt {
          receiptDetails(receipt)
        }
        reopenControls(row)
      }
    }
    .padding(.vertical, 2)
  }

  private func summary(_ row: ReviewDecisionRecord) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(String(row.at.prefix(10)) + " · " + row.title).font(.caption).foregroundStyle(.secondary)
      if row.request != row.title { Text(row.request) }
      Text(row.kind == "accepted" ? RegistryReviewRow.historyAccepted :
           row.kind == "returned" ? RegistryReviewRow.historyReturned :
           row.kind == "auto_verified" ? RegistryReviewRow.historyAutoVerified :
           row.outcome).fontWeight(.medium)
    }
  }

  private func receiptDetails(_ receipt: ReviewDecisionReceipt) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("\(RegistryReviewRow.historyReceiptProducer): \(receipt.producer)")
      Text("\(RegistryReviewRow.historyReceiptVerifier): \(receipt.verifier)")
      Text("\(RegistryReviewRow.historyReceiptCheck): \(receipt.check)")
      Text("\(RegistryReviewRow.historyReceiptEvidence): \(receipt.evidence)")
      Text("\(RegistryReviewRow.historyReceiptRollback): \(receipt.rollback)")
    }
    .font(.caption)
    .foregroundStyle(.secondary)
  }

  @ViewBuilder
  private func reopenControls(_ row: ReviewDecisionRecord) -> some View {
    let wasReopened = row.reopened == true || reopenedIds.contains(row.id)
    if wasReopened {
      Text(RegistryReviewRow.historyReopened)
        .font(.caption)
        .foregroundStyle(.secondary)
    } else if canReopen(row) {
      Button(RegistryReviewRow.historyReopen) {
        Task { await reopen(row) }
      }
      .buttonStyle(.bordered)
      .controlSize(.small)
      .disabled(reopeningIds.contains(row.id))
    } else {
      Text(RegistryReviewRow.historyReopenExpired)
        .font(.caption)
        .foregroundStyle(.secondary)
    }
  }

  private func canReopen(_ row: ReviewDecisionRecord) -> Bool {
    guard row.reopenable == true else { return false }
    guard let stamp = row.receipt?.verifiedAt ?? Optional(row.at),
          let verified = Self.parseISO(stamp) else { return true }
    let windowSeconds = Double(RegistryRules.autoVerifyReopenDays) * 86_400
    #if os(watchOS)
    let now = Date()
    #else
    let now = DayClock.appNow
    #endif
    return now.timeIntervalSince(verified) <= windowSeconds
  }

  private static func parseISO(_ s: String) -> Date? {
    let frac = ISO8601DateFormatter()
    frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = frac.date(from: s) { return d }
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    return plain.date(from: s)
  }

  private func reopen(_ row: ReviewDecisionRecord) async {
    guard !reopeningIds.contains(row.id) else { return }
    reopeningIds.insert(row.id)
    reopenError = nil
    defer { reopeningIds.remove(row.id) }
    do {
      #if os(watchOS)
      try await WatchAPI.shared.reopenTask(id: row.id)
      #else
      try await TaskBackendClient.shared.reopenTask(id: row.id)
      await TaskSyncEngine.shared.syncNow()
      #endif
      reopenedIds.insert(row.id)
    } catch {
      reopenError = error.localizedDescription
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
