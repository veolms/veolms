import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";

import {
  parseRequestInput,
  replyLines,
  requestUrl,
  sendFor,
  sendRequest,
  type Reply,
} from "../request-box.ts";

const servers: Server[] = [];
const listen = (h: Parameters<typeof createServer>[1]) =>
  new Promise<number>((res) => {
    const s = createServer(h).listen(0, "127.0.0.1", () => {
      servers.push(s);
      res((s.address() as AddressInfo).port);
    });
  });
after(() => servers.forEach((s) => s.closeAllConnections?.() ?? s.close()));

const spyFetch = () => {
  const calls: unknown[] = [];
  const f = (async (...a: unknown[]) => {
    calls.push(a);
    throw new Error("must not be called");
  }) as unknown as typeof fetch;
  return { f, calls };
};

describe("parseRequestInput", () => {
  it("accepts GET and POST only, keeps the typed body for both", () => {
    assert.deepEqual(
      parseRequestInput({ method: "GET", path: "/a", body: "x" }),
      { method: "GET", path: "/a", body: "x" },
    );
    assert.deepEqual(
      parseRequestInput({ method: "POST", path: "/a", body: "{}" }),
      { method: "POST", path: "/a", body: "{}" },
    );
    assert.equal(
      parseRequestInput({ method: "DELETE", path: "/a", body: "" }),
      undefined,
    );
  });
  it("keeps the code to try, up to its limit", () => {
    const base = { method: "GET", path: "/", body: "" };
    assert.equal(parseRequestInput({ ...base, text: "f(1)" })?.text, "f(1)");
    for (const text of ["x".repeat(20_001), 5])
      assert.equal(parseRequestInput({ ...base, text }), undefined);
  });
  it("refuses bad shapes and sizes", () => {
    assert.equal(parseRequestInput(null), undefined);
    assert.equal(
      parseRequestInput({ method: "GET", path: "a", body: "" }),
      undefined,
    );
    assert.equal(
      parseRequestInput({ method: "GET", path: 5, body: "" }),
      undefined,
    );
    assert.equal(
      parseRequestInput({
        method: "GET",
        path: "/" + "a".repeat(2000),
        body: "",
      }),
      undefined,
    );
    assert.equal(
      parseRequestInput({
        method: "POST",
        path: "/a",
        body: "a".repeat(20001),
      }),
      undefined,
    );
    assert.ok(
      parseRequestInput({
        method: "POST",
        path: "/a",
        body: "a".repeat(20000),
      }),
    );
  });
});

describe("requestUrl", () => {
  it("keeps plain paths on 127.0.0.1", () => {
    assert.equal(
      requestUrl(4000, "/users?x=1")?.href,
      "http://127.0.0.1:4000/users?x=1",
    );
  });
  for (const bad of [
    "//evil.com/x",
    "/\\evil.com",
    "http://example.com/",
    "https://127.0.0.1:4000/x",
    "//user:pw@127.0.0.1:4000/x",
    "/ok\r\nX-Evil: 1",
    "/ok\nx",
    "/ok\0x",
    "@evil.com",
    "",
  ])
    it(`refuses ${JSON.stringify(bad)}`, () =>
      assert.equal(requestUrl(4000, bad), undefined));
  it("refuses a bad port", () => {
    assert.equal(requestUrl(0, "/"), undefined);
    assert.equal(requestUrl(70000, "/"), undefined);
    assert.equal(requestUrl(1.5, "/"), undefined);
  });
});

describe("sendRequest refuses before fetch", () => {
  for (const path of [
    "//evil.com/x",
    "/\\evil.com",
    "http://example.com/",
    "/a\r\nHost: evil.com",
    "//localhost.evil.com/",
    "//[::1]/x",
    "//127.0.0.1@evil.com/x",
  ])
    it(`path ${JSON.stringify(path)}`, async () => {
      const { f, calls } = spyFetch();
      const r = await sendRequest({ fetch: f }, 4000, {
        method: "GET",
        path,
        body: "",
      });
      assert.deepEqual(r, {
        error: "Only paths on your own server can be sent, like /users.",
      });
      assert.equal(calls.length, 0);
    });
  it("a very long raw path", async () => {
    const { f, calls } = spyFetch();
    const r = await sendRequest({ fetch: f }, 4000, {
      method: "GET",
      path: "/" + "a".repeat(5000),
      body: "",
    });
    assert.ok("error" in r);
    assert.equal(calls.length, 0);
  });
  it("a method other than GET or POST handed in raw", async () => {
    const { f, calls } = spyFetch();
    const r = await sendRequest({ fetch: f }, 4000, {
      method: "DELETE",
      path: "/a",
      body: "",
    } as never);
    assert.ok("error" in r);
    assert.equal(calls.length, 0);
  });
});

describe("sendRequest against a real server", () => {
  it("GET returns status and body", async () => {
    const port = await listen((_q, s) => {
      s.setHeader("content-type", "text/plain");
      s.end("hello");
    });
    const r = (await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/",
      body: "",
    })) as Exclude<Reply, { error: string }>;
    assert.equal(r.status, 200);
    assert.equal(r.body, "hello");
    assert.equal(r.truncated, false);
    assert.match(r.type, /text\/plain/);
  });
  it("POST sends the body as application/json when it is JSON, text/plain otherwise", async () => {
    const port = await listen((q, s) => {
      let b = "";
      q.on("data", (c) => (b += c));
      q.on("end", () =>
        s.end(
          JSON.stringify({
            ct: q.headers["content-type"],
            m: q.method,
            b,
            keys: Object.keys(q.headers).sort(),
          }),
        ),
      );
    });
    const j = (await sendRequest({ fetch }, port, {
      method: "POST",
      path: "/x",
      body: '{"a":1}',
    })) as { body: string };
    const got = JSON.parse(j.body);
    assert.equal(got.ct, "application/json");
    assert.equal(got.m, "POST");
    assert.equal(got.b, '{"a":1}');
    const t = (await sendRequest({ fetch }, port, {
      method: "POST",
      path: "/x",
      body: "plain words",
    })) as { body: string };
    assert.equal(JSON.parse(t.body).ct, "text/plain");
  });
  it("a GET sends none of the typed body", async () => {
    const port = await listen((q, s) => {
      let b = "";
      q.on("data", (c) => (b += c));
      q.on("end", () => s.end(`${q.method} [${b}]`));
    });
    const r = (await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/",
      body: "kept for POST",
    })) as { body: string };
    assert.equal(r.body, "GET []");
  });
  it("a 404 is a reply, not an error", async () => {
    const port = await listen((_q, s) => {
      s.statusCode = 404;
      s.end("nope");
    });
    const r = (await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/missing",
      body: "",
    })) as { status: number; body: string };
    assert.equal(r.status, 404);
    assert.equal(r.body, "nope");
  });
  it("a closed port says nothing is answering", async () => {
    const port = await listen((_q, s) => s.end());
    const s = servers.pop()!;
    await new Promise((r) => s.close(r));
    const r = await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/",
      body: "",
    });
    assert.deepEqual(r, {
      error: `Nothing is answering on port ${port}. Start your server first.`,
    });
  });
  it("a server that never answers times out", async () => {
    const port = await listen(() => {});
    const r = await sendRequest({ fetch, timeoutMs: 50 }, port, {
      method: "GET",
      path: "/",
      body: "",
    });
    assert.deepEqual(r, { error: "No reply within 5 seconds." });
  });
  it("a connection dropped mid-reply gets its own line", async () => {
    const port = await listen((_q, s) => {
      s.writeHead(200, { "content-length": "100000" });
      s.write("partial");
      setTimeout(() => s.destroy(), 50);
    });
    const r = await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/",
      body: "",
    });
    assert.deepEqual(r, {
      error: "Your server stopped in the middle of its reply.",
    });
  });
  it("a 302 to another host is not followed", async () => {
    let otherSaw = 0;
    const other = await listen((_q, s) => {
      otherSaw++;
      s.end("other");
    });
    const port = await listen((_q, s) => {
      s.statusCode = 302;
      s.setHeader("location", `http://127.0.0.1:${other}/`);
      s.end();
    });
    const r = (await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/",
      body: "",
    })) as { status: number };
    assert.equal(r.status, 302);
    assert.equal(otherSaw, 0);
  });
  it("a 1 MB reply is cut at 65536 bytes", async () => {
    const port = await listen((_q, s) => s.end("a".repeat(1024 * 1024)));
    const r = (await sendRequest({ fetch }, port, {
      method: "GET",
      path: "/",
      body: "",
    })) as { body: string; truncated: boolean };
    assert.equal(r.body.length, 65536);
    assert.equal(r.truncated, true);
    assert.ok(replyLines(r as Reply).includes("(The reply was cut at 64 KB.)"));
  });
});

describe("replyLines and sendFor", () => {
  it("pretty-prints JSON and shows status and type", () => {
    const lines = replyLines({
      status: 200,
      statusText: "OK",
      type: "application/json",
      body: '{"a":1}',
      truncated: false,
      ms: 3,
    });
    assert.equal(lines[0], "200 OK · 3 ms");
    assert.doesNotMatch(lines.join("\n"), /content-type/);
    assert.ok(lines.join("\n").includes('"a": 1'));
  });
  it("an error is one line", () =>
    assert.deepEqual(replyLines({ error: "x" }), ["x"]));
  it("sendFor gives a port only when running with a port and a parsed input", () => {
    const input = { method: "GET", path: "/", body: "" } as const;
    assert.equal(sendFor({ running: false }, input), undefined);
    assert.equal(sendFor({ running: true }, input), undefined);
    assert.equal(sendFor({ running: true, port: 4000 }, undefined), undefined);
    assert.equal(sendFor({ running: true, port: 4000 }, input), 4000);
  });
});
