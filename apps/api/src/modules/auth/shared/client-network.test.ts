import assert from "node:assert/strict";
import { test } from "node:test";

import { clientNetworkKey } from "./client-network.ts";

await test("an IPv4 address is counted as itself", () => {
  assert.equal(clientNetworkKey("203.0.113.5"), "203.0.113.5");
  assert.equal(clientNetworkKey("::ffff:203.0.113.5"), "203.0.113.5");
});

await test("every address of one IPv6 /64 is counted together", () => {
  const key = "2409:40c1:3109:ab::/64";
  assert.equal(clientNetworkKey("2409:40c1:3109:ab:1:2:3:4"), key);
  assert.equal(
    clientNetworkKey("2409:40c1:3109:00ab:ffff:ffff:ffff:ffff"),
    key,
  );
  assert.equal(clientNetworkKey("2409:40c1:3109:ab::1"), key);
  assert.notEqual(clientNetworkKey("2409:40c1:3109:ac::1"), key);
});

await test("short forms expand to the right network", () => {
  assert.equal(clientNetworkKey("::1"), "0:0:0:0::/64");
  assert.equal(clientNetworkKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(clientNetworkKey("fe80::1%eth0"), "fe80:0:0:0::/64");
});

await test("anything that is not an address is left alone", () => {
  assert.equal(clientNetworkKey("not-an-ip"), "not-an-ip");
});
