import XCTest

final class StoredKeyMigrationTests: XCTestCase {
  private var suiteName: String!
  private var defaults: UserDefaults!

  override func setUp() {
    super.setUp()
    suiteName = "com.septena.tests.storedKeyMigration.\(UUID().uuidString)"
    defaults = UserDefaults(suiteName: suiteName)!
  }

  override func tearDown() {
    defaults.removePersistentDomain(forName: suiteName)
    defaults = nil
    suiteName = nil
    super.tearDown()
  }

  func testMovesValueAndRemovesOldKey() {
    defaults.set("inbox", forKey: "septaskKitLastDestination")
    StoredKeyRenames.run(in: defaults)
    XCTAssertEqual(defaults.string(forKey: "septenaKitLastDestination"), "inbox")
    XCTAssertNil(defaults.object(forKey: "septaskKitLastDestination"))
  }

  func testKeepsFalseBool() {
    defaults.set(false, forKey: "septask.diagnostics.enabled")
    StoredKeyRenames.run(in: defaults)
    XCTAssertEqual(defaults.object(forKey: "septena.diagnostics.enabled") as? Bool, false)
    XCTAssertNil(defaults.object(forKey: "septask.diagnostics.enabled"))
  }

  func testNewValueWinsAndOldKeyGoes() {
    defaults.set(true, forKey: "septenaKitSidebarHidden")
    defaults.set(false, forKey: "septaskKitSidebarHidden")
    StoredKeyRenames.run(in: defaults)
    XCTAssertEqual(defaults.bool(forKey: "septenaKitSidebarHidden"), true)
    XCTAssertNil(defaults.object(forKey: "septaskKitSidebarHidden"))
  }

  func testRunTwiceChangesNothing() {
    defaults.set("x", forKey: "septask.apns.lastHexToken")
    StoredKeyRenames.run(in: defaults)
    StoredKeyRenames.run(in: defaults)
    XCTAssertEqual(defaults.string(forKey: "septena.apns.lastHexToken"), "x")
  }

  func testMovesAutosaveDefaultsWithSuffixes() {
    defaults.set("0 0 900 600", forKey: "NSWindow Frame SeptaskKitWindow")
    defaults.set(["a"], forKey: "NSSplitView Subview Frames SeptaskKitSplit, SidebarSplitView")
    defaults.set(["b"], forKey: "NSToolbar Configuration SeptaskKitToolbar")
    StoredKeyRenames.run(in: defaults)
    XCTAssertEqual(defaults.string(forKey: "NSWindow Frame SeptenaKitWindow"), "0 0 900 600")
    XCTAssertEqual(defaults.stringArray(forKey: "NSSplitView Subview Frames SeptenaKitSplit, SidebarSplitView"), ["a"])
    XCTAssertEqual(defaults.stringArray(forKey: "NSToolbar Configuration SeptenaKitToolbar"), ["b"])
    XCTAssertNil(defaults.object(forKey: "NSWindow Frame SeptaskKitWindow"))
  }
}
