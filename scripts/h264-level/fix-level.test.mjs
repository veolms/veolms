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
  // So large a picture is more than level 4.2 allows, at any rate.
  assert.equal(needsLevel42(2560, 1440, 30), false);
});

test("both labels in the first file change, and nothing else", () => {
  const before = init(0x29);
  const after = initAtLevel42(before);
  const changed = [...after.keys()].filter((at) => after[at] !== before[at]);
  assert.deepEqual(changed, [11, 19]);
  assert.equal(initAtLevel42(init(0x28)), null);
  const both = initAtLevel42(Buffer.concat([before, before]));
  assert.deepEqual(both, Buffer.concat([after, after]));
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

const made = (files) =>
  filesAtLevel42(Object.keys(files), (name) => {
    assert.ok(name in files, `reads ${name}`);
    return Buffer.from(files[name]);
  }).files;
const master = (attributes, list = "high.m3u8") =>
  `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1920x1080,CODECS="avc1.640029"${attributes}\n${list}\n`;

test("playlists in folders of their own, two first files, and one without an ending", () => {
  const files = made({
    "master.m3u8": master(",FRAME-RATE=60", "1080p/list.m3u8"),
    "1080p/list.m3u8":
      '#EXTM3U\n#EXT-X-MAP:URI="init"\n#EXTINF:2,\na.m4s\n#EXT-X-MAP:URI="next.mp4"\n#EXTINF:2,\nb.m4s\n',
    "1080p/init": init(0x29),
    "1080p/next.mp4": init(0x29),
    "1080p/a.m4s": "",
  });
  assert.deepEqual([...files.keys()].sort(), [
    "1080p/init-l42",
    "1080p/list-l42.m3u8",
    "1080p/next-l42.mp4",
    "master-l42.m3u8",
  ]);
  assert.match(files.get("master-l42.m3u8").toString(), /\n1080p\/list-l42/u);
  const list = files.get("1080p/list-l42.m3u8").toString();
  assert.match(list, /"init-l42"[^]*"next-l42\.mp4"/u);
});

test("what it does not know stops it, and nothing is made", () => {
  const list = '#EXTM3U\n#EXT-X-MAP:URI="i.mp4"\n#EXTINF:2,\na.m4s\n';
  const rest = { "high.m3u8": list, "i.mp4": init(0x29), "a.m4s": "" };
  const mpd = (attributes) =>
    `<AdaptationSet><Representation id="0" codecs="avc1.640029" width="1920" height="1080"${attributes}><SegmentTemplate initialization="i.mp4"/></Representation></AdaptationSet>`;
  const refused = (files, reason) =>
    assert.throws(() => made({ ...rest, ...files }), reason);
  refused({ "master.m3u8": master("") }, /frame rate/u);
  refused({ "a.mpd": mpd("") }, /frame rate/u);
  refused({ "a.mpd": mpd(" frameRate='60'") }, /single quotes/u);
  refused(
    { "a.mpd": `${mpd(' frameRate="60"')}<SegmentURL mediaRange="0-9"/>` },
    /inside one file/u,
  );
  refused(
    { "master.m3u8": master("").replace("1920x1080", "1920x800") },
    /frame rate/u,
  );
  refused(
    {
      "master.m3u8": master(",FRAME-RATE=60"),
      "high.m3u8": `${list}#EXT-X-BYTERANGE:5@0\n`,
    },
    /inside one file/u,
  );
  refused(
    { "master.m3u8": master(",FRAME-RATE=60"), "i.mp4": init(0x28) },
    /does not say level 4\.1/u,
  );
  refused(
    {
      "master.m3u8": `${master(",FRAME-RATE=60")}#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=1920x1080,CODECS="avc1.640029",URI="f.m3u8"\n`,
    },
    /still pictures/u,
  );
});
