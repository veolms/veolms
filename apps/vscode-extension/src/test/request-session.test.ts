import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseLabMessage } from "../lab-page.ts";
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
const web = { kind: "server" } as const;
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
    assert.equal(t.s.view("A", web).path, "/");
    assert.equal(t.s.view("A", web).reply, undefined);
  });
  it("typing from the old account's page that arrives after the switch is dropped, until the box is drawn again", () => {
    const t = setup();
    t.s.accountChanged();
    t.s.draft("A", { ...get, path: "/secret-of-a" }, true);
    assert.equal(t.s.view("A", web).path, "/");
    t.s.draft("A", { ...get, path: "/mine" });
    assert.equal(t.s.view("A", web).path, "/mine");
  });
  it("a reply that comes after an account change is dropped", async () => {
    const t = setup(running);
    const p = t.s.send("A", get);
    t.s.accountChanged();
    t.release();
    await p;
    assert.equal(t.s.view("A", web).reply, undefined);
  });
});

describe("request session: sending", () => {
  it("goes only to the server of the lab on screen", async () => {
    const t = setup(running);
    await Promise.all([t.s.send("B", get), Promise.resolve()]);
    assert.equal(t.sent.length, 0);
    assert.match(t.s.view("B", web).reply?.[0] ?? "", /Start your server/);
  });
  it("goes to the port the runner chose, and keeps the reply", async () => {
    const t = setup(running);
    const p = t.s.send("A", get);
    assert.equal(t.s.view("A", web).busy, true);
    t.release();
    await p;
    assert.equal(t.sent[0]![0], 4000);
    assert.deepEqual(t.s.view("A", web).reply, ["200 OK · 1 ms", "hi"]);
    assert.equal(t.s.view("A", web).busy, false);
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
    assert.deepEqual(t.s.view("A", web).reply, [REFUSED]);
    assert.equal(t.sent.length, 0);
  });
});

describe("request session: what was typed", () => {
  it("is kept per lab with its open state, and open follows the server by default", () => {
    const t = setup();
    assert.equal(t.s.view("A", web).open, undefined);
    t.s.draft("A", { ...get, path: "/x" }, true);
    t.s.draft("B", get, false);
    assert.equal(t.s.view("A", web).path, "/x");
    assert.equal(t.s.view("A", web).open, true);
    assert.equal(t.s.view("B", web).open, false);
  });
});

describe("request session: Send starts the server by itself", () => {
  /** A server that starts when asked, and listens (or not) once `up` is called. */
  function waiting() {
    const calls: string[] = [];
    const sent: unknown[] = [];
    let st: MyServerState = { running: false };
    let up: (end: MyServerState) => void = () => {};
    const s = createRequestSession({
      server: {
        state: () => st,
        start: (lab: { labKey: string }) => {
          calls.push(`start ${lab.labKey}`);
          st = { running: true, labKey: lab.labKey, port: 4000 };
          return new Promise<void>((done) => {
            up = (end) => {
              st = end;
              done();
            };
          });
        },
        stop: () => void (st = { running: false }),
        stopOn: () => void (st = { running: false }),
      },
      send: async (port, input) => {
        sent.push([port, input]);
        return ["200 OK · 1 ms", "hi"];
      },
      changed: () => {},
    });
    let code = "v1";
    const lab = {
      folder: "/f",
      entry: "s.js",
      save: async () => void calls.push("save"),
      code: async () => code,
    };
    const tick = () => new Promise((r) => setImmediate(r));
    return {
      s,
      calls,
      sent,
      lab,
      tick,
      up: (e: MyServerState) => up(e),
      edit: (next: string) => (code = next),
    };
  }

  it("saves, starts, waits until it listens, then sends", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    assert.deepEqual(t.calls, ["save", "start A"]);
    assert.equal(t.sent.length, 0);
    assert.equal(t.s.view("A", web).busy, true);
    t.up(running);
    await p;
    assert.deepEqual(t.sent, [[4000, get]]);
    assert.deepEqual(t.s.view("A", web).reply, ["200 OK · 1 ms", "hi"]);
    assert.equal(t.s.view("A", web).busy, false);
  });

  it("a server that is up is not started again while the code is unchanged", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    t.up(running);
    await p;
    await t.s.send("A", get, t.lab);
    // The files are saved first, so an unsaved edit counts as a change.
    assert.deepEqual(t.calls, ["save", "start A", "save"]);
    assert.equal(t.sent.length, 2);
  });

  it("a server that is up is started again first when the code changed", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    t.up(running);
    await p;
    t.edit("v2");
    const again = t.s.send("A", get, t.lab);
    await t.tick();
    assert.deepEqual(t.calls, ["save", "start A", "save", "start A"]);
    // Nothing goes to the old code.
    assert.equal(t.sent.length, 1);
    t.up(running);
    await again;
    assert.equal(t.sent.length, 2);
    // The new start is what the next send is compared with.
    await t.s.send("A", get, t.lab);
    assert.equal(t.calls.filter((c) => c === "start A").length, 2);
  });

  it("a server that never listens gives today's note and no request", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    t.up({
      ...running,
      listening: false,
      note: "Your server must listen on process.env.PORT",
    });
    await p;
    assert.equal(t.sent.length, 0);
    const view = t.s.view("A", web);
    assert.equal(view.note, "Your server must listen on process.env.PORT");
    assert.deepEqual(view.reply, []);
    assert.equal(view.busy, false);
  });

  it("a server that stops at once shows what it said", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    t.up({ running: false, ended: "ReferenceError: x is not defined" });
    await p;
    assert.equal(t.sent.length, 0);
    assert.deepEqual(t.s.view("A", web).reply, [
      "Your server stopped before it could answer. It said:",
      "ReferenceError: x is not defined",
    ]);
  });

  it("code that ends without a word is told how to be a server", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    t.up({ running: false, ended: "" });
    await p;
    const reply = t.s.view("A", web).reply!;
    assert.equal(reply.length, 1);
    assert.match(reply[0]!, /listen\(process\.env\.PORT\)/);
  });

  it("a server that breaks while answering shows what it said too", async () => {
    let state: MyServerState = running;
    const s = createRequestSession({
      server: {
        state: () => state,
        start: async () => {},
        stop: () => {},
        stopOn: () => {},
      },
      send: async () => {
        state = { running: false, labKey: "A", ended: "TypeError: boom" };
        return ["Your server stopped in the middle of its reply."];
      },
      changed: () => {},
    });
    await s.send("A", get);
    assert.deepEqual(s.view("A", web).reply, [
      "Your server stopped while it was answering. It said:",
      "TypeError: boom",
    ]);
  });

  it("a second press while waiting does nothing", async () => {
    const t = waiting();
    const p = t.s.send("A", get, t.lab);
    await t.tick();
    await t.s.send("A", get, t.lab);
    t.up(running);
    await p;
    assert.deepEqual(t.calls, ["save", "start A"]);
    assert.equal(t.sent.length, 1);
  });

  for (const [what, during] of [
    ["moving to another lab", "retarget"],
    ["a check", "check"],
    ["an account change", "accountChanged"],
  ] as const) {
    it(`${what} while waiting sends nothing`, async () => {
      const t = waiting();
      const p = t.s.send("A", get, t.lab);
      await t.tick();
      t.s[during]();
      t.up(running);
      await p;
      assert.equal(t.sent.length, 0);
      assert.ok(!t.s.view("A", web).busy);
    });

    it(`${what} while the files are saved starts nothing`, async () => {
      const t = waiting();
      const p = t.s.send("A", get, t.lab);
      t.s[during]();
      await p;
      assert.deepEqual(t.calls, ["save"]);
      assert.equal(t.sent.length, 0);
    });
  }

  it("a start that fails says so and can be tried again", async () => {
    const t = waiting();
    await t.s.send("A", get, {
      ...t.lab,
      save: async () => {
        throw new Error("disk");
      },
    });
    assert.match(t.s.view("A", web).reply?.[0] ?? "", /could not be started/);
    assert.equal(t.s.view("A", web).busy, false);
  });
});

describe("request session: what the page sends never costs the typed text", () => {
  const from = (
    t: ReturnType<typeof setup>,
    type: "draft" | "send",
    input: unknown,
  ) => {
    const m = parseLabMessage({ type, input }, [], 0);
    if (m?.type === "draft") t.s.draft("A", m.input);
    return m;
  };

  it("a POST body is still there after a look at GET", () => {
    const t = setup();
    from(t, "draft", { method: "POST", path: "/users", body: "Asha" });
    from(t, "draft", { method: "GET", path: "/users", body: "Asha" });
    assert.equal(t.s.view("A", web).body, "Asha");
  });

  for (const [what, path, body] of [
    ["an address with no slash", "users", "Asha"],
    ["a body over the limit", "/users", "a".repeat(20_001)],
    ["an address over the limit", `/${"a".repeat(2000)}`, "Asha"],
  ] as const)
    it(`${what}: the refused Send leaves the boxes as they were`, async () => {
      const t = setup(running);
      const input = { method: "POST", path, body };
      from(t, "draft", input);
      assert.equal(from(t, "send", input)?.type, "refused");
      await t.s.send("A", undefined);
      const view = t.s.view("A", web);
      assert.deepEqual([view.path, view.body], [path, body]);
      assert.deepEqual(view.reply, [REFUSED]);
    });
});

describe("request session: a try with no web server", () => {
  const call = {
    kind: "call",
    name: "greet",
    example: 'greet("Asha")',
  } as const;
  const typed = { ...get, text: 'greet("Ravi")' };
  const good = { ok: true, words: "Your code returned", value: "1" };

  it("starts with the example, until something else is typed", () => {
    const t = setup();
    assert.equal(t.s.view("A", call).text, 'greet("Asha")');
    t.s.draft("A", typed);
    assert.equal(t.s.view("A", call).text, 'greet("Ravi")');
    const asked = t.s.view("B", {
      kind: "request",
      fn: "handle",
      key: "path",
      method: "POST",
      path: "/login",
      body: false,
    });
    assert.deepEqual([asked.method, asked.path], ["POST", "/login"]);
  });

  it("runs what was typed once, starts no server, and keeps the result", async () => {
    const t = setup();
    const ran: unknown[] = [];
    let finish!: () => void;
    const p = t.s.tryIt("A", typed, async (input) => {
      ran.push(input);
      await new Promise<void>((r) => (finish = r));
      return good;
    });
    assert.equal(t.s.view("A", call).busy, true);
    await t.s.tryIt("A", typed, async () => assert.fail("a second press"));
    finish();
    await p;
    assert.deepEqual(ran, [typed]);
    assert.deepEqual(t.s.view("A", call).result, good);
    assert.equal(t.s.view("A", call).busy, false);
    assert.deepEqual(t.calls, ["changed", "changed"]);
  });

  it("a run that breaks says why; a refused one runs nothing", async () => {
    const t = setup();
    await t.s.tryIt("A", typed, async () => {
      throw new Error("Install Node.js first.");
    });
    const { result } = t.s.view("A", call);
    assert.deepEqual(
      [result?.ok, result?.note],
      [false, "Install Node.js first."],
    );
    await t.s.tryIt("A", undefined, async () => assert.fail("refused"));
    assert.match(t.s.view("A", call).result!.words, /too much/);
    // A pasted full address is kept in the box, and the reason is about that.
    t.s.draft("B", { ...typed, path: "http://localhost:3000/health" });
    await t.s.tryIt("B", undefined, async () => assert.fail("refused"));
    assert.match(t.s.view("B", call).result!.words, /Start the address with/);
  });

  it("a result that comes after an account change is dropped", async () => {
    const t = setup();
    let finish!: () => void;
    const p = t.s.tryIt("A", typed, async () => {
      await new Promise<void>((r) => (finish = r));
      return good;
    });
    t.s.accountChanged();
    finish();
    await p;
    assert.equal(t.s.view("A", call).result, undefined);
    assert.equal(t.s.view("A", call).text, 'greet("Asha")');
  });
});
