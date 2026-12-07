import Foundation

/// The weekly diagnostics report retired on 2026-11-22 and usage data on
/// 2026-11-25 (#436). The community worker no longer has the telemetry
/// routes (#1196), so the app sends nothing. This type only clears what an
/// older build left behind: the opt-in flag, the install token, the last
/// period and a pending batch file.
@MainActor
public enum SeptenaDiagnosticsCoordinator {
    public static let enabledKey = "septena.diagnostics.enabled"

    /// What a build before the `septena` key names left behind.
    private static let legacyKeys = [
        "septask.diagnostics.enabled",
        "septask.diagnostics.lastSubmittedPeriod",
        "septask.diagnostics.installID",
    ]
    private static let lastSubmittedPeriodKey = "septena.diagnostics.lastSubmittedPeriod"
    private static let installIDKey = "septena.diagnostics.installID"
    private static let pendingFilename = "pending-weekly-diagnostics.json"

    /// Kept for the launch call sites. Any value clears the retired state:
    /// the report cannot be turned on again.
    public static func setEnabled(_: Bool) {
        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: enabledKey)
        defaults.removeObject(forKey: lastSubmittedPeriodKey)
        defaults.removeObject(forKey: installIDKey)
        for key in legacyKeys { defaults.removeObject(forKey: key) }
        guard let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return
        }
        let url = root.appendingPathComponent("Septask", isDirectory: true).appendingPathComponent(pendingFilename)
        try? FileManager.default.removeItem(at: url)
    }
}
