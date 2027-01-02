import assert from "node:assert/strict";
import { test } from "node:test";
import { filesAtLevel42, initAtLevel42, needsLevel42 } from "./fix-level.mjs";

/** A first file: profile High, this level, one picture setting (SPS). */
const init = (level) =>
  Buffer.concat([
    Buffer.from("....avcC", "latin1"),
    Buffer.from([1, 0x64, 0, level, 0xff, 0xe1, 0, 5, 0x67, 0x64, 0, level, 9]),
  ]);

test("only 1080p50 and 1080p60 are level 4.2", () => {
  assert.equal(needsLevel42(1920, 1080, 60), true);
  assert.equal(needsLevel42(1920, 1080, 50), true);
  assert.equal(needsLevel42(1920, 1080, 30), false);
  assert.equal(needsLevel42(1280, 720, 60), false);
});

test("both labels in the first file change, and nothing else", () => {
  const before = init(0x29);
  const after = initAtLevel42(before);
  const changed = [...after.keys()].filter((at) => after[at] !== before[at]);
  assert.deepEqual(changed, [11, 19]);
  assert.equal(initAtLevel42(init(0x28)), null);
});

test("the playlists name the new first file and the old pieces", () => {
  const files = {
    "master.m3u8":
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1920x1080,FRAME-RATE=50.000,CODECS="avc1.640029,mp4a.40.2"\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5,RESOLUTION=1280x720,FRAME-RATE=50.000,CODECS="avc1.640029,mp4a.40.2"\nlow.m3u8\n',
    "high.m3u8": '#EXTM3U\n#EXT-X-MAP:URI="0init.mp4"\n#EXTINF:2,\n0_1.m4s\n',
    "manifest.mpd":
      '<AdaptationSet frameRate="50"><Representation id="0" codecs="avc1.640029" width="1920" height="1080"><SegmentTemplate initialization="$RepresentationID$init.mp4" media="$RepresentationID$_$Number$.m4s"/></Representation><Representation id="1" codecs="avc1.640029" width="1280" height="720"><SegmentTemplate initialization="$RepresentationID$init.mp4"/></Representation></AdaptationSet>',
    "0init.mp4": init(0x29),
    "0_1.m4s": Buffer.alloc(0),
  };
  const made = filesAtLevel42(Object.keys(files), (name) =>
    Buffer.from(files[name]),
  ).files;
  assert.deepEqual([...made.keys()].sort(), [
    "0init-l42.mp4",
    "high-l42.m3u8",
    "manifest-l42.mpd",
    "master-l42.m3u8",
  ]);
  const text = (name) => made.get(name).toString("utf8");
  assert.match(text("master-l42.m3u8"), /64002a,mp4a.40.2"\nhigh-l42\.m3u8/u);
  assert.match(text("master-l42.m3u8"), /640029,mp4a.40.2"\nlow\.m3u8/u);
  assert.match(text("high-l42.m3u8"), /URI="0init-l42\.mp4"[^]*\n0_1\.m4s/u);
  assert.equal(
    text("manifest-l42.mpd"),
    files["manifest.mpd"]
      .replace("640029", "64002a")
      .replace("$RepresentationID$init.mp4", "0init-l42.mp4"),
  );
});
