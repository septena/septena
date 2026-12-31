import Foundation
import Testing

/// Covers the Review attached-image pick rule (#1915, docs/REVIEW_SPEC.md §2.1):
/// newest safe raster image wins, SVG and HTML are excluded, extra count feeds `+N`,
/// and tasks with no previewable images return nil.
@Suite struct ReviewImagePickerTests {
  private func candidate(
    id: String,
    filename: String,
    contentType: String,
    seconds: TimeInterval,
    position: Double = 0
  ) -> ReviewImageCandidate {
    ReviewImageCandidate(
      id: id,
      filename: filename,
      contentType: contentType,
      createdAt: Date(timeIntervalSince1970: 1_800_000_000 + seconds),
      position: position
    )
  }

  @Test func returnsNilWhenEmptyOrNoImages() {
    #expect(ReviewImagePicker.pick(from: []) == nil)
    let docsOnly = [
      candidate(id: "1", filename: "report.pdf", contentType: "application/pdf", seconds: 10),
      candidate(id: "2", filename: "notes.txt", contentType: "text/plain", seconds: 20),
    ]
    #expect(ReviewImagePicker.pick(from: docsOnly) == nil)
  }

  @Test func picksNewestImageAndCountsExtras() {
    let items = [
      candidate(id: "a", filename: "old.png", contentType: "image/png", seconds: 10, position: 0),
      candidate(id: "b", filename: "notes.pdf", contentType: "application/pdf", seconds: 50, position: 1),
      candidate(id: "c", filename: "newest.jpg", contentType: "image/jpeg", seconds: 30, position: 2),
      candidate(id: "d", filename: "middle.webp", contentType: "image/webp", seconds: 20, position: 3),
    ]
    let picked = ReviewImagePicker.pick(from: items)
    #expect(picked?.item.id == "c")
    #expect(picked?.extraCount == 2)
  }

  @Test func breaksEqualTimestampTiesByHigherPosition() {
    let items = [
      candidate(id: "a", filename: "first.png", contentType: "image/png", seconds: 10, position: 0),
      candidate(id: "b", filename: "second.png", contentType: "image/png", seconds: 10, position: 1),
    ]
    let picked = ReviewImagePicker.pick(from: items)
    #expect(picked?.item.id == "b")
    #expect(picked?.extraCount == 1)
  }

  @Test func skipsSVGAndHTMLByTypeAndExtension() {
    let onlyBlocked = [
      candidate(id: "s1", filename: "vector.svg", contentType: "image/svg+xml", seconds: 100),
      candidate(id: "s2", filename: "apple-svg.svg", contentType: "public.svg-image", seconds: 110),
      candidate(id: "s3", filename: "spoofed.svg", contentType: "image/png", seconds: 120),
      candidate(id: "h1", filename: "page.html", contentType: "text/html", seconds: 130),
      candidate(id: "h2", filename: "spoofed.htm", contentType: "image/jpeg", seconds: 140),
      candidate(id: "h3", filename: "doc.xhtml", contentType: "application/xhtml+xml", seconds: 150),
    ]
    #expect(ReviewImagePicker.pick(from: onlyBlocked) == nil)

    let mixed = onlyBlocked + [
      candidate(id: "ok", filename: "real.png", contentType: "public.png", seconds: 50),
    ]
    let picked = ReviewImagePicker.pick(from: mixed)
    #expect(picked?.item.id == "ok")
    #expect(picked?.extraCount == 0)
  }

  @Test func recognizesAppleUTIsAndGenericFallbackExtensions() {
    let items = [
      candidate(id: "u1", filename: "shot.heic", contentType: "public.heic", seconds: 10),
      candidate(id: "u2", filename: "screen.png", contentType: "application/octet-stream", seconds: 20),
    ]
    let picked = ReviewImagePicker.pick(from: items)
    #expect(picked?.item.id == "u2")
    #expect(picked?.extraCount == 1)
  }
}
