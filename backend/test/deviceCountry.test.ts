import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTestTaskStore, installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

const { requestCountry } = await import("../src/api/country.ts");
const { accountCountry, countryName } = await import("../src/admin/metrics.ts");

// The admin console's Country (mz, 2026-12-14): the country Cloudflare saw on
// a device's last request, never an IP or a city.

const DAY = 86_400_000;
const withCf = (country: unknown) => Object.assign(new Request("https://api.septena.app/v1/sync"), { cf: { country } });

describe("device country", () => {
  it("reads only a real two-letter code from the request", () => {
    assert.equal(requestCountry(withCf("NL")), "NL");
    assert.equal(requestCountry(withCf("XX")), null);
    assert.equal(requestCountry(withCf("T1")), null);
    assert.equal(requestCountry(withCf(undefined)), null);
    assert.equal(requestCountry(new Request("https://api.septena.app/")), null);
  });

  it("keeps the last known country and gives the account the newest device's", async () => {
    const { store } = await createTestTaskStore();
    const now = Date.now();
    store.createSession("h-phone", now + DAY, "sid-phone");
    store.createSession("h-mac", now + DAY, "sid-mac");
    store.deviceAccess("sid-phone", "ios", null, now, null, "BR");
    store.deviceAccess("sid-mac", "macos", null, now + 1000, null, "NL");
    store.deviceAccess("sid-mac", "macos", null, now + 2000, null, null);
    const summary = store.accountSummary(now + 3000)!;
    assert.equal(summary.devices.find((d) => d.client === "macos")?.country, "NL");
    assert.equal(accountCountry(summary), "NL");
    assert.equal(countryName("BR"), "Brazil");
    assert.equal(countryName(null), "not seen yet");
  });
});
