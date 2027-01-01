import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createLinkToken,
  linkKey,
  linkPlace,
  readLinkToken,
  type LinkClaims,
} from "./campaign-links.ts";

const claims: LinkClaims = {
  kind: "recipient",
  id: "0198c5a2-7a51-7c11-9d2e-5f0b7f6a1c22",
  place: 2,
};

await test("a link token names one person's row and button", () => {
  const token = createLinkToken(claims, "secret");
  assert.equal(token.length, 40);
  assert.match(token, /^[\w-]+$/u);
  assert.deepEqual(readLinkToken(token, "secret"), claims);
});

await test("a token that was changed or signed elsewhere is refused", () => {
  const token = createLinkToken(claims, "secret");
  assert.equal(readLinkToken(token, "another secret"), null);
  assert.equal(readLinkToken(`_${token.slice(1)}`, "secret"), null);
  assert.equal(readLinkToken("", "secret"), null);
  assert.equal(readLinkToken("not a token", "secret"), null);
});

await test("every button has its own place", () => {
  assert.deepEqual(
    ["button.0", "button.9", "card.0.button.0", "card.9.button.1"].map((key) =>
      linkKey(linkPlace(key)),
    ),
    ["button.0", "button.9", "card.0.button.0", "card.9.button.1"],
  );
  assert.throws(() => linkPlace("body.first_name"));
});
