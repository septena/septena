import Foundation
import Testing

/// The synced-settings blob must keep every key the registry syncs (#434):
/// a field without a `CodingKeys` case compiles and is dropped on encode.
@Suite struct SyncedSettingsTests {

  private static let samples: [String: BackendJSON] = [
    "welcomeName": .string("Sam"),
    "personalBrief": .string("Focus: ship Septena."),
    "telemetryLevel": .string("minimal"),
    "calendarHiddenTitles": .array([.string("Work")]),
    "rolledInDismissedOn": .string("2026-11-25"),
    "homeTimezone": .string("Europe/Amsterdam"),
    "agentsPaused": .bool(true),
    "agentIndexOptIn": .bool(true),
    "agentCommentNotifications": .string("every_comment"),
    "agentCommentNotificationsByAgent": .object(["Claude": .string("daily_digest")]),
    "tasksShowAging": .bool(false),
    "fadeSweptAt": .string("2026-11-22T09:00:00Z"),
    "fadeSweepDismissedOn": .string("2026-11-22"),
    "getStartedDismissed": .bool(true),
    "getStartedSteps": .array([.string("connectAI")]),
    "upsellsSeen": .array([.string("file_sync")]),
    "noticesSeen": .array([.string("fadeIntro")]),
    "onboardedAt": .string("2026-11-25T06:00:00Z"),
    "accentColor": .string("persimmon"),
    "canvasTexture": .string("topography"),
    "textureIntensity": .int(60),
    "textureMotion": .string("still"),
    "smartListOrder": .array([.string("today"), .string("upcoming")]),
    "smartListHidden": .array([.string("logbook")]),
    "smartListPlacement": .object(["logbook": .string("top")]),
    "listSort": .object(["today": .string("when")]),
    "companionShowInbox": .bool(false),
    "companionDayRing": .bool(true),
    "showReflectionStats": .bool(false),
  ]

  @Test(arguments: RegistrySettings.syncedKeys)
  func everySyncedKeySurvivesTheBlob(key: String) throws {
    let sample = try #require(Self.samples[key], "add a sample for \(key)")
    var settings = SeptenaSyncedSettings.empty
    #expect(SeptenaSyncedSettings.apply(key, sample, to: &settings))
    let blob = SeptenaSyncedSettings.encode(settings)
    let back = try JSONDecoder().decode(AppSettings.self, from: blob)
    #expect(SeptenaSyncedSettings.value(key, in: back).canonical == sample.canonical)
  }

  @Test func catchUpPullTriggersWhenSyncedKeysSignatureChanges() {
    #expect(SeptenaSyncedSettings.needsCatchUpPull(syncedSignature: nil))
    #expect(SeptenaSyncedSettings.needsCatchUpPull(syncedSignature: "welcomeName"))
    #expect(!SeptenaSyncedSettings.needsCatchUpPull(syncedSignature: SeptenaSyncedSettings.keysSignature))
  }

  @Test func backendJSONCanonicalEqualityMatchesCanonicalString() {
    let values: [BackendJSON] = [
      .null,
      .bool(true),
      .bool(false),
      .int(0),
      .int(1),
      .int(9_007_199_254_740_993),
      .double(-0.0),
      .double(1.0),
      .double(1.5),
      .double(.nan),
      .double(.infinity),
      .double(9_007_199_254_740_992.0),
      .string(""),
      .string("abc"),
      .array([.int(1), .string("a"), .object(["b": .double(2.0), "a": .bool(false)])]),
      .array([.double(1.0), .string("a"), .object(["a": .bool(false), "b": .int(2)])]),
      .object(["z": .null, "a": .int(1)]),
      .object(["a": .double(1.0), "z": .null]),
    ]
    for a in values {
      for b in values {
        #expect(a.isCanonicallyEqual(to: b) == (a.canonical == b.canonical))
      }
    }
  }
}
