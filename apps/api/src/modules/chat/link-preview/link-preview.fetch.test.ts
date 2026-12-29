import assert from "node:assert/strict";
import { once } from "node:events";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import {
  fetchLinkPreview,
  isBlockedAddress,
  type LinkNetwork,
} from "./link-preview.fetch.ts";

const page = (head: string) => `<html><head>${head}</head></html>`;

/** Paths requested from the local server that stands in for the web. */
let asked: string[] = [];
const server = http.createServer((request, response) => {
  const path = request.url ?? "/";
  asked.push(path);
  const redirect = (location: string) => {
    response.writeHead(302, { location });
    response.end();
  };
  const html = (body: string, headers: Record<string, string> = {}) => {
    response.writeHead(200, { "content-type": "text/html", ...headers });
    response.end(body);
  };
  if (path === "/page") {
    html(
      page(
        `<title>Plain</title><meta property="og:title" content="Hello &amp; bye">` +
          `<meta name="description" content="About"><meta property="og:image" content="/a.png">`,
      ),
    );
  } else if (path === "/quotes") {
    html(
      page(
        `<meta property="og:title" content="Let's learn React">` +
          `<meta property='og:description' content='Say "hello" first'>` +
          `<meta property="og:image" content="/it's.png">`,
      ),
    );
  } else if (path === "/greater-than") {
    html(
      page(
        `<meta name=it's content="x"><meta property="og:title" content="Using List<T> in Java">`,
      ),
    );
  } else if (path === "/private-image") {
    html(
      page(
        `<title>Router</title><meta property="og:image" content="http://192.168.1.1/a.png">`,
      ),
    );
  } else if (path === "/image-elsewhere") {
    html(
      page(
        `<title>Away</title><meta property="og:image" content="http://pictures.test/a.png">`,
      ),
    );
  } else if (path === "/image-localhost") {
    html(
      page(
        `<title>Own</title><meta property="og:image" content="http://x.localhost./a.png">`,
      ),
    );
  } else if (path === "/image-signed-in") {
    html(
      page(
        `<title>Away</title><meta property="og:image" content="http://user:secret@site.test/a.png">`,
      ),
    );
  } else if (path === "/to-signed-in")
    redirect("http://user:secret@site.test/page");
  else if (path === "/to-page") redirect("/page");
  else if (path === "/to-private") redirect("http://10.0.0.1/page");
  else if (path === "/to-metadata")
    redirect("http://[::ffff:169.254.169.254]/");
  else if (path === "/to-port") redirect("http://site.test:8080/page");
  else if (path === "/loop") redirect("/loop");
  else if (path === "/json") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  } else if (path === "/gzip") html("x", { "content-encoding": "gzip" });
  else if (path === "/late") {
    html(" ".repeat(256 * 1024) + page("<title>Too far</title>"));
  } else if (path === "/hostile") {
    html("<meta ".repeat(40_000) + "<title".repeat(1_000) + ">");
  } else if (path === "/switch") {
    // Takes the socket to another protocol nobody asked for.
    response.writeHead(101, { connection: "Upgrade", upgrade: "other" });
    response.end();
  } else if (path !== "/silent") {
    response.writeHead(404);
    response.end();
  }
});

void before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});
void after(() => {
  server.closeAllConnections();
  server.close();
});

/** "site.test" is the local server; every other rule is the real one. */
function network(answers = ["127.0.0.1"]): LinkNetwork & { lookups: number } {
  const fake = {
    lookups: 0,
    resolve: async () => {
      const address = answers[Math.min(fake.lookups, answers.length - 1)]!;
      fake.lookups += 1;
      return [{ address, family: 4 }];
    },
    isBlocked: (address: string) =>
      address !== "127.0.0.1" && isBlockedAddress(address),
    request: ((url, options, onResponse) =>
      http.request(
        url,
        { ...options, port: (server.address() as AddressInfo).port },
        onResponse,
      )) satisfies LinkNetwork["request"],
  };
  return fake;
}

const preview = (path: string, fake = network()) =>
  fetchLinkPreview(`http://site.test${path}`, fake);

void test("only public addresses are public", () => {
  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.31.255.255",
    "192.0.0.8",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "2002:a00:1::",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "ff02::1",
    "not an address",
  ]) {
    assert.equal(isBlockedAddress(address), true, address);
  }
  for (const address of ["8.8.8.8", "93.184.216.34", "2606:4700::1111"]) {
    assert.equal(isBlockedAddress(address), false, address);
  }
});

void test("reads a page's preview, following a redirect", async () => {
  assert.deepEqual(await preview("/to-page"), {
    url: "http://site.test/page",
    siteName: "site.test",
    title: "Hello & bye",
    description: "About",
    imageUrl: "http://site.test/a.png",
  });
});

void test("reads a value up to the quote that opened it", async () => {
  const read = await preview("/quotes");
  assert.equal(read?.title, "Let's learn React");
  assert.equal(read?.description, 'Say "hello" first');
  assert.equal(read?.imageUrl, "http://site.test/it's.png");
});

void test("reads a value with a greater-than sign in it", async () => {
  assert.equal(
    (await preview("/greater-than"))?.title,
    "Using List<T> in Java",
  );
});

void test("gives no picture from a private address", async () => {
  assert.equal((await preview("/private-image"))?.imageUrl, null);
});

void test("gives no picture from a name for a private address", async () => {
  // The page's name answers with a public address, the picture's does not.
  const fake = network(["127.0.0.1", "10.0.0.1"]);
  assert.equal((await preview("/image-elsewhere", fake))?.imageUrl, null);
  assert.equal((await preview("/image-localhost"))?.imageUrl, null);
  assert.equal(
    (await preview("/image-elsewhere"))?.imageUrl,
    "http://pictures.test/a.png",
  );
});

void test("never asks for other schemes, ports or private hosts", async () => {
  asked = [];
  for (const url of [
    "ftp://site.test/page",
    "http://site.test:8080/page",
    "http://site.test:443/page",
    "http://localhost/page",
    "http://localhost./page",
    "http://x.localhost/page",
    "http://db.internal/page",
    "http://10.0.0.1/page",
    "http://[::1]/page",
    "http://[::ffff:10.0.0.1]/page",
  ]) {
    assert.equal(await fetchLinkPreview(url, network()), null, url);
  }
  assert.deepEqual(asked, []);
});

void test("never signs in with a name or password in an address", async () => {
  asked = [];
  for (const url of [
    "http://user:secret@site.test/page",
    "http://user@site.test/page",
    "http://:secret@site.test/page",
  ]) {
    assert.equal(await fetchLinkPreview(url, network()), null, url);
  }
  assert.deepEqual(asked, []);
  assert.equal(await preview("/to-signed-in"), null);
  assert.deepEqual(asked, ["/to-signed-in"]);
  assert.equal((await preview("/image-signed-in"))?.imageUrl, null);
});

void test("connects to the address it checked, asking DNS once", async () => {
  // A second answer would be private: it must never be asked for.
  const rebinding = network(["127.0.0.1", "10.0.0.1"]);
  assert.ok(await preview("/page", rebinding));
  assert.equal(rebinding.lookups, 1);

  asked = [];
  assert.equal(await preview("/page", network(["10.0.0.1"])), null);
  assert.deepEqual(asked, []);
});

void test("checks every redirect, and follows three", async () => {
  for (const path of ["/to-private", "/to-metadata", "/to-port"]) {
    asked = [];
    assert.equal(await preview(path), null, path);
    assert.deepEqual(asked, [path]);
  }
  asked = [];
  assert.equal(await preview("/loop"), null);
  assert.equal(asked.length, 4);
});

void test("takes only HTML it can read, from the first 256 KB", async () => {
  for (const path of ["/json", "/gzip", "/late", "/missing"]) {
    assert.equal(await preview(path), null, path);
  }
});

void test("a hostile page is parsed in one pass", async () => {
  const started = performance.now();
  assert.equal(await preview("/hostile"), null);
  assert.ok(performance.now() - started < 2_000);
});

void test(
  "a server that switches protocols is given up on",
  { timeout: 8_000 },
  async () => {
    assert.equal(await preview("/switch"), null);
  },
);

void test("a server that never answers is given up on", async () => {
  const started = performance.now();
  assert.equal(await preview("/silent"), null);
  assert.ok(performance.now() - started < 8_000);
});

void test("a picture host's lookup is given up on too", async () => {
  const fake = network();
  const { resolve } = fake;
  // The page's own name answers; the picture's never does.
  fake.resolve = (host) =>
    host === "pictures.test" ? new Promise(() => {}) : resolve(host);
  const started = performance.now();
  const read = await preview("/image-elsewhere", fake);
  assert.equal(read?.title, "Away");
  assert.equal(read?.imageUrl, null);
  assert.ok(performance.now() - started < 8_000);
});
