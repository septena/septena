import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { levelOfferCopy } from "../src/lib/levelOffer.ts";
import { zPullResponse } from "../src/lib/types.ts";

const offer = {
  id: "o1", connection: "fam_1", agent: "Claude", direction: "up", from: "assistant", to: "full", count: 24, days: 30,
  at: "2026-12-23T10:00:00.000Z",
};

describe("level offers", () => {
  it("says the record and the next level, up and down", () => {
    const up = levelOfferCopy(offer, "en")!;
    assert.equal(up.record, "Claude made 24 changes in 30 days. You undid none.");
    assert.match(up.next, /^Move it up to Full access\? Does everything you can, including delete\./);
    assert.equal(up.now, "Now: Assistant");
    const down = levelOfferCopy({ ...offer, direction: "down", from: "full", to: "assistant", count: 3, days: 7 }, "en")!;
    assert.equal(down.record, "You undid 3 changes from Claude in 7 days.");
    assert.match(down.next, /^Move it down to Assistant\? /);
    assert.match(levelOfferCopy(offer, "de")!.next, /^Hochstufen zu „Voller Zugriff“\?/);
  });

  it("draws no row for a level or direction it does not know", () => {
    assert.equal(levelOfferCopy({ ...offer, to: "owner" }, "en"), null);
    assert.equal(levelOfferCopy({ ...offer, direction: "sideways" }, "en"), null);
  });

  it("never lets an offer it cannot read stop the sync", () => {
    const page = { changes: [], nextSince: 1, hasMore: false };
    assert.equal(zPullResponse.parse({ ...page, levelOffers: [{ id: 7 }] }).levelOffers, undefined);
    assert.equal(zPullResponse.parse({ ...page, levelOffers: [offer] }).levelOffers?.length, 1);
    assert.equal(zPullResponse.parse(page).levelOffers, undefined);
  });
});
