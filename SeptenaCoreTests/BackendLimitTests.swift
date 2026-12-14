import Foundation
import Testing

/// Verifies typed HTTP 402 `{ error, limit, upsell, message }` decoding,
/// classification, upsell resolution, and poll-only fallback policy for
/// issue #264 (`docs/SYNC_SUBSCRIPTION_SPEC.md` §6.3, §6.4 findings 5 & 8).
@Suite struct BackendLimitTests {

  @Test func oldDeviceLimitCodeIsNoLongerAPlanLimit() {
    // No plan limits devices (ADR 0091 §1): an old device refusal is an
    // unknown code, shown with the server's message, never a device notice.
    let json = """
      {"error":"device_not_syncing","limit":"devices","upsell":null,"message":"Try again."}
      """
    let decoded = BackendLimitError.decode(from: Data(json.utf8))
    #expect(decoded.kind == .other("device_not_syncing"))
    #expect(decoded.resolvedUpsellID == nil)
    #expect(decoded.userMessage == "Try again.")
  }

  @Test func sharingRefusalsOfferPlus() {
    // Every plan shares (ADR 0091): a sharing refusal is the people limit, and Plus answers it (ADR 0093).
    for error in ["share_people_full", "shares_not_in_plan"] {
      let json = """
        {"error":"\(error)","limit":"sharePeople","upsell":"share_people_full","message":null}
        """
      let decoded = BackendLimitError.decode(from: Data(json.utf8))
      #expect(decoded.kind == .sharePeopleFull)
      #expect(decoded.upsellNote?.id == "share_people_full")
      #expect(decoded.upsellNote?.plan == "plus")
    }
  }

  @Test func decodesLiveSyncNotInPlan402WithNullUpsellAndMessage() {
    let json = """
      {
        "error": "live_sync_not_in_plan",
        "limit": "liveSync",
        "upsell": null,
        "message": null
      }
      """
    let decoded = BackendLimitError.decode(from: Data(json.utf8))
    #expect(decoded.error == "live_sync_not_in_plan")
    #expect(decoded.limit == "liveSync")
    #expect(decoded.upsell == nil)
    #expect(decoded.message == nil)
    #expect(decoded.kind == .liveSyncNotInPlan)
    #expect(decoded.resolvedUpsellID == nil)
    #expect(decoded.upsellNote == nil)
    #expect(!decoded.userMessage.isEmpty)
  }

  @Test func decodesAttachmentLimits402() {
    let freeJSON = """
      {
        "error": "attachments_not_in_plan",
        "limit": "attachmentsGB",
        "upsell": "file_elsewhere",
        "message": "This file is on another device. Plus syncs files and images to all your devices."
      }
      """
    let freeLimit = BackendLimitError.decode(from: Data(freeJSON.utf8))
    #expect(freeLimit.kind == .attachmentsNotInPlan)
    #expect(freeLimit.isAttachmentLimit == true)
    #expect(freeLimit.resolvedUpsellID == "file_elsewhere")
    #expect(freeLimit.upsellNote?.id == "file_elsewhere")

    let quotaJSON = """
      {
        "error": "attachment_quota",
        "limit": "attachmentsGB",
        "upsell": "file_elsewhere",
        "message": "Attachment storage limit reached."
      }
      """
    let quotaLimit = BackendLimitError.decode(from: Data(quotaJSON.utf8))
    #expect(quotaLimit.kind == .attachmentQuota)
    #expect(quotaLimit.isAttachmentLimit == true)
    #expect(quotaLimit.resolvedUpsellID == "file_elsewhere")
    #expect(quotaLimit.userMessage == "Attachment storage limit reached.")
  }

  @Test func decodesAllOtherSpec63LimitCodes() {
    let cases: [(String, String, String, BackendLimitError.Kind)] = [
      // ADR 0091: no memory window and sharing on every plan, so the server
      // sends no `history_edge` or `share_create` moment.
      ("connector_cap", "connectorWritesPerDay", "connector_cap", .connectorCap),
      ("share_people_full", "sharePeople", "share_people_full", .sharePeopleFull),
      // No agent limit since ADR 0075: no plan limits agents.
    ]
    for (error, limit, upsell, expected) in cases {
      let json = """
        {"error":"\(error)","limit":"\(limit)","upsell":"\(upsell)","message":null}
        """
      let decoded = BackendLimitError.decode(from: Data(json.utf8))
      #expect(decoded.kind == expected)
      #expect(decoded.resolvedUpsellID == upsell)
      #expect(decoded.upsellNote?.id == upsell)
      #expect(!decoded.userMessage.contains("402"))
    }
  }

  @Test func sharePeopleFullOnProHasNoMoment() {
    // Pro has no next plan (ADR 0075): the server sends no upsell, only its message.
    let json = """
      {"error":"share_people_full","limit":"sharePeople","upsell":null,"message":"This plan shares your projects with up to 10 people."}
      """
    let decoded = BackendLimitError.decode(from: Data(json.utf8))
    #expect(decoded.kind == .sharePeopleFull)
    #expect(decoded.resolvedUpsellID == nil)
    #expect(decoded.userMessage == "This plan shares your projects with up to 10 people.")
  }

  @Test func classifiesFutureErrorCodesByLimitOrUpsellAndHandlesMalformedBodies() {
    // A future code with a known limit routes by that limit.
    let futureJSON = """
      {"error":"connector_writes_soon","limit":"connectorWritesPerDay","upsell":"connector_cap","message":"Agents reached today's limit."}
      """
    let future = BackendLimitError.decode(from: Data(futureJSON.utf8))
    #expect(future.kind == .connectorCap)
    #expect(future.resolvedUpsellID == "connector_cap")
    #expect(future.userMessage == "Agents reached today's limit.")

    // Completely unknown future limit code still decodes without failing or showing raw 402.
    let unknownJSON = """
      {"error":"future_cap","limit":"futureLimit","upsell":null,"message":null}
      """
    let unknown = BackendLimitError.decode(from: Data(unknownJSON.utf8))
    #expect(unknown.kind == .other("future_cap"))
    #expect(!unknown.userMessage.contains("402"))

    // Empty / non-JSON 402 body degrades cleanly.
    let empty = BackendLimitError.decode(from: Data())
    #expect(empty.error == "plan_limit")
    #expect(empty.kind == .other("plan_limit"))
    #expect(!empty.userMessage.contains("402"))
  }

  @Test func liveSyncBlockedDisablesSocketAndPollsAtMostEvery2Minutes() {
    #expect(TaskSyncPollPolicy.pollWhileSocketDown <= 120)

    // Free account with liveSync blocked: never opens the WebSocket.
    #expect(TaskSyncPollPolicy.shouldConnectSocket(
      isRunning: true, appActive: true, signedIn: true,
      liveSyncBlocked: true
    ) == false)

    // Signed-in device in foreground: opens WebSocket.
    #expect(TaskSyncPollPolicy.shouldConnectSocket(
      isRunning: true, appActive: true, signedIn: true,
      liveSyncBlocked: false
    ) == true)

    // Poll interval in poll-only mode is 120s (at most 2 minutes).
    #expect(TaskSyncPollPolicy.nextPollInterval(
      wsConnected: false, liveSyncBlocked: true, pollBackoff: 0
    ) == 120)

    // Even if wsConnected were stale, liveSyncBlocked keeps base at 120s.
    #expect(TaskSyncPollPolicy.nextPollInterval(
      wsConnected: true, liveSyncBlocked: true, pollBackoff: 0
    ) == 120)

    // With live socket connected on Plus, safety poll is 600s.
    #expect(TaskSyncPollPolicy.nextPollInterval(
      wsConnected: true, liveSyncBlocked: false, pollBackoff: 0
    ) == 600)
  }
}
