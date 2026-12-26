/**
 * "Copy short link" on staff pages: who may make a `/s/<code>` link and open
 * it, the same address giving the same code, and what a link may lead to.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { client: learner } = await signedUpLearner(flow, "pagelinks");
const visitor = flow.visitor();
test.after(() => flow.close());

const MARK = `diwali${process.pid}${Math.floor(Math.random() * 1e6)}`;
const PATH = `/coupons?q=${MARK}&status=active`;

const make = (path: string, client = admin) =>
  client.post<{ code: string }>("/v1/short-links", { path });
const open = (code: string, client = admin) =>
  client.get<{ path: string }>(`/v1/short-links/${code}`);

async function codeFor(path: string): Promise<string> {
  const made = await make(path);
  assert.equal(made.status, 200, JSON.stringify(made.body.error));
  return made.body.data!.code;
}

test("a link is made once per address and leads back to it", async () => {
  const code = await codeFor(PATH);
  assert.match(code, /^[a-hjkmnp-z2-9]{5}$/);
  assert.equal(await codeFor(PATH), code, "the same address, the same code");
  assert.notEqual(await codeFor(`${PATH}&sort=-newest`), code);

  const opened = await open(code);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body.data, { path: PATH });
  assert.equal((await open(code.toUpperCase())).status, 200);
});

test("only pages of the list can be linked to", async () => {
  for (const path of [
    "https://evil.example/coupons",
    "//evil.example/coupons",
    "/\\evil.example/coupons",
    "/coupons\\evil",
    "coupons",
    "/",
    "/settings",
    "/Coupons",
    "/coupons/../settings",
    "/.//evil.example",
    `/coupons?q=${"a".repeat(2500)}`,
    // Short enough as sent, too long once encoded.
    `/coupons?q=${"क".repeat(400)}`,
  ]) {
    const made = await make(path);
    assert.equal(made.status, 400, `${path} answered ${made.status}`);
  }
});

test("a long search in any script fits", async () => {
  const path = `/coupons?q=${encodeURIComponent("क".repeat(200))}&status=active`;
  assert.deepEqual((await open(await codeFor(path))).body.data, { path });
});

test("a visitor who is not signed in can neither make nor open one", async () => {
  const code = await codeFor(PATH);
  assert.equal((await make(PATH, visitor)).status, 401);
  assert.equal((await open(code, visitor)).status, 401);
});

test("without the coupon permission no link is made and no address is told", async () => {
  const code = await codeFor(PATH);
  assert.equal((await make(PATH, learner)).status, 403);
  const opened = await open(code, learner);
  assert.equal(opened.status, 403);
  assert.ok(!JSON.stringify(opened.body).includes(MARK), "the search is kept");
});

test("an unknown code is not found", async () => {
  for (const client of [admin, learner]) {
    assert.equal((await open("zzzz0", client)).status, 404);
  }
});

test("a code already taken is not given out again", async (t) => {
  const real = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  let taken = 0;
  // The next code made is "hhhhh".
  t.mock.method(
    globalThis.crypto,
    "getRandomValues",
    (array: Uint8Array<ArrayBuffer>) => {
      if (array.length === 5 && taken > 0) {
        taken -= 1;
        return array.fill(7);
      }
      return real(array);
    },
  );
  taken = 1;
  const first = await codeFor(`${PATH}&n=1`);
  taken = 1;
  const second = await codeFor(`${PATH}&n=2`);
  assert.equal(taken, 0, "the taken code was tried");
  assert.notEqual(second, first);
  assert.deepEqual((await open(second)).body.data, { path: `${PATH}&n=2` });
});
