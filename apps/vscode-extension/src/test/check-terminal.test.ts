import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createPtyCore, findLinks, terminalLinks } from "../check-terminal.ts";
import { createLazyTerminal } from "../lazy-terminal.ts";

describe("check terminal", () => {
  it("runProgram prints the start line, output, takes input, stops after waitMs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-ct-"));
    try {
      await writeFile(
        join(dir, "server.js"),
        'console.log("port=" + process.env.PORT + " host=" + process.env.HOST);\nprocess.stdin.on("data", d => console.log("got:" + d.toString().trim()));\nsetInterval(() => {}, 1000);',
      );
      const core = createPtyCore();
      let out = "";
      core.onData((s) => (out += s));
      core.opened();
      const t0 = Date.now();
      const p = core.runProgram({
        node: process.execPath,
        folder: dir,
        entry: "server.js",
        port: 41873,
        waitMs: 1500,
        signal: new AbortController().signal,
      });
      setTimeout(() => core.handleInput("hi\n"), 700);
      await p;
      assert.ok(Date.now() - t0 >= 1400);
      assert.ok(
        out.includes(
          "› node server.js   (started by ProCodrr, port 41873)\r\n",
        ),
        out,
      );
      assert.ok(out.includes("port=41873 host=127.0.0.1\r\n"), out);
      assert.ok(out.includes("got:hi"), out);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("abort stops the program early", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-ct-"));
    try {
      await writeFile(join(dir, "a.js"), "setInterval(() => {}, 1000);");
      const ac = new AbortController();
      const core = createPtyCore();
      const t0 = Date.now();
      const p = core.runProgram({
        node: process.execPath,
        folder: dir,
        entry: "a.js",
        port: 1,
        waitMs: 10000,
        signal: ac.signal,
      });
      setTimeout(() => ac.abort(), 300);
      await p;
      assert.ok(Date.now() - t0 < 5000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("typing is echoed only while a program runs; backspace erases one character", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-ct-"));
    try {
      await writeFile(
        join(dir, "e.js"),
        'process.stdin.on("data", d => console.log("got:" + JSON.stringify(d.toString())));\nsetInterval(() => {}, 1000);',
      );
      const core = createPtyCore();
      let out = "";
      core.onData((s) => (out += s));
      core.opened();
      core.handleInput("zz\x7f\x03");
      assert.equal(out, "", "nothing echoed with no program");
      const p = core.runProgram({
        node: process.execPath,
        folder: dir,
        entry: "e.js",
        port: 1,
        waitMs: 1500,
        signal: new AbortController().signal,
      });
      out = "";
      setTimeout(() => core.handleInput("ab\x7fc\r"), 600);
      await p;
      assert.ok(out.includes("ab\b \bc\r\n"), JSON.stringify(out));
      assert.ok(out.includes('got:"ac\\n"'), JSON.stringify(out));
      assert.ok(!out.includes("\x7f"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("Ctrl+C kills the program and tells the listener", async () => {
    const dir = await mkdtemp(join(tmpdir(), "procodrr-ct-"));
    try {
      await writeFile(join(dir, "a.js"), "setInterval(() => {}, 1000);");
      const core = createPtyCore();
      let out = "";
      let interrupted = 0;
      core.onData((s) => (out += s));
      core.opened();
      core.onInterrupt(() => interrupted++);
      const t0 = Date.now();
      const p = core.runProgram({
        node: process.execPath,
        folder: dir,
        entry: "a.js",
        port: 1,
        waitMs: 10000,
        signal: new AbortController().signal,
      });
      setTimeout(() => core.handleInput("\x03"), 400);
      await p;
      assert.ok(Date.now() - t0 < 5000, "the program kept running");
      assert.equal(interrupted, 1);
      assert.ok(out.includes("^C"), JSON.stringify(out));
      core.handleInput("\x03"); // no program: still tells the listener, echoes nothing more
      assert.equal(interrupted, 2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("a clear before the terminal opens drops the run held so far", () => {
    const core = createPtyCore();
    let out = "";
    core.onData((s) => (out += s));
    core.write(["first run"]);
    core.clear();
    core.write(["second run"]);
    core.opened();
    assert.ok(!out.includes("first run"), JSON.stringify(out));
    assert.ok(out.endsWith("second run\r\n"), JSON.stringify(out));
  });
  it("lines written before the terminal opens come out in order when it opens", () => {
    const core = createPtyCore();
    let out = "";
    core.onData((s) => (out += s));
    core.write(["a"]);
    core.write(["b"]);
    assert.equal(out, "");
    core.opened();
    assert.equal(out, "a\r\nb\r\n");
    core.write(["c"]);
    assert.equal(out, "a\r\nb\r\nc\r\n");
  });
  it("findLinks matches only listed files", () => {
    const links = findLinks("x server.js:10 and other.js:3", ["server.js"]);
    assert.deepEqual(links, [
      { startIndex: 2, length: 12, path: "server.js", line: 10 },
    ]);
  });

  describe("terminalLinks", () => {
    const lab = { folder: join("c", "lab"), files: ["index.js"] };
    it("links are only for our terminal", () => {
      assert.deepEqual(terminalLinks("index.js:2", false, lab), []);
      assert.deepEqual(terminalLinks("index.js:2", true, undefined), []);
    });
    it("a listed file links under the lab's folder", () => {
      const [l, ...rest] = terminalLinks("at index.js:2", true, lab);
      assert.equal(rest.length, 0);
      assert.equal(l!.path, join(lab.folder, "index.js"));
      assert.equal(l!.line, 2);
      assert.equal(l!.startIndex, 3);
    });
    it("names outside the lab's file list never link", () => {
      for (const t of [
        "../other.js:1",
        "node_modules/a.js:2",
        "C:/Windows/win.ini:1",
        "/etc/passwd:1",
      ])
        assert.deepEqual(terminalLinks(t, true, lab), [], t);
    });
    it("a listed name that climbs out of the folder never links", () => {
      const bad = { folder: lab.folder, files: ["../x.js", "/abs/y.js"] };
      assert.deepEqual(terminalLinks("../x.js:1 /abs/y.js:2", true, bad), []);
    });
    it("links use the lab now in the terminal", () => {
      const a = { folder: join("c", "a"), files: ["index.js"] };
      const b = { folder: join("c", "b"), files: ["index.js"] };
      assert.equal(
        terminalLinks("index.js:1", true, b)[0]!.path,
        join("c", "b", "index.js"),
      );
      assert.equal(
        terminalLinks("index.js:1", true, a)[0]!.path,
        join("c", "a", "index.js"),
      );
    });
  });
  it("registering the link provider does not open the terminal", () => {
    let made = 0;
    const lazy = createLazyTerminal(() => {
      made++;
      throw new Error("must not be made");
    });
    const p = lazy.linkProvider(() => ({ folder: "c", files: ["index.js"] }));
    const out = p.provideTerminalLinks(
      {
        line: "index.js:1",
        terminal: {},
      } as never,
      undefined as never,
    );
    assert.deepEqual(out, []);
    assert.equal(made, 0);
  });
  it("links work for a terminal made again after the learner closed it", () => {
    const lab = { folder: join("c", "lab"), files: ["index.js"] };
    const mine = {};
    const lazy = createLazyTerminal(
      () =>
        ({
          owns: (t: unknown) => t === mine,
          show() {},
          linkProvider: () => ({}),
        }) as never,
    );
    lazy.show();
    const p = lazy.linkProvider(() => lab);
    const c = (terminal: object) => ({ line: "index.js:4", terminal }) as never;
    assert.equal(
      (p.provideTerminalLinks(c(mine), undefined as never) as unknown[]).length,
      1,
    );
    assert.equal(
      (p.provideTerminalLinks(c({}), undefined as never) as unknown[]).length,
      0,
    );
  });
});
