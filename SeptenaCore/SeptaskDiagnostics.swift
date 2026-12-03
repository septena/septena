import Foundation

/// The weekly diagnostics report retired on 2026-11-22 and usage data on
/// 2026-11-25 (#436). The community worker no longer has the telemetry
/// routes (#1196), so the app sends nothing. This type only clears what an
/// older build left behind: the opt-in flag, the install token, the last
/// period and a pending batch file.
@MainActor
public enum SeptaskDiagnosticsCoordinator {
    public static let enabledKey = "septask.diagnostics.enabled"

    private static let lastSubmittedPeriodKey = "septask.diagnostics.lastSubmittedPeriod"
    private static let installIDKey = "septask.diagnostics.installID"
    private static let pendingFilename = "pending-weekly-diagnostics.json"

    /// Kept for the launch call sites. Any value clears the retired state:
    /// the report cannot be turned on again.
    public static func setEnabled(_: Bool) {
        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: enabledKey)
        defaults.removeObject(forKey: lastSubmittedPeriodKey)
        defaults.removeObject(forKey: installIDKey)
        guard let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return
        }
        let url = root.appendingPathComponent("Septask", isDirectory: true).appendingPathComponent(pendingFilename)
        try? FileManager.default.removeItem(at: url)
    }
}
