import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createAccountWatch } from "../account-watch.ts";
import { originOfKey } from "../tokens.ts";

describe("account watch", () => {
  it("reports a change once, and not when the same account is seen again", async () => {
    let who: string | undefined = "A";
    const w = createAccountWatch(async () => who);
    assert.equal(await w.changed("s"), true); // first sight
    assert.equal(await w.changed("s"), false);
    who = "B";
    assert.equal(await w.changed("s"), true);
    assert.equal(await w.changed("s"), false);
    who = undefined;
    assert.equal(await w.changed("s"), true);
  });

  it("keeps each site apart, and a change this window handled is not reported again", async () => {
    const accounts: Record<string, string | undefined> = { a: "1", b: "2" };
    const w = createAccountWatch(async (s) => accounts[s]);
    await w.changed("a");
    await w.changed("b");
    accounts.a = undefined;
    w.handled("a", undefined);
    assert.equal(await w.changed("a"), false);
    assert.equal(await w.changed("b"), false);
  });

  it("finds the site in a token key and ignores other keys", () => {
    assert.equal(originOfKey("veolms.token:https://x.test"), "https://x.test");
    assert.equal(originOfKey("something.else"), undefined);
  });
});
