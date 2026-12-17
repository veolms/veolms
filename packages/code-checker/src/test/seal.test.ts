import assert from "node:assert/strict";
import { test } from "node:test";
import type { AttemptPlain } from "@veolms/contracts";
import { generateSealingKeyPair, openAttempt, sealAttempt } from "../seal.ts";

const plain: AttemptPlain = {
  attemptId: "01890a5d-ac96-774b-bcce-b302099a8057",
  assignmentId: "01890a5d-ac96-774b-bcce-b302099a8058",
  versionId: "01890a5d-ac96-774b-bcce-b302099a8059",
  suiteHash: "abc123",
  files: [{ path: "index.js", content: "console.log(1)" }],
  results: [{ id: "t1", passed: true, ms: 3 }],
  durationMs: 1200,
  madeAt: "2026-12-17T10:00:00.000Z",
  nodeVersion: "v24.0.0",
};

test("a sealed attempt opens with the matching private key and gives back the same attempt", () => {
  const { publicKey, privateKey } = generateSealingKeyPair();
  const env = sealAttempt(plain, { kid: "k1", publicKey });
  assert.deepEqual(openAttempt(env, { k1: privateKey }), plain);
});

test("changing one byte of the sealed text makes it refuse to open", () => {
  const { publicKey, privateKey } = generateSealingKeyPair();
  const env = sealAttempt(plain, { kid: "k1", publicKey });
  const ct = Buffer.from(env.ct, "base64url");
  ct[0] = ct[0]! ^ 1;
  assert.throws(
    () =>
      openAttempt({ ...env, ct: ct.toString("base64url") }, { k1: privateKey }),
    { code: "BROKEN" },
  );
});

test("an envelope for a key the server does not hold is refused", () => {
  const { publicKey, privateKey } = generateSealingKeyPair();
  const env = sealAttempt(plain, { kid: "k1", publicKey });
  assert.throws(() => openAttempt(env, { other: privateKey }), {
    code: "UNKNOWN_KEY",
  });
});

test("two seals of the same attempt differ", () => {
  const { publicKey } = generateSealingKeyPair();
  const a = sealAttempt(plain, { kid: "k1", publicKey });
  const b = sealAttempt(plain, { kid: "k1", publicKey });
  assert.notEqual(a.ct, b.ct);
  assert.notEqual(a.epk, b.epk);
  assert.notEqual(a.iv, b.iv);
});

const flip = (b64: string) => {
  const b = Buffer.from(b64, "base64url");
  b[0] = b[0]! ^ 1;
  return b.toString("base64url");
};

test("a changed tag, a changed iv or a truncated tag is refused", () => {
  const { publicKey, privateKey } = generateSealingKeyPair();
  const env = sealAttempt(plain, { kid: "k1", publicKey });
  const keys = { k1: privateKey };
  for (const bad of [
    { ...env, tag: flip(env.tag) },
    { ...env, iv: flip(env.iv) },
    {
      ...env,
      tag: Buffer.from(env.tag, "base64url")
        .subarray(0, 4)
        .toString("base64url"),
    },
  ])
    assert.throws(() => openAttempt(bad, keys), { code: "BROKEN" });
});

test("a swapped kid or a wrong private key under the right kid is refused", () => {
  const a = generateSealingKeyPair();
  const b = generateSealingKeyPair();
  const env = sealAttempt(plain, { kid: "k1", publicKey: a.publicKey });
  assert.throws(
    () =>
      openAttempt(
        { ...env, kid: "k2" },
        { k1: a.privateKey, k2: a.privateKey },
      ),
    { code: "BROKEN" },
  );
  assert.throws(() => openAttempt(env, { k1: b.privateKey }), {
    code: "BROKEN",
  });
});
