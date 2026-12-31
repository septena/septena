import Foundation

/// Every source Septena knows about, built or not. The list, its order and
/// each status come from `registry/import-sources.json`, which the site reads
/// too. An available source with no adapter has its own screen (Reminders).
enum ImportSourceCatalog {
  static let adapters: [any ImportSource] = [
    ThingsImportSource(),
    TodoistImportSource(),
    MicrosoftToDoImportSource(),
  ]

  static var all: [ImportSourceDescriptor] {
    RegistryImportSources.all.map { row in
      ImportSourceDescriptor(row, coverage: adapter(id: row.id)?.coverage ?? [])
    }
  }

  static func descriptor(id: String) -> ImportSourceDescriptor? {
    RegistryImportSources.all.first { $0.id == id }.map {
      ImportSourceDescriptor($0, coverage: adapter(id: id)?.coverage ?? [])
    }
  }

  /// Whether a row opens its import screen: an available source, or a planned
  /// one whose adapter exists and opts in.
  static func opensFlow(_ source: ImportSourceDescriptor) -> Bool {
    source.state == .available || (source.state == .planned && adapter(id: source.id)?.opensWhilePlanned == true)
  }

  static func adapter(id: String) -> (any ImportSource)? {
    adapters.first { $0.id == id }
  }
}
