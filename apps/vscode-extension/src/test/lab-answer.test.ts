import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError, WrongAccountError } from "../api.ts";
import { createHelp, createNote, fetchAnswer } from "../lab-answer.ts";
import { LabFilesError } from "../lab-read.ts";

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

describe("createHelp", () => {
  const known = {
    failedAttempts: 0,
    passed: false,
    solutionAvailable: false,
  };
  const help = {
    policy: "after_failed_submits" as const,
    after: 2,
    hasEditorial: false,
  };
  function make(over: {
    fetch?: () => Promise<Awaited<ReturnType<typeof fetchAnswer>>>;
    online?: boolean;
    compare?: boolean | Error;
    isCurrent?: boolean;
  }) {
    const log: string[] = [];
    const h = createHelp({
      fetchAnswer: async () => {
        log.push("fetch");
        return over.fetch ? over.fetch() : undefined;
      },
      writeState: async (account, s) =>
        void log.push(`write ${account} ${s.failedAttempts}`),
      compare: async (files, account) => {
        log.push(`compare ${files.length} ${account}`);
        if (over.compare instanceof Error) throw over.compare;
        return over.compare ?? true;
      },
      show: (t) => void log.push(`show ${t}`),
      online: () => over.online ?? true,
      isCurrent: () => over.isCurrent ?? true,
    });
    return { h, log };
  }
  const input = (k = known) => ({
    help,
    hints: [{ id: "h1", unlockAfterFailedSubmits: 1, body: "b" }],
    attempts: [],
    known: k,
  });

  it("building or refreshing the model never fetches the answer", () => {
    const { h, log } = make({});
    const k = { ...known, failedAttempts: 2 };
    h.model(input(k));
    h.model(input(k));
    assert.deepEqual(log, []);
  });
  it("the answer is ready on the server's count; local failed runs do not open it, they do open hints", () => {
    const { h } = make({});
    const failed = [{ passed: 0, total: 2, status: "confirmed" as const }];
    const m = h.model({ ...input(), attempts: failed as never });
    assert.equal(m.answer?.state, "locked");
    assert.equal(m.hints[0]?.body, "b");
    assert.equal(
      h.model(input({ ...known, failedAttempts: 2 })).answer?.state,
      "ready",
    );
  });
  it("ready and offline gives the offline state", () => {
    const { h } = make({ online: false });
    assert.equal(
      h.model(input({ ...known, failedAttempts: 2 })).answer?.state,
      "offline",
    );
  });
  it("only a click fetches: it stores under the reply's account, then compares", async () => {
    const { h, log } = make({
      fetch: async () => ({
        kind: "answer",
        files: reply.files,
        state: { ...state, failedAttempts: 4 },
        account: "A",
      }),
    });
    await h.click();
    assert.deepEqual(log, ["fetch", "write A 4", "compare 1 A"]);
  });
  it("says so when the answer has no file to compare, and relays a message", async () => {
    const a = make({
      compare: false,
      fetch: async () => ({ kind: "answer", files: [], state, account: "A" }),
    });
    await a.h.click();
    assert.equal(a.log.at(-1), "show This answer has no file to compare.");
    const m = make({
      fetch: async () => ({ kind: "message", text: "locked" }),
    });
    await m.h.click();
    assert.deepEqual(m.log, ["fetch", "show locked"]);
  });
  it("lab files that cannot be read are said, not swallowed", async () => {
    const a = make({
      compare: new LabFilesError("This lab's files are missing."),
      fetch: async () => ({ kind: "answer", files: [], state, account: "A" }),
    });
    await a.h.click();
    assert.equal(a.log.at(-1), "show This lab's files are missing.");
    const other = make({
      compare: new Error("boom"),
      fetch: async () => ({ kind: "answer", files: [], state, account: "A" }),
    });
    await assert.rejects(other.h.click(), /boom/);
  });
  it("a dropped reply (account changed) writes, compares and shows nothing", async () => {
    const { h, log } = make({ fetch: async () => undefined });
    await h.click();
    assert.deepEqual(log, ["fetch"]);
  });
});

describe("createHelp after a lab switch", () => {
  it("fetches and stores, but does not compare once another lab is on screen", async () => {
    const log: string[] = [];
    const h = createHelp({
      fetchAnswer: async () => ({
        kind: "answer",
        files: reply.files,
        state,
        account: "A",
      }),
      writeState: async () => void log.push("write"),
      compare: async () => (log.push("compare"), true),
      show: (t) => void log.push(`show ${t}`),
      online: () => true,
      isCurrent: () => false,
    });
    await h.click();
    assert.deepEqual(log, ["write"]);
  });
});

describe("createNote", () => {
  it("shows only for its lab and account, and is gone after clear", () => {
    const n = createNote();
    n.set("lab1", "A", "locked");
    assert.equal(n.get("lab1", "A"), "locked");
    assert.equal(n.get("lab2", "A"), undefined);
    assert.equal(n.get("lab1", "B"), undefined);
    n.clear();
    assert.equal(n.get("lab1", "A"), undefined);
  });
});
