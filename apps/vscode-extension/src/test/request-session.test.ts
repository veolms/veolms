import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { MyServerState } from "../my-server.ts";
import { createRequestSession, REFUSED } from "../request-session.ts";

function setup(state: MyServerState = { running: false }) {
  const calls: string[] = [];
  const sent: [number, unknown][] = [];
  let st = state;
  let release: (() => void) | undefined;
  const server = {
    state: () => st,
    start: async (lab: { labKey: string }) =>
      void calls.push(`start ${lab.labKey}`),
    stop: () => void calls.push("stop"),
    stopOn: (e: string) => void calls.push(`stopOn ${e}`),
  };
  const s = createRequestSession({
    server,
    send: async (port, input) => {
      sent.push([port, input]);
      await new Promise<void>((r) => (release = r));
      return ["200 OK · 1 ms", "hi"];
    },
    changed: () => void calls.push("changed"),
  });
  return {
    s,
    calls,
    sent,
    set: (x: MyServerState) => (st = x),
    release: () => release?.(),
  };
}
const get = { method: "GET", path: "/", body: "" } as const;
const running = { running: true, labKey: "A", port: 4000, listening: true };

describe("request session: the learner's server is stopped when", () => {
  it("a check starts (and only says so when one ran)", () => {
    const t = setup();
    t.s.check();
    assert.deepEqual(t.calls, ["stopOn check"]);
  });
  it("moving to another lab still stops the server", () => {
    const t = setup();
    t.s.retarget();
    assert.deepEqual(t.calls, ["stopOn retarget"]);
  });
  it("the terminal closes", () => {
    const t = setup();
    t.s.terminalClosed();
    assert.deepEqual(t.calls, ["stopOn terminalClosed"]);
  });
  it("the account changes: server stopped, typed text and reply gone", async () => {
    const t = setup(running);
    t.s.draft("A", { ...get, path: "/mine" });
    t.s.accountChanged();
    assert.ok(t.calls.includes("stop"));
    assert.equal(t.s.view("A", false).path, "/");
    assert.equal(t.s.view("A", false).reply, undefined);
  });
  it("typing from the old account's page that arrives after the switch is dropped, until the box is drawn again", () => {
    const t = setup();
    t.s.accountChanged();
    t.s.draft("A", { ...get, path: "/secret-of-a" }, true);
    assert.equal(t.s.view("A", true).path, "/");
    t.s.draft("A", { ...get, path: "/mine" });
    assert.equal(t.s.view("A", true).path, "/mine");
  });
  it("a reply that comes after an account change is dropped", async () => {
    const t = setup(running);
    const p = t.s.send("A", get);
    t.s.accountChanged();
    t.release();
    await p;
    assert.equal(t.s.view("A", false).reply, undefined);
  });
});

describe("request session: sending", () => {
  it("goes only to the server of the lab on screen", async () => {
    const t = setup(running);
    await Promise.all([t.s.send("B", get), Promise.resolve()]);
    assert.equal(t.sent.length, 0);
    assert.match(t.s.view("B", false).reply?.[0] ?? "", /Start your server/);
  });
  it("goes to the port the runner chose, and keeps the reply", async () => {
    const t = setup(running);
    const p = t.s.send("A", get);
    assert.equal(t.s.view("A", true).busy, true);
    t.release();
    await p;
    assert.equal(t.sent[0]![0], 4000);
    assert.deepEqual(t.s.view("A", true).reply, ["200 OK · 1 ms", "hi"]);
    assert.equal(t.s.view("A", true).busy, false);
  });
  it("ignores a second send while one is in flight", async () => {
    const t = setup(running);
    const p = t.s.send("A", get);
    await t.s.send("A", get);
    t.release();
    await p;
    assert.equal(t.sent.length, 1);
  });
  it("says why when the request is not one we can send", async () => {
    const t = setup(running);
    await t.s.send("A", undefined);
    assert.deepEqual(t.s.view("A", true).reply, [REFUSED]);
    assert.equal(t.sent.length, 0);
  });
});

describe("request session: what was typed", () => {
  it("is kept per lab with its open state, and open follows the server by default", () => {
    const t = setup();
    assert.equal(t.s.view("A", false).open, undefined);
    t.s.draft("A", { ...get, path: "/x" }, true);
    t.s.draft("B", get, false);
    assert.equal(t.s.view("A", false).path, "/x");
    assert.equal(t.s.view("A", false).open, true);
    assert.equal(t.s.view("B", false).open, false);
  });
  it("start passes the lab to the runner", () => {
    const t = setup();
    t.s.start({ labKey: "A", folder: "/f", entry: "s.js" });
    assert.deepEqual(t.calls, ["start A"]);
  });
});
