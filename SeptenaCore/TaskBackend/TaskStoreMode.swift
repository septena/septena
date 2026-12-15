import Foundation

// The task-store cutover flag (docs/SEPTENA_BACKEND.md §7 "Cutover flag", §9
// phase 3). `cloudkit`: tasks, areas, projects and attachments sync through
// CKEngine as before. `backend`: they sync through `TaskSyncEngine` to
// api.septena.app, and CloudKit freezes those four record types.
//
// Septena is backend-only since 2026-11-19 (phase 4): in Septena `current` is
// always `.backend`, and Septena never starts CloudKit at all.
//
// Nothing stores the mode any more. It was once written to the shared
// app-group defaults so a second app on the same device (the retired life OS)
// could honor the freeze; that app no longer ships (#1611).

enum TaskStoreMode: String, Sendable {
  case cloudkit
  case backend

  static var current: TaskStoreMode {
    return .backend
  }

  /// The CloudKit record types the backend owns in `backend` mode.
  static let backendOwnedRecordTypes: Set<String> = [
    TaskCloudKitSchema.recordType,
    AreaCloudKitSchema.recordType,
    ProjectCloudKitSchema.recordType,
    TaskAttachmentCloudKitSchema.recordType,
  ]

  /// True for a record name of one of `backendOwnedRecordTypes`. Every other
  /// record type names its records `<prefix>:<id>`, except the settings
  /// singleton (`app`); task records use the bare task id. Used only where the
  /// record type is unknown (a queued CloudKit delete).
  static func isBackendOwnedRecordName(_ name: String) -> Bool {
    if name.hasPrefix("area:") || name.hasPrefix("project:")
      || name.hasPrefix(TaskAttachmentCloudKitSchema.prefix) { return true }
    if name == SettingsCloudKitSchema.singletonID { return false }
    return !name.contains(":")
  }
}
