import Foundation
import Testing

/// Level offers on a pull page (ADR 0098). They ride with the tasks, so a
/// shape this build cannot read must never fail the page.
struct LevelOfferWireTests {
  private func page(_ extra: String) throws -> BackendPullResponse {
    try JSONDecoder().decode(BackendPullResponse.self,
                             from: Data(#"{"changes":[],"nextSince":4,"hasMore":false\#(extra)}"#.utf8))
  }

  private let offer = #"{"id":"o1","connection":"conn-0001","agent":"Claude","direction":"up","from":"suggest","to":"standard","count":24,"days":30,"at":"2026-12-23T08:00:00.000Z"}"#

  @Test func aPageWithoutTheKeyChangesNothing() throws {
    #expect(try page("").levelOffers == nil)
  }

  @Test func anOfferThisBuildCannotReadIsLeftOut() throws {
    #expect(try page(#","levelOffers":"later""#).levelOffers?.offers.isEmpty == true)
    #expect(try page(#","levelOffers":[7,{"id":"o2"},\#(offer)]"#).levelOffers?.offers.map(\.id) == ["o1"])
  }
}
