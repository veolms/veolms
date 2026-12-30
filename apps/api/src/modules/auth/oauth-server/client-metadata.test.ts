import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type dns from "node:dns";
import type https from "node:https";
import { test } from "node:test";
import { AppError } from "../../../lib/errors.ts";
import { fetchClientMetadata, isPublicAddress } from "./client-metadata.ts";

const URL_ = "https://app.test/mcp.json";
const PUBLIC = "93.184.216.34";
const good = {
  client_id: URL_,
  client_name: "Test app",
  redirect_uris: ["https://app.test/cb", "http://localhost:1/cb"],
};

/** A fake network: what the name resolves to and what the app's site answers. */
function network(
  over: {
    addresses?: string[];
    status?: number;
    body?: string;
    silent?: boolean;
  } = {},
) {
  const seen = { lookups: 0, requests: 0, connectedTo: [] as string[] };
  const lookup = ((_host: string, _options: unknown, done: unknown) => {
    seen.lookups += 1;
    (done as (error: null, all: dns.LookupAddress[]) => void)(
      null,
      (over.addresses ?? [PUBLIC]).map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    );
  }) as unknown as typeof dns.lookup;
  const request = ((
    _url: URL,
    options: https.RequestOptions,
    answered: (response: unknown) => void,
  ) => {
    const req = Object.assign(new EventEmitter(), {
      end() {
        const connect = () => {
          seen.requests += 1;
          if (over.silent) return;
          const response = Object.assign(new EventEmitter(), {
            statusCode: over.status ?? 200,
            headers: {},
            resume() {},
            destroy() {},
          });
          answered(response);
          setImmediate(() => {
            response.emit(
              "data",
              Buffer.from(over.body ?? JSON.stringify(good)),
            );
            response.emit("end");
          });
        };
        // As node does: a literal address is never looked up.
        if (!options.lookup || /^[\d.]+$|^\[/u.test(String(_url.hostname)))
          return void connect();
        options.lookup(
          _url.hostname,
          { all: true } as never,
          ((error: Error | null, all: dns.LookupAddress[]) => {
            if (error) return void req.emit("error", error);
            seen.connectedTo.push(...all.map((item) => item.address));
            connect();
          }) as never,
        );
      },
      destroy(error?: Error) {
        if (error) setImmediate(() => req.emit("error", error));
      },
    });
    options.signal?.addEventListener("abort", () =>
      req.emit("error", new Error("aborted")),
    );
    return req;
  }) as unknown as typeof https.request;
  return { seen, deps: { lookup, request } };
}

const refused = (error: AppError) =>
  error instanceof AppError &&
  error.statusCode === 400 &&
  error.code === "INVALID_CLIENT";

await test("private, local and special addresses are not public", () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "192.0.2.1",
    "198.18.0.1",
    "::1",
    "::",
    "fc00::1",
    "fe80::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::7f00:1",
    "64:ff9b::7f00:1",
    "64:ff9b:1::1",
    "2002:7f00:1::1",
    "2001::1",
    "2001:db8::1",
    "fe80::1%eth0",
    "nonsense",
  ])
    assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of [PUBLIC, "2606:4700::1111"])
    assert.equal(isPublicAddress(ip), true, ip);
});

await test("a good file gives the app's name and return addresses, from the checked address", async () => {
  const { seen, deps } = network();
  assert.deepEqual(await fetchClientMetadata(URL_, deps), {
    name: "Test app",
    redirectUris: good.redirect_uris,
  });
  assert.deepEqual(seen.connectedTo, [PUBLIC]);
});

await test("a name with any private address is refused before a connection", async () => {
  const { seen, deps } = network({ addresses: [PUBLIC, "127.0.0.1"] });
  await assert.rejects(fetchClientMetadata(URL_, deps), refused);
  assert.equal(seen.requests, 0);
  const none = network({ addresses: [] });
  await assert.rejects(fetchClientMetadata(URL_, none.deps), refused);
  assert.equal(none.seen.requests, 0);
});

await test("an address written as numbers is checked without a lookup", async () => {
  for (const url of [
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://[::ffff:127.0.0.1]/x",
    "https://2130706433/x",
    "https://0x7f.1/x",
  ]) {
    const { seen, deps } = network();
    await assert.rejects(fetchClientMetadata(url, deps), refused, url);
    assert.deepEqual([seen.lookups, seen.requests], [0, 0], url);
  }
});

await test("only a plain https address with a path is fetched", async () => {
  for (const url of [
    "http://app.test/x",
    "https://app.test:8443/x",
    "https://app.test/",
    "https://app.test",
    "https://user@app.test/x",
    "https://app.test/x#y",
    "veo_client_1",
  ]) {
    const { seen, deps } = network();
    await assert.rejects(fetchClientMetadata(url, deps), refused, url);
    assert.equal(seen.requests, 0, url);
  }
});

await test("a redirect, an error page and a file that is too big are refused", async () => {
  for (const over of [
    { status: 302 },
    { status: 404 },
    { body: JSON.stringify({ ...good, padding: "x".repeat(65 * 1024) }) },
    { body: "not json" },
    { body: "null" },
  ])
    await assert.rejects(
      fetchClientMetadata(URL_, network(over).deps),
      refused,
      JSON.stringify(over).slice(0, 40),
    );
});

await test("a site that does not answer is given up after 3 seconds", async () => {
  const started = Date.now();
  await assert.rejects(
    fetchClientMetadata(URL_, network({ silent: true }).deps),
    refused,
  );
  const took = Date.now() - started;
  assert.ok(took >= 2_500 && took < 6_000, `${took} ms`);
});

await test("a return address that is not allowed is left out, and the app keeps its others", async () => {
  const file = {
    ...good,
    redirect_uris: ["other://cb", "https://app.test/cb"],
  };
  const read = await fetchClientMetadata(
    URL_,
    network({ body: JSON.stringify(file) }).deps,
  );
  assert.deepEqual(read.redirectUris, ["https://app.test/cb"]);
});

await test("a file about another app, or with no return address allowed, is refused", async () => {
  for (const over of [
    { client_id: "https://other.test/mcp.json" },
    { redirect_uris: [] },
    { redirect_uris: ["http://app.test/cb", "javascript:alert(1)"] },
    { redirect_uris: "https://app.test/cb" },
    { redirect_uris: Array(11).fill("https://app.test/cb") },
    { client_name: 3 },
  ])
    await assert.rejects(
      fetchClientMetadata(
        URL_,
        network({ body: JSON.stringify({ ...good, ...over }) }).deps,
      ),
      refused,
      JSON.stringify(over),
    );
});
