import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createPtyCore, findLinks } from "../check-terminal.ts";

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
  it("findLinks matches only listed files", () => {
    const links = findLinks("x server.js:10 and other.js:3", ["server.js"]);
    assert.deepEqual(links, [
      { startIndex: 2, length: 12, path: "server.js", line: 10 },
    ]);
  });
});
