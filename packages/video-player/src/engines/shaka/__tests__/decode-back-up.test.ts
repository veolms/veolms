/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

/** A lesson at 1080p on a phone, with a hand on what the browser refuses. */
async function lessonOnPhone(t: TestContext, id: string) {
  installFakeElementClasses();
  const shaka = createFakeShaka();
  const high = { id: 1, height: 1080, active: true };
  const low = { id: 2, height: 720, active: false };
  shaka.tracks.push(high, low);
  const engine = new ShakaVideoEngine({
    runtimeLoader: shaka.runtimeLoader(),
  });
  const controller = new PlayerController(engine);
  t.after(() => controller.destroy());
  const notices: string[] = [];
  engine.on("playbacknotice", ({ title }) => notices.push(title));
  const media = new FakeMedia();
  await controller.attachMedia(media.asVideo());
  await controller.load({
    source: { id, src: `https://x.test/${id}.mpd` },
  });

  const refuseAhead = async (time: number, bufferedTo: number) => {
    media.currentTime = time;
    Object.assign(media, {
      buffered: { length: 1, start: () => 0, end: () => bufferedTo },
      error: {
        code: 3,
        message: "CHUNK_DEMUXER_ERROR_APPEND_FAILED: prepare video sample",
      },
    });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await sleep(50);
  };
  const playOn = async (time: number) => {
    media.currentTime = time;
    media.dispatchEvent(new Event("seeking"));
    await sleep(50);
  };
  const plays = (track: typeof high) => {
    high.active = track === high;
    low.active = track === low;
  };
  return { shaka, media, notices, high, low, refuseAhead, playOn, plays };
}

describe("decode-error ladder where no background test can run", () => {
  // A phone: no precise pointer (and iPhone has no MediaSource).
  it("goes back up once, after the bad part, and stays lower if it fails again", async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    shaka.tracks.push(
      { id: 1, height: 1080, active: true },
      { id: 2, height: 720, active: false },
    );
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    const notices: string[] = [];
    engine.on("playbacknotice", ({ title }) => notices.push(title));
    const media = new FakeMedia();
    await controller.attachMedia(media.asVideo());
    await controller.load({
      source: { id: "lesson-1", src: "https://x.test/1.mpd" },
    });

    const failAt = async (time: number) => {
      media.currentTime = time;
      Object.assign(media, {
        error: { code: 3, message: "PIPELINE_ERROR_DECODE" },
      });
      media.dispatchEvent(new Event("error"));
      Object.assign(media, { error: null });
      await sleep(50);
    };
    const playOn = async (time: number) => {
      media.currentTime = time;
      media.dispatchEvent(new Event("seeking"));
      await sleep(50);
    };

    await failAt(10);
    await playOn(30);
    assert.deepEqual(notices, ["Playback problem at 1080p", "Back to 1080p"]);
    assert.deepEqual(shaka.configs.at(-1), {
      restrictions: { maxHeight: Infinity },
    });

    await sleep(2_600); // Past the window a second report counts as the same.
    await failAt(100);
    await playOn(130);
    assert.deepEqual(notices.slice(2), ["Staying at 720p for this lesson"]);
    await controller.destroy();
  });

  // The browser refuses such a part as it is fetched, ahead of the video.
  it("goes back up once too when the bad parts are found ahead of the video", async (t) => {
    const { shaka, notices, high, low, refuseAhead, playOn, plays } =
      await lessonOnPhone(t, "lesson-2");

    await refuseAhead(10, 20);
    await playOn(18);
    plays(low);
    await playOn(30);
    assert.deepEqual(notices, ["Playback problem at 1080p", "Back to 1080p"]);

    plays(high);
    await sleep(2_600); // Past the window a second report counts as the same.
    await refuseAhead(32, 40);
    await playOn(38);
    plays(low);
    await playOn(50);
    assert.deepEqual(notices.slice(2), ["Staying at 720p for this lesson"]);
    assert.deepEqual(shaka.configs.at(-1), {
      restrictions: { maxHeight: 720 },
    });
  });

  it("does not take one bad part for two when the learner jumps into it and back", async (t) => {
    const { media, notices, high, low, refuseAhead, playOn, plays } =
      await lessonOnPhone(t, "lesson-3");

    // Too far ahead to be dealt with yet.
    await refuseAhead(10, 60);
    await sleep(2_600);
    // Into that part, where it fails again.
    media.currentTime = 60.2;
    Object.assign(media, {
      error: { code: 3, message: "PIPELINE_ERROR_DECODE" },
    });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await sleep(50);
    plays(low);
    await playOn(80);
    const met = ["Playback problem at 1080p", "Back to 1080p"];
    assert.deepEqual(notices, met);

    plays(high);
    await playOn(50);
    assert.deepEqual(notices, met);
  });
});
