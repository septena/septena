import Foundation

/// One-shot move of device-stored keys from their `septask` names to the
/// `septena` names (#1449). Used by every renamed key, so no call site
/// carries its own copy logic.
///
/// A plain key moves its value to the new name once, then the old key goes.
/// A value the new key already holds wins: the old one is only dropped.
/// AppKit autosave names move the three defaults AppKit derives from them
/// (`NSWindow Frame`, `NSSplitView Subview Frames`, `NSToolbar Configuration`),
/// including the suffixed variants AppKit writes for split views and scenes.
public enum StoredKeyMigration {
  /// One renamed `UserDefaults` key.
  public struct KeyRename: Sendable {
    public let old: String
    public let new: String
    public init(old: String, new: String) {
      self.old = old
      self.new = new
    }
  }

  /// One renamed AppKit autosave or identifier name.
  public struct AutosaveRename: Sendable {
    public let old: String
    public let new: String
    public init(old: String, new: String) {
      self.old = old
      self.new = new
    }
  }

  /// The defaults AppKit keeps per autosave name.
  static let autosavePrefixes = [
    "NSWindow Frame ",
    "NSSplitView Subview Frames ",
    "NSToolbar Configuration ",
  ]

  /// Moves the value of `old` to `new` once, then removes `old`.
  public static func move(from old: String, to new: String, in defaults: UserDefaults = .standard) {
    guard let value = defaults.object(forKey: old) else { return }
    if defaults.object(forKey: new) == nil { defaults.set(value, forKey: new) }
    defaults.removeObject(forKey: old)
  }

  /// Moves every key in `renames`.
  public static func move(_ renames: [KeyRename], in defaults: UserDefaults = .standard) {
    for rename in renames { move(from: rename.old, to: rename.new, in: defaults) }
  }

  /// Moves the AppKit defaults stored under an old autosave name to the new
  /// name. An old name that is a prefix of a longer one (`Name, Variant`) moves
  /// the longer one too, keeping its suffix.
  public static func moveAutosave(_ renames: [AutosaveRename], in defaults: UserDefaults = .standard) {
    let keys = Array(defaults.dictionaryRepresentation().keys)
    for rename in renames {
      for prefix in autosavePrefixes {
        let oldBase = prefix + rename.old
        for key in keys where key == oldBase || key.hasPrefix(oldBase + ",") || key.hasPrefix(oldBase + "-") {
          let suffix = String(key.dropFirst(oldBase.count))
          move(from: key, to: prefix + rename.new + suffix, in: defaults)
        }
      }
    }
  }
}

/// Every `septask` name the apps stored, and what each is called now.
/// `run()` is called once at launch, before any window or `@AppStorage` reads.
public enum StoredKeyRenames {
  public static let keys: [StoredKeyMigration.KeyRename] = [
    .init(old: "septaskKitLastDestination", new: "septenaKitLastDestination"),
    .init(old: "septaskKitSidebarHidden", new: "septenaKitSidebarHidden"),
    .init(old: "septaskKitDoHidSidebar", new: "septenaKitDoHidSidebar"),
    .init(old: "septaskKitCanGoBack", new: "septenaKitCanGoBack"),
    .init(old: "septaskKitCanGoForward", new: "septenaKitCanGoForward"),
    .init(old: "septask.launchMetrics.lastSummary", new: "septena.launchMetrics.lastSummary"),
    .init(old: "septask.legacyClaudeGatewayCleanup.v1", new: "septena.legacyClaudeGatewayCleanup.v1"),
    .init(old: "septask.apns.lastHexToken", new: "septena.apns.lastHexToken"),
    .init(old: "septask.apns.lastSandbox", new: "septena.apns.lastSandbox"),
    .init(old: "septask.apns.uploadedHexToken", new: "septena.apns.uploadedHexToken"),
    .init(old: "septask.syncedSettings.v1", new: "septena.syncedSettings.v1"),
    .init(old: "septask.syncedSettings.seeded", new: "septena.syncedSettings.seeded"),
    .init(old: "septena.septask.sidebarCollapsed", new: "septena.sidebarCollapsed"),
    .init(old: "septena.septask.inspectorVisible", new: "septena.inspectorVisible"),
  ]

  public static let autosaveNames: [StoredKeyMigration.AutosaveRename] = [
    .init(old: "SeptaskKitSplit", new: "SeptenaKitSplit"),
    .init(old: "SeptaskKitWindow", new: "SeptenaKitWindow"),
    .init(old: "SeptaskKitToolbar", new: "SeptenaKitToolbar"),
    .init(old: "septaskKit.do.float", new: "septenaKit.do.float"),
    .init(old: "SeptaskSupportWindow", new: "SeptenaSupportWindow"),
    .init(old: "septask-settings", new: "septena-settings"),
    .init(old: "septask-support", new: "septena-support"),
  ]

  /// Moves every renamed key. Idempotent: a second run finds no old key.
  public static func run(in defaults: UserDefaults = .standard) {
    StoredKeyMigration.move(keys, in: defaults)
    for rename in RegistrySettings.legacyStorageKeys {
      StoredKeyMigration.move(from: rename.old, to: rename.new, in: defaults)
    }
    StoredKeyMigration.moveAutosave(autosaveNames, in: defaults)
  }
}
