import Foundation
import Observation

/// The agent run log of the signed-in account (`agentRuns=1`,
/// docs/TASK_FACTORY_SPEC.md §9, #1914), as the last pull sent it. In memory
/// only: runs are server-owned operational state, and the next pull replaces
/// them.
@MainActor @Observable
final class AgentRuns {
  static let shared = AgentRuns()

  /// Newest-first runs per task id (at most 20 per task from the server).
  private(set) var byTask: [String: [AgentRun]] = [:]
  /// The run id whose retry request is in flight; one at a time.
  private(set) var retryingRunID: String?

  /// Thread-safe mirror of tasks whose newest run is `failed`, so nonisolated
  /// callers (`SeptenaTask.reviewGroup`, `LocalCache`, sidebars) can check
  /// without hopping onto the main actor.
  private nonisolated static let lock = NSLock()
  private nonisolated(unsafe) static var failedByTaskSnapshot: [String: AgentRun] = [:]

  enum RetryOutcome: Equatable { case ok, paused, stopped, failed }

  nonisolated static func hasFailedStart(taskID: String) -> Bool {
    lock.withLock { failedByTaskSnapshot[taskID] != nil }
  }

  nonisolated static func latestFailedRunSnapshot(for taskID: String) -> AgentRun? {
    lock.withLock { failedByTaskSnapshot[taskID] }
  }

  func runs(for taskID: String) -> [AgentRun] {
    byTask[taskID] ?? []
  }

  func latestFailedRun(for taskID: String) -> AgentRun? {
    guard let first = byTask[taskID]?.first, first.state == "failed" else { return nil }
    return first
  }

  func replaceAll(with fresh: [AgentRun]) {
    var grouped: [String: [AgentRun]] = [:]
    for run in fresh {
      grouped[run.taskId, default: []].append(run)
    }
    set(grouped)
  }

  func clear() {
    set([:])
  }

  /// Retries a failed start (`POST /v1/tasks/:id/runs/:runId/retry`).
  /// Returns nil when another retry is already in flight.
  func retry(taskID: String, runID: String) async -> RetryOutcome? {
    guard retryingRunID == nil else { return nil }
    retryingRunID = runID
    defer { retryingRunID = nil }
    do {
      let result = try await TaskBackendClient.shared.retryAgentRun(taskID: taskID, runID: runID)
      switch result {
      case .ok(let newRun):
        var updated = byTask
        var list = updated[taskID] ?? []
        list.removeAll { $0.id == newRun.id }
        list.insert(newRun, at: 0)
        if list.count > 20 { list = Array(list.prefix(20)) }
        updated[taskID] = list
        set(updated)
        Task { await TaskSyncEngine.shared.syncNow() }
        return .ok
      case .paused:
        return .paused
      case .stopped:
        return .stopped
      case .stale:
        Task { await TaskSyncEngine.shared.syncNow() }
        return .ok
      }
    } catch {
      return .failed
    }
  }

  static func note(for outcome: RetryOutcome?) -> String? {
    switch outcome {
    case .ok: return RegistryAgentAccess.Runs.retrying
    case .paused: return RegistryAgentAccess.Runs.paused
    case .stopped: return RegistryAgentAccess.Runs.stopped
    case .failed: return RegistryPrompts.text[.changeNotSaved]?.title
    case nil: return nil
    }
  }

  private func set(_ next: [String: [AgentRun]]) {
    guard next != byTask else { return }
    var failed: [String: AgentRun] = [:]
    for (taskID, list) in next {
      if let first = list.first, first.state == "failed" {
        failed[taskID] = first
      }
    }
    Self.lock.withLock { Self.failedByTaskSnapshot = failed }
    byTask = next
    NotificationCenter.default.post(name: .septenaTasksChanged, object: nil)
  }
}

extension AgentRun {
  var stateTitle: String {
    RegistryAgentAccess.Runs.stateTitles[state] ?? state
  }

  var reasonText: String? {
    Self.formatReason(reason: reason, httpStatus: httpStatus)
  }

  static func formatReason(reason: String?, httpStatus: Int?) -> String? {
    switch reason {
    case "webhook_failed":
      if let status = httpStatus, status > 0 {
        return RegistryAgentAccess.Runs.webhookFailedStatus(status: String(status))
      }
      return RegistryAgentAccess.Runs.webhookFailed
    case "webhook_disabled":
      return RegistryAgentAccess.Runs.webhookDisabled
    case "claim_timeout":
      return RegistryAgentAccess.Runs.claimTimeout
    default:
      return nil
    }
  }

  var startedDate: Date? { Self.parseISO(startedAt) }
  var endedDate: Date? { endedAt.flatMap(Self.parseISO) }
  var sortDate: Date? { endedDate ?? startedDate }

  private static func parseISO(_ raw: String) -> Date? {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: raw) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: raw)
  }
}
