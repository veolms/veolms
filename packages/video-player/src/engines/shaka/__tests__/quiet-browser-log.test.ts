/// <reference types="node" />
/**
 * Shaka's `getManifest()` writes a warning to the browser's log every time it
 * is called, in the build the player ships too. Asked for by a timer, it
 * filled the log for as long as a lesson played.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia } from "./fakePlayback";

describe("the browser's log while a lesson plays", () => {
  const realWindow = { ...window };
  let close = async () => {};
  afterEach(async () => {
    mock.timers.reset();
    Object.assign(window, realWindow);
    await close();
  });

  /** Plays a minute at `rate`; how often the manifest was asked for. */
  async function askedInAMinute(codec: string, rate: number): Promise<number> {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    Object.assign(window, {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    });
    const shaka = createFakeShaka();
    shaka.tracks.push(
      Object.assign(
        { id: 1, height: 1080, active: true },
        { videoCodec: codec, bandwidth: 2_000_000 },
      ),
    );
    let asked = 0;
    shaka.hooks.load = (player) => {
      Object.assign(player, {
        getPlaybackRate: () => rate,
        getManifest: () => {
          asked += 1;
          const segment = (n: number) => ({
            startTime: n * 4,
            endTime: n * 4 + 4,
          });
          return {
            variants: [
              {
                id: 1,
                video: {
                  codecs: codec,
                  segmentIndex: {
                    find: (time: number) => Math.floor(time / 4),
                    get: segment,
                  },
                },
              },
            ],
          };
        },
      });
    };
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    close = () => controller.destroy();
    const media = new FakeMedia();
    void controller.attachMedia(media.asVideo());
    void controller.load({
      source: { id: "lesson-1", src: "https://x.test/1.mpd" },
    });
    const pass = async (seconds: number) => {
      for (let tenth = 0; tenth < seconds * 10; tenth += 1) {
        mock.timers.tick(100);
        media.currentTime += 0.1 * rate;
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    await pass(2);
    Object.assign(media, {
      paused: false,
      duration: 6_000,
      playbackRate: rate,
      buffered: {
        length: 1,
        start: () => 0,
        end: () => media.currentTime + 60,
      },
    });
    media.dispatchEvent(new Event("playing"));
    asked = 0;
    await pass(60);
    return asked;
  }

  for (const [codec, rate] of [
    ["av01.0.08M.08", 1],
    ["av01.0.08M.08", 2],
    ["avc1.640028", 1],
    ["avc1.640028", 2],
  ] as const) {
    it(`gets at most one warning a minute of steady play (${codec} at ${rate}x)`, async () => {
      const asked = await askedInAMinute(codec, rate);
      assert.ok(asked <= 1, `asked for the manifest ${asked} times a minute`);
    });
  }
});
