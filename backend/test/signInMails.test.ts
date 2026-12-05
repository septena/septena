import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installWorkerTestHooks } from "./taskStoreHarness.ts";

installWorkerTestHooks();

// The sign-in code and agent sign-up mails go through the shared mail
// renderer: a full document with a text part and a footer (#1253).

const { emailMessage } = await import("../src/api/emailSignIn.ts");
const { agentSignupEmailMessage } = await import("../src/shadow/agentSignup.ts");

describe("sign-in mails (#1253)", () => {
  it("renders the code mail as a full document with the code in subject, text and HTML", () => {
    const m = emailMessage("398484");
    assert.equal(m.subject, "Your Septena sign-in code: 398484");
    assert.match(m.html, /^<!doctype html>/);
    assert.match(m.html, />398484</);
    assert.match(m.text, /^398484$/m);
    assert.match(m.text, /septena\.app/);
  });

  it("keeps an agent's name from turning into a link", () => {
    const m = agentSignupEmailMessage({
      agentName: "Bad [click](https://evil.example)",
      access: "write",
      confirmUrl: "https://api.septena.app/agent/confirm/as_x.y",
      existingAccount: false,
    });
    assert.ok(!m.html.includes('href="https://evil.example"'));
    assert.match(m.html, /href="https:\/\/api\.septena\.app\/agent\/confirm\/as_x\.y"/);
    assert.match(m.html, /^<!doctype html>/);
  });
});
