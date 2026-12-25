// Run: node --test apps/web/scripts/check-shaka-patch.test.mjs
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { checkShakaPatch } from "./check-shaka-patch.mjs";

// As the site's bundler writes them: other variable names than the patch's.
const AUDIO_FIX =
  "$.length&&$[0].pts!=null&&Math.abs($[0].pts/9e4-h)<1&&(y-=$[0].pts/9e4-h);";
const APPEND_FIX = "r?($t.kd=!0,i=e.g.Zb(),a=e.g.W.getDuration()):o.g(1);";
// Near misses that plain Shaka holds.
const PLAIN =
  "var n=e.pts?e.pts/9e4:null;n.kd=!0;r?(i=e.g.Zb(),a=e.g.W.getDuration()):o.g(1);";

describe("Shaka patch check", () => {
  let client;

  const writeChunk = (name, source) =>
    writeFile(path.join(client, "assets", name), source);

  beforeEach(async () => {
    client = await mkdtemp(path.join(tmpdir(), "shaka-patch-"));
    await mkdir(path.join(client, "assets"));
  });
  afterEach(() => rm(client, { recursive: true, force: true }));

  it("passes when the built library holds every fix", async () => {
    await writeChunk("shaka-player-a1_B-2.js", PLAIN + AUDIO_FIX + APPEND_FIX);
    assert.match(await checkShakaPatch(client), /shaka-player-a1_B-2\.js/u);
  });

  it("names the one fix that is missing", async () => {
    await writeChunk("shaka-player-a1.js", PLAIN + AUDIO_FIX);
    await assert.rejects(checkShakaPatch(client), (error) => {
      assert.match(error.message, /streaming_engine\.js/u);
      assert.doesNotMatch(error.message, /media_source_engine\.js/u);
      return true;
    });

    await writeChunk("shaka-player-a1.js", PLAIN + APPEND_FIX);
    await assert.rejects(checkShakaPatch(client), (error) => {
      assert.match(error.message, /media_source_engine\.js/u);
      assert.doesNotMatch(error.message, /streaming_engine\.js/u);
      return true;
    });
  });

  it("fails on a plain library beside a patched one", async () => {
    await writeChunk("shaka-player-new.js", AUDIO_FIX + APPEND_FIX);
    await writeChunk("shaka-player-old.js", PLAIN);
    await assert.rejects(
      checkShakaPatch(client),
      /shaka-player-old\.js is missing/u,
    );
  });

  it("fails when the build has no player library file", async () => {
    await writeChunk("index-a1.js", AUDIO_FIX + APPEND_FIX);
    await assert.rejects(checkShakaPatch(client), /no shaka-player-\*\.js/u);
    await assert.rejects(
      checkShakaPatch(path.join(client, "missing")),
      /no shaka-player-\*\.js/u,
    );
  });
});
