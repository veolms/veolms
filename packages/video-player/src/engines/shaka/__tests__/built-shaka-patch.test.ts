/// <reference types="node" />
/**
 * The site's build check for our Shaka patch
 * (apps/web/scripts/check-shaka-patch.mjs). It is tested here, beside the
 * test of the patch itself: apps/web keeps no unit tests.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const { checkShakaPatch } = (await import(
  new URL(
    "../../../../../../apps/web/scripts/check-shaka-patch.mjs",
    import.meta.url,
  ).href
)) as { checkShakaPatch: (clientBuildDirectory: string) => Promise<string> };

// As the site's bundler writes them: other variable names than the patch's.
const AUDIO_FIX =
  "$.length&&$[0].pts!=null&&Math.abs($[0].pts/9e4-h)<1&&(y-=$[0].pts/9e4-h);";
const APPEND_FIX = "r?($t.kd=!0,i=e.g.Zb(),a=e.g.W.getDuration()):o.g(1);";
const PREPARED_FIX = "o&&(s=o.next().value),s||=t.segmentIndex.Ib(),s?n:0;";
const RANGE_FIX =
  "l=t,u=function(n,r){l=t;var u=n;for(n+=r,r={};u<n;r={wd:void 0,Xf:void 0,mf:void 0}){}};";
const SOUND_FIX = "(a===0||o===0)&&(a=1e9,o=0);";
const EVERY_FIX = AUDIO_FIX + APPEND_FIX + PREPARED_FIX + RANGE_FIX + SOUND_FIX;
// Near misses that plain Shaka holds.
const PLAIN =
  "var n=e.pts?e.pts/9e4:null;n.kd=!0;r?(i=e.g.Zb(),a=e.g.W.getDuration()):o.g(1);" +
  "o&&(s=o.current(),s||=o.next().value),s||=t.segmentIndex.Ib(),s?n:0;" +
  "l=t,u=function(t,n){var r=t;for(t+=n,n={};r<t;n={wd:void 0,Xf:void 0,mf:void 0}){}};" +
  "a===0&&(a=1,o=0);";

describe("Shaka patch check", () => {
  let client: string;

  const writeChunk = (name: string, source: string) =>
    writeFile(path.join(client, "assets", name), source);

  beforeEach(async () => {
    client = await mkdtemp(path.join(tmpdir(), "shaka-patch-"));
    await mkdir(path.join(client, "assets"));
  });
  afterEach(() => rm(client, { recursive: true, force: true }));

  it("passes when the built library holds every fix", async () => {
    await writeChunk("shaka-player-a1_B-2.js", PLAIN + EVERY_FIX);
    assert.match(await checkShakaPatch(client), /shaka-player-a1_B-2\.js/u);
  });

  it("names the one fix that is missing", async () => {
    const fixes: Record<string, string> = {
      "media_source_engine.js": AUDIO_FIX,
      "streaming_engine.js": APPEND_FIX,
      "preload_manager.js": PREPARED_FIX,
      "clearkey_webcrypto_decryptor.js": RANGE_FIX,
      decryptSampleCbcs_: SOUND_FIX,
    };
    for (const missing of Object.keys(fixes)) {
      const others = Object.keys(fixes).filter((file) => file !== missing);
      await writeChunk(
        "shaka-player-a1.js",
        PLAIN + others.map((file) => fixes[file]!).join(""),
      );
      await assert.rejects(checkShakaPatch(client), (error: Error) => {
        assert.ok(error.message.includes(missing), error.message);
        for (const file of others)
          assert.ok(!error.message.includes(file), error.message);
        return true;
      });
    }
  });

  it("fails on a plain library beside a patched one", async () => {
    await writeChunk("shaka-player-new.js", EVERY_FIX);
    await writeChunk("shaka-player-old.js", PLAIN);
    await assert.rejects(
      checkShakaPatch(client),
      /shaka-player-old\.js is missing/u,
    );
  });

  it("fails when the build has no player library file", async () => {
    await writeChunk("index-a1.js", EVERY_FIX);
    await assert.rejects(checkShakaPatch(client), /no shaka-player-\*\.js/u);
    await assert.rejects(
      checkShakaPatch(path.join(client, "missing")),
      /no shaka-player-\*\.js/u,
    );
  });
});
