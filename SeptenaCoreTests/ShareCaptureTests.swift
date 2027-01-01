import Foundation
import Testing

/// Unit tests for Apple Share extension parsing, normalization, attachment
/// staging, place/When mutation, and App Group queue round-trips (#1543).
@Suite struct ShareCaptureTests {
  private var calendar: Calendar {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(secondsFromGMT: 0)!
    return cal
  }

  private func makeDay(_ year: Int, _ month: Int, _ day: Int) -> Date {
    var c = DateComponents()
    c.year = year
    c.month = month
    c.day = day
    return calendar.date(from: c)!
  }

  // MARK: - URL -> Reference

  @Test func safariWebPageBecomesReferenceWithPageTitle() {
    let url = URL(string: "https://developer.apple.com/documentation/swiftui")!
    let draft = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: url,
      pageTitle: "SwiftUI | Apple Developer Documentation",
      sourceApp: "Safari"
    ))

    #expect(draft.title == "SwiftUI | Apple Developer Documentation")
    #expect(draft.notes.isEmpty)
    #expect(draft.sourceURL == url)
    #expect(draft.reference == SharedTaskReference(
      url: url.absoluteString,
      title: "SwiftUI | Apple Developer Documentation",
      sourceApp: "Safari"
    ))
  }

  @Test func webURLWithoutTitleUsesCleanHost() {
    let url = URL(string: "https://www.example.com/articles/123")!
    let draft = ShareCaptureParser.parse(ShareCaptureInput(sharedURL: url))

    #expect(draft.title == "example.com")
    #expect(draft.notes.isEmpty)
    #expect(draft.reference == SharedTaskReference(url: url.absoluteString, title: nil, sourceApp: nil))
  }

  @Test func webURLWithPageTitleAndSelectedTextKeepsTextInNotes() {
    let url = URL(string: "https://septena.app/workflows/capture")!
    let draft = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: url,
      pageTitle: "Capture from anywhere",
      plainText: "Remember to try sharing a photo and filing it into a project."
    ))

    #expect(draft.title == "Capture from anywhere")
    #expect(draft.notes == "Remember to try sharing a photo and filing it into a project.")
    #expect(draft.reference?.url == url.absoluteString)
    #expect(draft.reference?.title == "Capture from anywhere")
  }

  @Test func webURLDoesNotDuplicateURLOrTitleIntoNotes() {
    let url = URL(string: "https://septena.app/pricing")!
    let sameURL = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: url,
      pageTitle: "Pricing",
      plainText: "https://septena.app/pricing"
    ))
    #expect(sameURL.title == "Pricing")
    #expect(sameURL.notes.isEmpty)

    let sameTitle = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: url,
      pageTitle: "Pricing",
      plainText: "Pricing"
    ))
    #expect(sameTitle.title == "Pricing")
    #expect(sameTitle.notes.isEmpty)
  }

  @Test func standaloneURLSharedAsPlainTextPromotesToReference() {
    let draft = ShareCaptureParser.parse(ShareCaptureInput(
      plainText: "  https://github.com/septena/septena/issues/1543  "
    ))

    #expect(draft.title == "github.com")
    #expect(draft.notes.isEmpty)
    #expect(draft.reference?.url == "https://github.com/septena/septena/issues/1543")
  }

  @Test func fileURLIsNotTreatedAsWebReference() {
    let fileURL = URL(fileURLWithPath: "/tmp/Budget.pdf")
    let draft = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: fileURL,
      attachments: [
        ShareCaptureRawAttachment(filename: "Budget.pdf", contentType: "com.adobe.pdf", byteCount: 4096, isImage: false),
      ]
    ))

    #expect(draft.sourceURL == nil)
    #expect(draft.reference == nil)
    #expect(draft.title == "Budget")
    #expect(draft.acceptedAttachments.count == 1)
  }

  // MARK: - File / Image -> Staged Attachment

  @Test func sharedPhotoUsesFilenameStemAndKeepsAttachment() {
    let photo = ShareCaptureRawAttachment(
      filename: "IMG_4821.HEIC",
      contentType: "public.heic",
      byteCount: 1_200_000,
      isImage: true
    )
    let draft = ShareCaptureParser.parse(ShareCaptureInput(attachments: [photo]))

    #expect(draft.title == "IMG_4821")
    #expect(draft.notes.isEmpty)
    #expect(draft.acceptedAttachments == [photo])
    #expect(draft.rejectedOversizeCount == 0)
  }

  @Test func oversizeAttachmentIsRejectedCleanly() {
    let huge = ShareCaptureRawAttachment(
      filename: "Archive.zip",
      contentType: "public.zip-archive",
      byteCount: RegistryEntityLimits.maxAttachmentBytes + 1,
      isImage: false
    )
    let draft = ShareCaptureParser.parse(ShareCaptureInput(attachments: [huge]))

    #expect(draft.acceptedAttachments.isEmpty)
    #expect(draft.rejectedOversizeCount == 1)
    #expect(draft.title == "Archive")
  }

  // MARK: - Selected Text -> First Line Title + Notes

  @Test func selectedMultilineTextUsesFirstLineAsTitleAndRestAsNotes() {
    let draft = ShareCaptureParser.parse(ShareCaptureInput(
      plainText: "\n  Review Q3 roadmap  \nCheck launch dates\n\nConfirm mobile milestones\n"
    ))

    #expect(draft.title == "Review Q3 roadmap")
    #expect(draft.notes == "Check launch dates\n\nConfirm mobile milestones")
    #expect(draft.reference == nil)
  }

  @Test func combinedURLFileAndTextBuildsOneTask() {
    let url = URL(string: "https://example.org/spec")!
    let doc = ShareCaptureRawAttachment(
      filename: "Mockup.png",
      contentType: "public.png",
      byteCount: 512_000,
      isImage: true
    )
    let draft = ShareCaptureParser.parse(ShareCaptureInput(
      sharedURL: url,
      pageTitle: "Design Spec",
      attachments: [doc],
      plainText: "Check section 3 before Friday"
    ))

    #expect(draft.title == "Design Spec")
    #expect(draft.notes == "Check section 3 before Friday")
    #expect(draft.reference?.url == url.absoluteString)
    #expect(draft.acceptedAttachments == [doc])
  }

  // MARK: - Place & When Helpers

  @Test func whenDateHelperSetsTodayTomorrowCustomAndClear() {
    let anchor = makeDay(2027, 1, 1)
    let tomorrow = makeDay(2027, 1, 2)
    let nextWeek = makeDay(2027, 1, 8)
    var capture = SharedTaskCapture(title: "File expense report")

    ShareCaptureParser.applyWhenDate(anchor, to: &capture, anchor: anchor, calendar: calendar)
    #expect(capture.today == true)
    #expect(capture.scheduled == nil)

    ShareCaptureParser.applyWhenDate(tomorrow, to: &capture, anchor: anchor, calendar: calendar)
    #expect(capture.today == false)
    #expect(capture.scheduled == "2027-01-02")

    ShareCaptureParser.applyWhenDate(nextWeek, to: &capture, anchor: anchor, calendar: calendar)
    #expect(capture.today == false)
    #expect(capture.scheduled == "2027-01-08")

    ShareCaptureParser.applyWhenDate(nil, to: &capture, anchor: anchor, calendar: calendar)
    #expect(capture.today == false)
    #expect(capture.scheduled == nil)
  }

  // MARK: - Queue & Staged Attachment Round-Trip

  @Test func queueRoundTripPreservesPlaceWhenReferenceAndStagedAttachment() throws {
    let root = FileManager.default.temporaryDirectory
      .appendingPathComponent("ShareCaptureTests-\(UUID().uuidString)", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: root) }

    let captureID = UUID()
    let payloadBytes = Data("hello attachment bytes".utf8)
    let staged = try SharedTaskCaptureQueue.stageAttachment(
      data: payloadBytes,
      id: "att-1",
      captureID: captureID,
      filename: "../Receipt 2027.pdf",
      contentType: "com.adobe.pdf",
      for: .current,
      baseURL: root
    )
    #expect(staged.filename == "Receipt 2027.pdf")
    #expect(staged.byteCount == Int64(payloadBytes.count))

    var capture = SharedTaskCapture(
      id: captureID,
      title: "Expense receipt",
      notes: "Reimburse in Q1",
      today: false,
      scheduled: "2027-01-02",
      areaID: "area-work",
      projectID: "proj-finance",
      reference: SharedTaskReference(
        url: "https://billing.example.com/inv/42",
        title: "Invoice #42",
        sourceApp: "Safari"
      ),
      attachments: [staged]
    )
    ShareCaptureParser.applyPlace(areaID: "area-work", projectID: "proj-finance", to: &capture)

    try SharedTaskCaptureQueue.enqueue(capture, for: .current, baseURL: root)
    let claimed = SharedTaskCaptureQueue.claimAll(for: .current, baseURL: root)
    #expect(claimed.count == 1)

    let (claimedURL, decoded) = try #require(claimed.first)
    #expect(decoded.id == captureID)
    #expect(decoded.title == "Expense receipt")
    #expect(decoded.notes == "Reimburse in Q1")
    #expect(decoded.today == false)
    #expect(decoded.scheduled == "2027-01-02")
    #expect(decoded.areaID == "area-work")
    #expect(decoded.projectID == "proj-finance")
    #expect(decoded.reference == SharedTaskReference(
      url: "https://billing.example.com/inv/42",
      title: "Invoice #42",
      sourceApp: "Safari"
    ))
    #expect(decoded.attachments == [staged])

    let resolved = try #require(SharedTaskCaptureQueue.attachmentURL(
      for: .current,
      relativePath: staged.relativePath,
      baseURL: root
    ))
    #expect(try Data(contentsOf: resolved) == payloadBytes)
    #expect(resolved.lastPathComponent == "Receipt 2027.pdf")

    // Path traversal must be rejected.
    #expect(SharedTaskCaptureQueue.attachmentURL(
      for: .current,
      relativePath: "../pending/evil.json",
      baseURL: root
    ) == nil)

    SharedTaskCaptureQueue.cleanupAttachments(for: .current, captureID: captureID, baseURL: root)
    #expect(!FileManager.default.fileExists(atPath: resolved.path))
    SharedTaskCaptureQueue.finish(claimedURL)
    #expect(!FileManager.default.fileExists(atPath: claimedURL.path))
  }

  @Test func v1CapturePayloadStillDecodesCleanly() throws {
    let v1JSON = """
    {
      "schemaVersion": 1,
      "id": "11111111-2222-3333-4444-555555555555",
      "createdAt": "2027-01-01T10:00:00Z",
      "title": "Legacy shared task",
      "notes": "From old extension",
      "today": true,
      "sourceURL": "https://example.com"
    }
    """
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    let capture = try decoder.decode(SharedTaskCapture.self, from: Data(v1JSON.utf8))

    #expect(capture.schemaVersion == 1)
    #expect(capture.title == "Legacy shared task")
    #expect(capture.today == true)
    #expect(capture.scheduled == nil)
    #expect(capture.areaID == nil)
    #expect(capture.projectID == nil)
    #expect(capture.sourceURL?.absoluteString == "https://example.com")
    #expect(capture.reference == nil)
    #expect(capture.attachments.isEmpty)
  }

  @Test func placeSnapshotRoundTripsOrderedOptionsAndPlanFlag() {
    let root = FileManager.default.temporaryDirectory
      .appendingPathComponent("SharePlaceTests-\(UUID().uuidString)", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: root) }

    let snapshot = SharedTaskPlaceSnapshot(
      areas: [.init(id: "a1", title: "Work", emoji: "💼")],
      projects: [
        .init(id: "p0", title: "Standalone", areaID: nil),
        .init(id: "p1", title: "Q1 Launch", areaID: "a1"),
      ],
      blocksNewFiles: true
    )

    SharedTaskCaptureQueue.savePlaceSnapshot(snapshot, for: .current, baseURL: root)
    let loaded = SharedTaskCaptureQueue.placeSnapshot(for: .current, baseURL: root)
    #expect(loaded == snapshot)
    #expect(loaded?.topLevelProjects.map(\.id) == ["p0"])
    #expect(loaded?.projects(inArea: "a1").map(\.id) == ["p1"])
    #expect(loaded?.placeTitle(areaID: "a1", projectID: "p1") == "Q1 Launch")
    #expect(loaded?.placeTitle(areaID: "a1", projectID: nil) == "Work")
    #expect(loaded?.placeTitle(areaID: nil, projectID: nil) == nil)
    #expect(loaded?.blocksNewFiles == true)

    SharedTaskCaptureQueue.savePlaceSnapshot(nil, for: .current, baseURL: root)
    #expect(SharedTaskCaptureQueue.placeSnapshot(for: .current, baseURL: root) == nil)
  }
}
