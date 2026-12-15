import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import { parentWatchdogCommand, runProcess } from "./process.ts";

const posix = process.platform !== "win32";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return check();
}

describe("parentWatchdogCommand", () => {
  it("runs the program through /bin/sh with its arguments untouched", () => {
    const command = parentWatchdogCommand("nice", [
      "-n",
      "10",
      "ffmpeg",
      "a b",
    ]);
    assert.equal(command.cmd, "/bin/sh");
    assert.equal(command.args[0], "-c");
    assert.deepEqual(command.args.slice(2), [
      "veolms-watchdog",
      "nice",
      "-n",
      "10",
      "ffmpeg",
      "a b",
    ]);
  });
});

describe("runProcess with dieWithParent", { skip: !posix }, () => {
  it("passes stdout, stderr and the exit code through", async () => {
    const result = await runProcess(
      "sh",
      ["-c", "echo out; echo err >&2; exit 3"],
      { dieWithParent: true },
    );
    assert.equal(result.stdout, "out\n");
    assert.equal(result.stderr, "err\n");
    assert.equal(result.code, 3);
  });

  it("stops the program when aborted", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const running = runProcess("sleep", ["30"], {
      dieWithParent: true,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 200);
    const result = await running;
    assert.equal(result.aborted, true);
    assert.notEqual(result.code, 0);
    assert.ok(Date.now() - started < 5000);
  });

  it("stops the program when the parent is SIGKILLed", async () => {
    // A parent Node process runs `sleep` under the watchdog, prints the
    // sleep's pid, and is then killed with SIGKILL.
    const script = `
      import { runProcess } from ${JSON.stringify(new URL("./process.ts", import.meta.url).href)};
      void runProcess("sh", ["-c", "echo $$; exec sleep 60"], {
        dieWithParent: true,
        onStdout: (text) => process.stdout.write(text),
      });
    `;
    const parent = spawn(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    const pid = await new Promise<number>((resolve, reject) => {
      parent.stdout.once("data", (chunk: Buffer) =>
        resolve(Number(chunk.toString().trim())),
      );
      parent.once("error", reject);
    });
    assert.ok(pid > 0 && alive(pid), "the program runs");
    parent.kill("SIGKILL");
    const stopped = await waitFor(() => !alive(pid), 4000);
    if (!stopped) process.kill(pid, "SIGKILL");
    assert.ok(stopped, "the program stopped after its parent was killed");
  });
});
