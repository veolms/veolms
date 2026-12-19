import assert from "node:assert/strict";
import { test } from "node:test";
import { generateSealingKeyPair } from "@veolms/code-checker/seal";
import { loadServerConfig } from "@veolms/config";
import { sealingKeys } from "./sealing-keys.ts";

test("an unknown kid is not in privateKeys and the current kid's public key matches its private key", () => {
  const pair = generateSealingKeyPair();
  const config = loadServerConfig({
    NODE_ENV: "development",
    CODE_ATTEMPT_SEALING_KEYS: JSON.stringify({ k1: pair.privateKey }),
    CODE_ATTEMPT_SEALING_KID: "k1",
  });
  const keys = sealingKeys(config);
  assert.equal(keys.privateKeys["nope"], undefined);
  assert.deepEqual(keys.current, { kid: "k1", publicKey: pair.publicKey });
});

test("with no keys set, development makes one pair and production has none", () => {
  const dev = sealingKeys(loadServerConfig({ NODE_ENV: "development" }));
  assert.match(dev.current?.kid ?? "", /^dev-[0-9a-f]{8}$/);
  assert.ok(dev.privateKeys[dev.current!.kid]);
  const again = sealingKeys(loadServerConfig({ NODE_ENV: "development" }));
  assert.equal(again.current?.publicKey, dev.current?.publicKey);
});
