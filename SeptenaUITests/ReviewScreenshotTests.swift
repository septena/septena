import StoreKitTest
import XCTest

/// Captures the App Store Connect review screenshots for the in-app
/// purchases: the plan sheet with its store prices, once on Plus (monthly,
/// yearly, the one-time pass) and once on Pro (monthly, yearly).
///   xcodebuild test -scheme Septena \
///     -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
///     -only-testing:SeptenaUITests/ReviewScreenshotTests
///
/// `-SeptenaPlanReview <plan>` (debug builds only) makes the account a free
/// account that can buy and opens the sheet at launch. SKTestSession serves
/// the products from `Config/Septena.storekit`. Attachment names:
/// review-plus · review-pro.
final class ReviewScreenshotTests: XCTestCase {
  private var session: SKTestSession?

  override func setUpWithError() throws {
    continueAfterFailure = false
    let session = try SKTestSession(configurationFileNamed: "Septena")
    session.disableDialogs = true
    session.clearTransactions()
    self.session = session
  }

  @MainActor
  func testCapturePlus() throws { try capture(plan: "plus") }

  @MainActor
  func testCapturePro() throws { try capture(plan: "pro") }

  @MainActor private func capture(plan: String) throws {
    let app = XCUIApplication()
    app.launchArguments = ["-SeptenaSeed", "demo", "-SeptenaPlanReview", plan]
    app.launchEnvironment["SEPTENA_STOREKIT_TEST"] = "1"
    app.launch()
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 20))
    // StoreKit loads the products after the sheet opens.
    Thread.sleep(forTimeInterval: 8)
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = "review-\(plan)"
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
