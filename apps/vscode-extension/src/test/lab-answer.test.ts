import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError, WrongAccountError } from "../api.ts";
import { fetchAnswer } from "../lab-answer.ts";

const SITE = "https://learn.example.com";
const state = {
  attempts: 3,
  failedAttempts: 3,
  passed: false,
  firstPassedAt: null,
  solutionViewed: true,
  solutionAvailable: true,
  bestSolveSeconds: null,
};
const reply = { files: [{ path: "a.js", content: "x" }], editorial: "", state };

function deps(post: () => Promise<unknown>, accounts: (string | undefined)[]) {
  const calls: string[] = [];
  let i = 0;
  return {
    calls,
    deps: {
      api: {
        account: async () => accounts[Math.min(i++, accounts.length - 1)],
        post: async (...a: unknown[]) => {
          calls.push(`post ${a[1]} as ${a[4]}`);
          return post() as never;
        },
      },
      flush: async () => void calls.push("flush"),
    },
  };
}

describe("fetchAnswer", () => {
  it("sends the queued attempts first, then asks as the signed-in account", async () => {
    const t = deps(async () => reply, ["A"]);
    const r = await fetchAnswer(t.deps, SITE, "id 1");
    assert.deepEqual(t.calls, [
      "flush",
      "post /coding-assignments/id%201/solution as A",
    ]);
    assert.deepEqual(r, {
      kind: "answer",
      files: reply.files,
      state,
      account: "A",
    });
  });
  it("shows the server's own words for a refusal", async () => {
    const text = "The solution opens after 3 attempts, or once you pass.";
    const t = deps(async () => {
      throw new ApiError(403, "x", "CODING_SOLUTION_LOCKED", text);
    }, ["A"]);
    assert.deepEqual(await fetchAnswer(t.deps, SITE, "i"), {
      kind: "message",
      text,
    });
  });
  it("offline says it needs the internet; other failures say try again", async () => {
    const off = deps(async () => {
      throw new ApiError(0, "x");
    }, ["A"]);
    assert.deepEqual(await fetchAnswer(off.deps, SITE, "i"), {
      kind: "message",
      text: "See the answer needs the internet.",
    });
    for (const e of [new ApiError(500, "x"), new Error("boom")]) {
      const t = deps(async () => {
        throw e;
      }, ["A"]);
      assert.deepEqual(await fetchAnswer(t.deps, SITE, "i"), {
        kind: "message",
        text: "Could not open the answer. Try again.",
      });
    }
  });
  it("signed out: asks for sign-in and sends nothing", async () => {
    const t = deps(async () => reply, [undefined]);
    assert.deepEqual(await fetchAnswer(t.deps, SITE, "i"), {
      kind: "message",
      text: "Sign in to see the answer.",
    });
    assert.deepEqual(t.calls, []);
  });
  it("a switch before sending shows nothing", async () => {
    const t = deps(async () => {
      throw new WrongAccountError(SITE);
    }, ["A"]);
    assert.equal(await fetchAnswer(t.deps, SITE, "i"), undefined);
  });
  it("a reply that arrives after the account changed is dropped", async () => {
    // A when asked, B when the reply lands.
    const t = deps(async () => reply, ["A", "B"]);
    assert.equal(await fetchAnswer(t.deps, SITE, "i"), undefined);
    const e = deps(async () => {
      throw new ApiError(403, "x", "C", "locked");
    }, ["A", "B"]);
    assert.equal(await fetchAnswer(e.deps, SITE, "i"), undefined);
  });
});
