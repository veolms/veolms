import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createPtyCore } from "../check-terminal.ts";
import { createMyServer } from "../my-server.ts";
import { sendRequest } from "../request-box.ts";

const freePort = () =>
  new Promise<number>((res) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });
const isOpen = (port: number) =>
  new Promise<boolean>((res) => {
    const c = connect(port, "127.0.0.1");
    c.once("connect", () => (c.destroy(), res(true)));
    c.once("error", () => res(false));
  });
const until = async (f: () => Promise<boolean> | boolean, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await f()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

const SERVER = `require("http").createServer((q,s)=>s.end("up")).listen(process.env.PORT, process.env.HOST);`;
async function setup(code = SERVER) {
  const dir = await mkdtemp(join(tmpdir(), "procodrr-ms-"));
  await writeFile(join(dir, "server.js"), code);
  const core = createPtyCore();
  let shown = 0;
  const ms = createMyServer({
    terminal: { show: () => void shown++, runProgram: core.runProgram },
    freePort,
    nodePath: async () => process.execPath,
  });
  const lab = { labKey: "a", folder: dir, entry: "server.js" };
  const cleanup = async () => {
    const port = ms.state().port;
    ms.stop();
    if (port) await until(async () => !(await isOpen(port)));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  };
  return { ms, lab, dir, cleanup, shown: () => shown };
}

describe("my server", () => {
  it("start probes it listening, answers a request, stop frees the port", async () => {
    const { ms, lab, cleanup, shown } = await setup();
    try {
      await ms.start(lab);
      const st = ms.state();
      assert.equal(shown(), 0); // the reply is on the page: no terminal opens by itself
      assert.equal(st.running, true);
      assert.equal(st.listening, true);
      assert.equal(st.labKey, "a");
      const r = await sendRequest({ fetch }, st.port!, {
        method: "GET",
        path: "/",
        body: "",
      });
      assert.equal((r as { body: string }).body, "up");
      ms.stop();
      assert.equal(ms.state().running, false);
      assert.ok(await until(async () => !(await isOpen(st.port!))));
    } finally {
      await cleanup();
    }
  });
  it("sees the server soon after it starts listening", async () => {
    let probes = 0;
    const ms = createMyServer({
      terminal: { show() {}, runProgram: () => new Promise<string>(() => {}) },
      freePort: async () => 1,
      nodePath: async () => "node",
      probe: async () => ++probes === 8, // listening at the eighth look
    });
    const began = Date.now();
    await ms.start({ labKey: "a", folder: "f", entry: "server.js" });
    assert.equal(ms.state().listening, true);
    // Seven waits: 0.7 s at 100 ms each, about 0.2 s at 25 ms.
    assert.ok(Date.now() - began < 500, `took ${Date.now() - began} ms`);
    ms.stop();
  });
  it("a second start stops the first", async () => {
    const { ms, lab, cleanup } = await setup();
    try {
      await ms.start(lab);
      const first = ms.state().port!;
      await ms.start(lab);
      const second = ms.state().port!;
      assert.ok(await until(async () => !(await isOpen(first))));
      assert.equal(await isOpen(second), true);
    } finally {
      await cleanup();
    }
  });
  for (const ev of ["check", "retarget", "terminalClosed"] as const)
    it(`stopOn(${ev}) frees the port`, async () => {
      const { ms, lab, cleanup } = await setup();
      try {
        await ms.start(lab);
        const port = ms.state().port!;
        ms.stopOn(ev);
        assert.equal(ms.state().running, false);
        assert.ok(await until(async () => !(await isOpen(port))));
        if (ev === "check")
          assert.equal(
            ms.state().note,
            "Your server was stopped for the check.",
          );
        else assert.equal(ms.state().note, undefined);
      } finally {
        await cleanup();
      }
    });
  it("stopOn(check) with nothing running leaves no note", async () => {
    const { ms, cleanup } = await setup();
    try {
      ms.stopOn("check");
      assert.equal(ms.state().note, undefined);
    } finally {
      await cleanup();
    }
  });
  it("a server that exits by itself shows as stopped", async () => {
    const { ms, lab, cleanup, shown } = await setup(
      `console.log("bye"); setTimeout(()=>process.exit(0), 300);`,
    );
    try {
      let fired = 0;
      ms.onChange(() => fired++);
      await ms.start(lab);
      assert.ok(await until(() => !ms.state().running));
      assert.ok(fired > 0);
      assert.ok(shown() > 0); // why it ended is in the terminal
      assert.equal(ms.state().ended, "bye"); // and on the page
      ms.stop();
      assert.equal(ms.state().ended, undefined);
    } finally {
      await cleanup();
    }
  });
  it("a program that never listens says so", { timeout: 15000 }, async () => {
    const { ms, lab, cleanup } = await setup(`setInterval(()=>{},1000);`);
    try {
      await ms.start(lab);
      assert.equal(ms.state().listening, false);
      assert.equal(
        ms.state().note,
        "Your code is running, but not on the port it was given. Use listen(process.env.PORT).",
      );
    } finally {
      await cleanup();
    }
  });
});
