import XCTest

final class IntentTaskTextTests: XCTestCase {
  func testEmptyOrWhitespaceReturnsNil() {
    XCTAssertNil(IntentTaskText.split(rawTitle: "", rawNotes: nil))
    XCTAssertNil(IntentTaskText.split(rawTitle: "   \n \n\t ", rawNotes: "Ignored"))
  }

  func testShortSingleLineKeepsTitleAndOptionalNotes() {
    let plain = IntentTaskText.split(rawTitle: "  Renew the domain  ", rawNotes: nil)
    XCTAssertEqual(plain?.title, "Renew the domain")
    XCTAssertNil(plain?.notes)

    let withNotes = IntentTaskText.split(rawTitle: "Renew the domain", rawNotes: "  Check DNS first  ")
    XCTAssertEqual(withNotes?.title, "Renew the domain")
    XCTAssertEqual(withNotes?.notes, "Check DNS first")
  }

  func testMultiLineSplitsFirstNonEmptyLineAndPreservesRestInNotes() {
    let result = IntentTaskText.split(
      rawTitle: "\n  \nDraft the launch brief\nMention the new Shortcuts actions\nLink to the help page\n",
      rawNotes: "Context from call"
    )
    XCTAssertEqual(result?.title, "Draft the launch brief")
    XCTAssertEqual(
      result?.notes,
      "Mention the new Shortcuts actions\nLink to the help page\n\nContext from call"
    )
  }

  func testLongSpokenTranscriptWithSentenceUsesFirstSentenceAsTitle() {
    let spoken = "Summarize yesterday's customer call and draft three follow-up options. Also check if we promised a custom export timeline or pricing discount in the meeting notes."
    XCTAssertGreaterThan(spoken.count, IntentTaskText.maxTitleLength)

    let result = IntentTaskText.split(rawTitle: spoken, rawNotes: nil)
    XCTAssertEqual(result?.title, "Summarize yesterday's customer call and draft three follow-up options.")
    XCTAssertEqual(result?.notes, spoken)
  }

  func testLongSpokenTranscriptWithoutPunctuationCutsAtWordBoundary() {
    let spoken = "Please look through the last three invoices from our design contractor and check whether the February hours match the signed statement of work before we pay"
    XCTAssertGreaterThan(spoken.count, IntentTaskText.maxTitleLength)

    let result = IntentTaskText.split(rawTitle: spoken, rawNotes: nil)
    let title = tryUnwrap(result?.title)
    XCTAssertTrue(title.hasSuffix("…"))
    XCTAssertLessThanOrEqual(title.count, IntentTaskText.maxTitleLength + 1)
    XCTAssertFalse(title.dropLast().hasSuffix(" "))
    XCTAssertEqual(result?.notes, spoken)
  }

  func testLongTranscriptAndExplicitNotesKeepBothJoined() {
    let spoken = "Look at the Action Button shortcut docs and draft a short guide explaining how to bind a voice memo shortcut so Claude picks up the task."
    let result = IntentTaskText.split(rawTitle: spoken, rawNotes: "Keep it under 400 words.")
    XCTAssertEqual(
      result?.notes,
      spoken + "\n\nKeep it under 400 words."
    )
  }

  private func tryUnwrap(_ value: String?, file: StaticString = #filePath, line: UInt = #line) -> String {
    guard let value else {
      XCTFail("Expected non-nil String", file: file, line: line)
      return ""
    }
    return value
  }
}
