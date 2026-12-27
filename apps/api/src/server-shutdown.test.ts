import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { createInterface } from "node:readline";
import { describe, test, type TestContext } from "node:test";

async function startServer(t: TestContext, env: NodeJS.ProcessEnv = {}) {
  const child = fork(new URL("./server-shutdown.fixture.ts", import.meta.url), {
    execArgv: [],
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  t.after(() => child.kill("SIGKILL"));
  const exited = once(child, "exit");

  const lines: string[] = [];
  const waiting: (() => void)[] = [];
  createInterface({ input: child.stdout! }).on("line", (line) => {
    lines.push(line);
    for (const check of waiting) check();
  });
  const line = (start: string) =>
    new Promise<string>((resolve) => {
      const check = () => {
        const found = lines.find((each) => each.startsWith(start));
        if (found) resolve(found);
      };
      waiting.push(check);
      check();
    });

  const port = (await line("port ")).slice("port ".length);

  return {
    line,
    port: Number(port),
    url: (path: string) => `http://127.0.0.1:${port}${path}`,
    shutdown: () => child.send("shutdown"),
    /** How the process ended, and how long after this call. */
    async ended() {
      const from = Date.now();
      const [code] = await exited;
      if (!child.stdout!.readableEnded) await once(child.stdout!, "end");
      return { code, ms: Date.now() - from, lines };
    },
  };
}

function get(url: string) {
  return new Promise<http.IncomingMessage>((resolve, reject) => {
    http.get(url, resolve).on("error", reject);
  });
}

await test("an open event stream does not keep the app from closing", async (t) => {
  const server = await startServer(t);
  const stream = await get(server.url("/stream"));
  // The server cuts the stream off.
  stream.on("error", () => {});
  stream.resume();

  server.shutdown();
  const { code, ms, lines } = await server.ended();

  assert.equal(code, 0);
  assert.ok(lines.includes("hook-ran"), "the onClose hooks ran");
  assert.ok(lines.includes("database-closed"), "the database was closed");
  assert.ok(ms < 9000, `took ${ms} ms`);
});

await test("a request in progress is answered in full", async (t) => {
  const server = await startServer(t);
  const answer = get(server.url("/slow")).then(async (response) => {
    let body = "";
    for await (const chunk of response) body += chunk;
    return { status: response.statusCode, body };
  });
  await server.line("slow-started");

  server.shutdown();
  const { code, lines } = await server.ended();

  assert.deepEqual(await answer, { status: 200, body: "answered" });
  assert.equal(code, 0);
  assert.ok(lines.includes("hook-ran"));
});

// A connection can be handed to a process just before it is told to stop,
// with the request still on its way.
await test("a connection accepted before the shutdown is answered", async (t) => {
  const server = await startServer(t);
  const sockets = Array.from({ length: 20 }, () => {
    const socket = net.connect(server.port, "127.0.0.1");
    // A cut connection shows as an empty answer below.
    socket.on("error", () => {});
    t.after(() => socket.destroy());
    return socket;
  });
  const answers = sockets.map(async (socket) => {
    let answer = "";
    socket.setEncoding("utf8").on("data", (data) => (answer += data));
    await new Promise((resolve) => socket.once("close", resolve));
    return answer;
  });
  await server.line(`connection ${sockets.length}`);

  server.shutdown();
  await server.line("stopping");
  for (const socket of sockets) {
    socket.write("GET /quick HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
  }

  const full = (await Promise.all(answers)).filter((answer) =>
    /^HTTP\/1\.1 200 [\s\S]*answered$/.test(answer),
  );
  assert.equal(full.length, sockets.length);
  const { code, lines } = await server.ended();
  assert.equal(code, 0);
  assert.ok(lines.includes("hook-ran"));
});

await test("with no requests it closes at once", async (t) => {
  const server = await startServer(t);

  server.shutdown();
  const { code, ms, lines } = await server.ended();

  assert.equal(code, 0);
  assert.ok(lines.includes("hook-ran"));
  assert.ok(ms < 2000, `took ${ms} ms`);
});

// Both wait for the shutdown's time limits, so they run side by side.
await describe(
  "requests that outlast the streams",
  { concurrency: true },
  () => {
    void test("a slow request is answered after the streams are cut", async (t) => {
      const server = await startServer(t);
      const stream = await get(server.url("/stream"));
      let from = 0;
      const cut = new Promise<number>((resolve) => {
        stream.on("error", () => {});
        stream.once("close", () => resolve(Date.now() - from));
      });
      stream.resume();
      const answer = get(server.url("/very-slow")).then(async (response) => {
        let body = "";
        for await (const chunk of response) body += chunk;
        return { status: response.statusCode, body };
      });
      // Handled here as well, so a cut request fails only the assertion below.
      answer.catch(() => {});
      await server.line("very-slow-started");

      from = Date.now();
      server.shutdown();
      const cutMs = await cut;
      const { code, lines } = await server.ended();

      // Well before the 9 s of the other requests, also on a busy computer.
      assert.ok(cutMs > 4500 && cutMs < 8500, `stream cut at ${cutMs} ms`);
      assert.deepEqual(await answer, { status: 200, body: "answered" });
      assert.equal(code, 0);
      assert.ok(lines.includes("hook-ran"), "the onClose hooks ran");
      assert.ok(lines.includes("database-closed"), "the database was closed");
    });

    void test("a request that never ends leaves time to write out buffered work", async (t) => {
      const server = await startServer(t, { SAVE_MS: "2500" });
      // The server cuts it off.
      get(server.url("/never")).catch(() => {});
      await server.line("never-started");

      server.shutdown();
      const { code, lines } = await server.ended();

      // 1 if the time limit had ended the process.
      assert.equal(code, 0);
      assert.ok(lines.includes("hook-ran"), "the onClose hooks ran");
      assert.ok(lines.includes("database-closed"), "the database was closed");
    });
  },
);

await test("an uncaught exception closes the app and exits 1", async (t) => {
  const server = await startServer(t);
  (await get(server.url("/throw"))).resume();

  const { code, lines } = await server.ended();

  assert.equal(code, 1);
  assert.ok(lines.includes("hook-ran"));
  assert.ok(lines.includes("database-closed"));
});
