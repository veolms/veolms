import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { homeItem } from "../home-item.ts";

const base = { icon: "$(procodrr-logo)", name: "ProCodrr" };
const today = {
  short: "4 of 15 min",
  long: "4 of 15 minutes today. 3 days in a row.",
};
const signedIn = { ...base, userName: "Adarsh", live: "live" as const };

describe("the one status bar item", () => {
  it("asks a signed-out learner to sign in, with nothing of an account", () => {
    const view = homeItem({ ...base, live: "signed-out" });
    assert.equal(view.text, "$(procodrr-logo) Sign in");
    assert.equal(view.signedIn, false);
    assert.deepEqual(view.lines, ["Sign in to ProCodrr"]);
    // A dead token beats a name or numbers read a moment before.
    assert.deepEqual(
      homeItem({ ...signedIn, live: "signed-out", today }),
      view,
    );
    // No site yet, or no token read: the same.
    assert.deepEqual(homeItem({ ...base, live: "off" }), view);
  });

  it("shows the day's goal once it is read, the name before that", () => {
    assert.equal(
      homeItem({ ...signedIn, today }).text,
      "$(procodrr-logo) 4 of 15 min",
    );
    assert.equal(homeItem(signedIn).text, "$(procodrr-logo) ProCodrr");
    assert.equal(homeItem(signedIn).signedIn, true);
    assert.deepEqual(homeItem(signedIn).lines, [
      "Signed in as Adarsh. Up to date.",
    ]);
  });

  it("holds the streak and who is signed in for the hover", () => {
    assert.deepEqual(homeItem({ ...signedIn, today }).lines, [
      "4 of 15 minutes today. 3 days in a row.",
      "Signed in as Adarsh. Up to date.",
    ]);
  });

  it("says in words how the live stream is", () => {
    const line = (live: "reconnecting" | "unavailable" | "off") =>
      homeItem({ ...signedIn, live }).lines.at(-1);
    assert.equal(
      line("reconnecting"),
      "Signed in as Adarsh. Connecting again. Your work is kept on this computer.",
    );
    assert.equal(
      line("unavailable"),
      "Signed in as Adarsh. Press Refresh in the course list to see new progress.",
    );
    // Not asked yet: nothing is claimed.
    assert.equal(line("off"), "Signed in as Adarsh.");
  });

  it("passes a name with markdown in it on unchanged, to be shown as plain text", () => {
    assert.deepEqual(
      homeItem({ ...signedIn, userName: "[x](command:bad)" }).lines,
      ["Signed in as [x](command:bad). Up to date."],
    );
  });
});
