/// <reference types="node" />
/**
 * The check of a released site's player
 * (apps/web/scripts/check-released-player.mjs), against a small local site
 * of made-up files. Tested here for the reason built-shaka-patch.test.ts is.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = new URL(
  "../../../../../../apps/web/scripts/check-released-player.mjs",
  import.meta.url,
);
const { checkReleasedPlayer } = (await import(SCRIPT.href)) as {
  checkReleasedPlayer: (
    address: string,
    expectedBuild?: string,
    timeoutMs?: number,
  ) => Promise<{ build: string | null; summary: string; problem?: string }>;
};

const PATCHED =
  "Math.abs($[0].pts/9e4-h)<1;r?($t.kd=!0,i=1):0;" +
  "o&&(s=o.next().value),s||=t.segmentIndex.Ib(),s?n:0;" +
  "l=t,u=function(n,r){l=t;var u=n;for(n+=r,r={};u<n;r={wd:void 0,Xf:void 0,mf:void 0}){}};" +
  "(a===0||o===0)&&(a=1e9,o=0);";
const BUILD = "/assets/lessonProgress-aaaaaaa1.js";

describe("released player check", () => {
  let files: Record<string, string>;
  let requests: Array<{ method?: string; url?: string; agent?: string }>;
  let server: Server;
  let site: string;

  beforeEach(async () => {
    requests = [];
    // As the site is built: the page names the route manifest, that names
    // the preload chunk, and only that one names the library.
    files = {
      "/":
        `<!DOCTYPE html><link rel="modulepreload" href="/assets/entry-aaaaaaa1.js"/>` +
        `<link rel="modulepreload" href="/assets/shaka-runtime-hooks-aaaaaaa1.js"/>` +
        `<script type="module">import "/assets/manifest-aaaaaaa1.js";</script>`,
      "/assets/entry-aaaaaaa1.js": `import"./other-aaaaaaa1.js";`,
      "/assets/other-aaaaaaa1.js": "0;",
      "/assets/shaka-runtime-hooks-aaaaaaa1.js": "0;",
      "/assets/manifest-aaaaaaa1.js": `window.m={"imports":["/assets/shaka-early-preload-aaaaaaa1.js","${BUILD}"]}`,
      "/assets/shaka-early-preload-aaaaaaa1.js": `m.f=["assets/shaka-player-aaaaaaa1.js"]`,
      "/assets/shaka-player-aaaaaaa1.js": PATCHED,
      "/player-build.txt": BUILD,
    };
    server = createServer((request, response) => {
      const { method, url } = request;
      requests.push({ method, url, agent: request.headers["user-agent"] });
      const body = files[url ?? ""];
      if (body === "never") return;
      response.statusCode = body === undefined ? 404 : 200;
      response.end(body);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  const problemOf = async (expected?: string) =>
    (await checkReleasedPlayer(site, expected)).problem ?? "";

  it("follows the page to the library and names the build, with few GETs", async () => {
    const result = await checkReleasedPlayer(site, BUILD);
    assert.equal(result.problem, undefined);
    assert.equal(result.build, BUILD);
    assert.match(result.summary, /shaka-player-aaaaaaa1\.js/u);
    assert.ok(requests.length <= 6, `${requests.length} requests`);
    assert.ok(requests.every(({ method }) => method === "GET"));
    assert.ok(requests.every(({ agent }) => agent === "released-player-check"));
  });

  it("names the fix a plain library lacks", async () => {
    files["/assets/shaka-player-aaaaaaa1.js"] = PATCHED.replace("9e4-", "1-");
    const problem = await problemOf(BUILD);
    assert.match(problem, /shaka-player-aaaaaaa1\.js/u);
    assert.match(problem, /media_source_engine\.js/u);
    assert.doesNotMatch(problem, /streaming_engine\.js/u);
  });

  it("says when another build than the expected one is served", async () => {
    assert.match(
      await problemOf("/assets/lessonProgress-bbbbbbb2.js"),
      /not the expected build/u,
    );
    delete files["/player-build.txt"];
    assert.equal(await problemOf(), "");
    assert.match(await problemOf(BUILD), /player-build\.txt/u);
    // A site that answers a missing file with its page.
    files["/player-build.txt"] = files["/"]!;
    assert.match(await problemOf(BUILD), /player-build\.txt/u);
  });

  it("says when the page is still an older build's", async () => {
    files["/player-build.txt"] = "/assets/lessonProgress-bbbbbbb2.js";
    assert.match(
      await problemOf("/assets/lessonProgress-bbbbbbb2.js"),
      /page still loads .*lessonProgress-aaaaaaa1\.js/u,
    );
  });

  it("does not pass a page whose files do not show the reported build", async () => {
    delete files["/assets/manifest-aaaaaaa1.js"];
    files["/"] +=
      `<script type="module" src="/assets/shaka-early-preload-aaaaaaa1.js"></script>`;
    assert.match(
      await problemOf(BUILD),
      /do not lead to .*lessonProgress-aaaaaaa1\.js/u,
    );
  });

  it("says when a file is not served, and never takes a page for one", async () => {
    files["/assets/shaka-player-aaaaaaa1.js"] = files["/"]!;
    assert.match(await problemOf(), /not a script/u);
    delete files["/assets/shaka-player-aaaaaaa1.js"];
    assert.match(await problemOf(), /answered 404/u);
    delete files["/assets/shaka-early-preload-aaaaaaa1.js"];
    assert.match(await problemOf(), /no shaka-player/u);
    files = {};
    assert.match(await problemOf(), /answered 404/u);
  });

  it("gives up on a site that does not answer", async () => {
    files["/"] = "never";
    const { problem } = await checkReleasedPlayer(site, undefined, 50);
    assert.match(problem ?? "", /could not be read/u);
  });

  it("exits with 0 or 1 and prints both builds", async () => {
    const run = async (...args: string[]) => {
      const child = spawn(process.execPath, [fileURLToPath(SCRIPT), ...args]);
      let output = "";
      child.stdout.on("data", (text) => (output += text));
      child.stderr.on("data", (text) => (output += text));
      const [code] = await once(child, "close");
      return { code, output };
    };
    const good = await run(site, BUILD);
    assert.equal(good.code, 0, good.output);
    const other = "/assets/lessonProgress-bbbbbbb2.js";
    const bad = await run(site, other);
    assert.equal(bad.code, 1);
    assert.ok(bad.output.includes(`found ${BUILD}, expected ${other}`));
    assert.equal((await run()).code, 1);
  });
});

describe("released player check, a page that loads two builds' player files", () => {
  const OLDER = "/assets/lessonProgress-00000000.js";
  let server: Server;
  let site: string;

  /** A whole small site of its own: every file the page leads to is served. */
  const serve = async (manifestImports: string[]) => {
    const files: Record<string, string> = {
      "/": `<!DOCTYPE html><script type="module">import "/assets/manifest-aaaaaaa1.js";</script>`,
      "/assets/manifest-aaaaaaa1.js": `window.m={"imports":${JSON.stringify(["/assets/shaka-early-preload-aaaaaaa1.js", ...manifestImports])}}`,
      "/assets/shaka-early-preload-aaaaaaa1.js": `m.f=["assets/shaka-player-aaaaaaa1.js"]`,
      "/assets/shaka-player-aaaaaaa1.js": PATCHED,
      [BUILD]: "0;",
      [OLDER]: "0;",
      "/player-build.txt": BUILD,
    };
    server = createServer((request, response) => {
      const body = files[request.url ?? ""];
      response.statusCode = body === undefined ? 404 : 200;
      response.end(body);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  };
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("says when an older build's player file is loaded beside the current one", async () => {
    await serve([BUILD, OLDER]);
    const { build, problem } = await checkReleasedPlayer(site, BUILD);
    assert.equal(build, BUILD);
    assert.match(
      problem ?? "",
      /page still loads .*lessonProgress-00000000\.js/u,
    );
    assert.match(problem ?? "", /beside/u);
  });

  it("passes the same site when only the current build's file is loaded", async () => {
    await serve([BUILD]);
    assert.equal((await checkReleasedPlayer(site, BUILD)).problem, undefined);
  });
});
