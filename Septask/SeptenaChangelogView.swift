import SwiftUI

/// Settings ▸ About ▸ Version history: the updates inside the app, from the
/// same list as septena.app/changelog (`ChangelogFeed`).
struct SeptenaChangelogView: View {
  static let surfaceID = "open_changelog"

  @State private var updates: [ChangelogUpdate]?
  @State private var failed = false

  var body: some View {
    Group {
      if let updates {
        List {
          ForEach(days(updates), id: \.date) { day in
            Section(Self.title(forDay: day.date)) {
              ForEach(day.items) { update in
                VStack(alignment: .leading, spacing: 4) {
                  (Text(RegistrySettings.copy(Self.surfaceID, update.kind)).fontWeight(.semibold).foregroundStyle(.secondary)
                    + Text(" ") + Text(update.headline))
                  if let detail = update.detail {
                    Text(detail).font(.footnote).foregroundStyle(.secondary)
                  }
                }
                .padding(.vertical, 2)
              }
            }
          }
        }
      } else if failed {
        VStack(spacing: 12) {
          Text(RegistrySettings.copy(Self.surfaceID, "failed")).foregroundStyle(.secondary)
          Button(RegistrySettings.copy(Self.surfaceID, "retry")) { Task { await load() } }
        }
      } else {
        ProgressView(RegistrySettings.copy(Self.surfaceID, "loading"))
      }
    }
    .navigationTitle(RegistrySettings.copy(Self.surfaceID, "title"))
    #if os(iOS)
    .navigationBarTitleDisplayMode(.inline)
    #endif
    .task { if updates == nil { await load() } }
  }

  private func load() async {
    failed = false
    do { updates = try await ChangelogFeed.fetch() } catch { failed = true }
  }

  private func days(_ list: [ChangelogUpdate]) -> [(date: String, items: [ChangelogUpdate])] {
    var out: [(date: String, items: [ChangelogUpdate])] = []
    for update in list {
      if let last = out.last, last.date == update.date {
        out[out.count - 1].items.append(update)
      } else {
        out.append((update.date, [update]))
      }
    }
    return out
  }

  private static func title(forDay day: String) -> String {
    let parser = DateFormatter()
    parser.locale = Locale(identifier: "en_US_POSIX")
    parser.dateFormat = "yyyy-MM-dd"
    guard let date = parser.date(from: day) else { return day }
    return date.formatted(date: .long, time: .omitted)
  }
}
