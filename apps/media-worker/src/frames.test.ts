import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chapterFrameAt,
  CHAPTER_FRAME_MAX_WIDTH,
  frameCaptureArgs,
  frameScaleFilter,
  POSTER_MAX_WIDTH,
} from "./frames.ts";
import { chapterThumbnailKey, chapterThumbnailPrefix } from "./keys.ts";
import { chapterScratchReservationBytes } from "./plan.ts";

describe("single-frame captures", () => {
  it("makes pixels square before scaling, so an anamorphic source is not squeezed", () => {
    assert.equal(
      frameScaleFilter(1280),
      "scale=w='trunc(iw*if(gt(sar,0),sar,1)/2)*2':h=ih,setsar=1,scale='min(1280,iw)':-2",
    );
  });

  it("takes one frame at the time asked, at most the width asked", () => {
    const args = frameCaptureArgs({
      atSeconds: 90,
      inputPath: "/tmp/w/source.mp4",
      outputPath: "/tmp/w/90.png",
      maxWidth: CHAPTER_FRAME_MAX_WIDTH,
    });
    assert.equal(args[args.indexOf("-ss") + 1], "90.00");
    assert.equal(args[args.indexOf("-frames:v") + 1], "1");
    assert.equal(
      args[args.indexOf("-vf") + 1],
      frameScaleFilter(CHAPTER_FRAME_MAX_WIDTH),
    );
    assert.ok(args.indexOf("-ss") < args.indexOf("-i"), "seeks the input");
    assert.equal(args.at(-1), "/tmp/w/90.png");
    assert.equal(POSTER_MAX_WIDTH, 1280);
    assert.equal(CHAPTER_FRAME_MAX_WIDTH, 480);
  });

  it("never seeks before the start", () => {
    const args = frameCaptureArgs({
      atSeconds: -3,
      inputPath: "a.mp4",
      outputPath: "a.png",
      maxWidth: 480,
    });
    assert.equal(args[args.indexOf("-ss") + 1], "0.00");
  });
});

describe("chapter frames", () => {
  it("are taken at the chapter start, or a second before the end past it", () => {
    assert.equal(chapterFrameAt(0, 600), 0);
    assert.equal(chapterFrameAt(90, 600), 90);
    assert.equal(chapterFrameAt(600, 600), 599);
    assert.equal(chapterFrameAt(700, 600.5), 599.5);
    // Unknown duration: the start as asked.
    assert.equal(chapterFrameAt(90, 0), 90);
  });

  it("are written where the API records them", () => {
    const media = "5f0c1f1e-0000-4000-8000-000000000001";
    assert.equal(
      chapterThumbnailPrefix(media),
      `public/chapter-thumbnails/${media}/`,
    );
    assert.equal(
      chapterThumbnailKey(media, 90),
      `public/chapter-thumbnails/${media}/90.webp`,
    );
  });

  it("hold their source plus 512 MiB of scratch space", () => {
    const MiB = 1024 ** 2;
    assert.equal(chapterScratchReservationBytes(100 * MiB), 612 * MiB);
    // bigint columns arrive as strings.
    assert.equal(chapterScratchReservationBytes(String(100 * MiB)), 612 * MiB);
    assert.equal(chapterScratchReservationBytes(null), 512 * MiB);
  });
});
