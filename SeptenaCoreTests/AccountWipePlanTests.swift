import XCTest

/// The order of the local wipe on an account switch or deletion (#825).
final class AccountWipePlanTests: XCTestCase {
  /// A fake device: rows, attachment files and an outbox, with saves that
  /// can be told to fail. A failed save rolls back, like `StoreHealth.save`.
  private final class Device {
    var rows = ["task-1", "task-2"]
    var files: Set<URL> = [URL(fileURLWithPath: "/tmp/a.png"), URL(fileURLWithPath: "/tmp/b.pdf")]
    var outbox = ["edit-1", "edit-2"]
    var accountState = "previous account"
    var rowSaveFails = false
    var outboxSaveFails = false
    var log: [String] = []

    var plan: AccountWipePlan {
      AccountWipePlan(
        stageRowDeletes: { [unowned self] in
          self.log.append("stage")
          return Array(self.files).sorted { $0.path < $1.path }
        },
        saveRows: { [unowned self] in
          self.log.append("saveRows")
          if self.rowSaveFails { return false }
          self.rows = []
          return true
        },
        removeFile: { [unowned self] url in
          self.log.append("removeFile")
          self.files.remove(url)
        },
        clearOutbox: { [unowned self] in
          self.log.append("clearOutbox")
          if self.outboxSaveFails { return false }
          self.outbox = []
          return true
        },
        clearAccountState: { [unowned self] in
          self.log.append("clearAccountState")
          self.accountState = ""
        }
      )
    }
  }

  func testFailedRowSaveChangesNothing() {
    let device = Device()
    device.rowSaveFails = true

    XCTAssertEqual(device.plan.run(), .rowsKept)
    XCTAssertEqual(device.rows, ["task-1", "task-2"])
    XCTAssertEqual(device.files.count, 2, "no attachment file goes before the row save commits")
    XCTAssertEqual(device.outbox, ["edit-1", "edit-2"], "the queued edits stay")
    XCTAssertEqual(device.accountState, "previous account")
    XCTAssertEqual(device.log, ["stage", "saveRows"])
  }

  func testFilesGoOnlyAfterTheRowSave() {
    let device = Device()

    XCTAssertEqual(device.plan.run(), .wiped)
    let firstRemove = device.log.firstIndex(of: "removeFile")!
    XCTAssertLessThan(device.log.firstIndex(of: "saveRows")!, firstRemove)
    XCTAssertTrue(device.rows.isEmpty)
    XCTAssertTrue(device.files.isEmpty)
    XCTAssertTrue(device.outbox.isEmpty)
    XCTAssertEqual(device.accountState, "")
  }

  func testFailedOutboxSaveKeepsQueuedEdits() {
    let device = Device()
    device.outboxSaveFails = true

    XCTAssertEqual(device.plan.run(), .outboxKept, "only .wiped lets a sign-in adopt the new account")
    XCTAssertEqual(device.outbox, ["edit-1", "edit-2"])
    XCTAssertTrue(device.rows.isEmpty)
    XCTAssertEqual(device.accountState, "", "the rows went, so the next pull starts from rev 0")
  }

  func testRetryAfterFailedSaveWipes() {
    let device = Device()
    device.rowSaveFails = true
    XCTAssertEqual(device.plan.run(), .rowsKept)

    device.rowSaveFails = false
    XCTAssertEqual(device.plan.run(), .wiped)
    XCTAssertTrue(device.rows.isEmpty)
    XCTAssertTrue(device.files.isEmpty)
    XCTAssertTrue(device.outbox.isEmpty)
  }
}
