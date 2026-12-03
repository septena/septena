import Foundation

/// One update of the version history, as `septena.app/changelog.json` lists it.
/// The site builds that file from the same updates as `septena.app/changelog`
/// (`changelog/updates/`), so the app and the page show the same list.
public struct ChangelogUpdate: Codable, Identifiable, Equatable, Sendable {
  public let id: String
  /// `YYYY-MM-DD`.
  public let date: String
  /// `new`, `improved`, `fixed` or `removed`.
  public let kind: String
  public let headline: String
  public let detail: String?
}

public enum ChangelogFeed {
  /// `settings.json` `changelogURL` plus `.json`.
  public static var feedURL: URL {
    URL(string: RegistrySettings.changelogURL.absoluteString + ".json")!
  }

  /// The updates, newest first (the file's own order).
  public static func fetch() async throws -> [ChangelogUpdate] {
    let (data, response) = try await URLSession.shared.data(from: feedURL)
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
      throw URLError(.badServerResponse)
    }
    return try JSONDecoder().decode([ChangelogUpdate].self, from: data)
  }
}
