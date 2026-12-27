import Foundation
import Testing

/// Discuss (#552): when the next step runs on this device after an answer,
/// and when "Claude connected" is true.
@Suite struct DiscussContinueTests {
  private func convo(provider: ConvoTurn.Provider?, assignee: ConvoAssignee? = nil, stopped: Bool = false) -> TaskConvo {
    var c = TaskConvo()
    c.assignee = assignee
    c.stoppedAt = stopped ? Date() : nil
    c.thread = [ConvoTurn(seq: 1, role: .provider, step: .confirm, provider: provider, question: "Q?", options: ["A", "B"], ts: Date())]
    return c
  }

  @Test func onDeviceQuestionContinues() {
    #expect(convo(provider: .onDevice).continuesOnDeviceAfterAnswer)
    #expect(convo(provider: .applePCC).continuesOnDeviceAfterAnswer)
  }

  @Test func claudeAndUnknownQuestionsDoNot() {
    #expect(!convo(provider: .claude).continuesOnDeviceAfterAnswer)
    #expect(!convo(provider: nil).continuesOnDeviceAfterAnswer)
    #expect(!convo(provider: .unknown).continuesOnDeviceAfterAnswer)
  }

  @Test func assignedToClaudeOrStoppedDoesNot() {
    #expect(!convo(provider: .onDevice, assignee: .claude).continuesOnDeviceAfterAnswer)
    #expect(!convo(provider: .onDevice, stopped: true).continuesOnDeviceAfterAnswer)
    #expect(convo(provider: .onDevice, assignee: .local).continuesOnDeviceAfterAnswer)
  }

  @Test func noProviderTurnDoesNot() {
    #expect(!TaskConvo().continuesOnDeviceAfterAnswer)
  }

  /// With no agent assigned, claimed or stopped, no surface says "Waiting".
  @Test func agentStatusNeedsAnAgent() {
    var answered = TaskConvo()
    answered.thread = [ConvoTurn(seq: 1, role: .user, step: .confirm, chosen: "A", ts: Date())]
    #expect(!answered.showsAgentStatus(at: Date()))
    answered.assignee = .claude
    #expect(answered.showsAgentStatus(at: Date()))
    answered.assignee = nil
    answered.stoppedAt = Date()
    #expect(answered.showsAgentStatus(at: Date()))
    // An open question waits on the person, not on the agent.
    #expect(!convo(provider: .claude, assignee: .claude).showsAgentStatus(at: Date()))
  }

  @Test func oneAgentMeansClaudeConnected() throws {
    let none = try JSONDecoder().decode(BackendAccess.self, from: Data(#"{"devices":[],"connections":[]}"#.utf8))
    #expect(!none.hasConnectedAgent)
    let one = try JSONDecoder().decode(BackendAccess.self, from: Data(
      #"{"devices":[],"connections":[{"id":"abcdefgh","clientName":"Claude","scope":"tasks","createdAt":1,"lastUsed":2}]}"#.utf8))
    #expect(one.hasConnectedAgent)
  }

  @Test func aFailedReadIsUnknownNotDisconnected() throws {
    #expect(DiscussAccess(read: nil) == .unknown)
    let none = try JSONDecoder().decode(BackendAccess.self, from: Data(#"{"devices":[],"connections":[]}"#.utf8))
    #expect(DiscussAccess(read: none) == .notConnected)
    let one = try JSONDecoder().decode(BackendAccess.self, from: Data(
      #"{"devices":[],"connections":[{"id":"abcdefgh","clientName":"Claude","scope":"tasks","createdAt":1,"lastUsed":2}]}"#.utf8))
    #expect(DiscussAccess(read: one) == .connected)
  }
}
