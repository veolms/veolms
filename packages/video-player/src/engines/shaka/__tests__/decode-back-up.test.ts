/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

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
});
