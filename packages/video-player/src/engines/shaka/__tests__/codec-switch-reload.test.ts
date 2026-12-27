/// <reference types="node" />
/**
 * A lesson taken from AV1 to H.264 because the picture could not keep up is
 * loaded again: the player goes black and shows 0:00 / 0:00, though no
 * request failed. Without a mark nothing in a report named that restart.
 */
import assert from "node:assert/strict";
import { it } from "node:test";

import type { VideoSource } from "../../../core/types";
import { resetVideoCodecChoiceForTests } from "../codec-choice";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

it("the reload that takes a slow lesson from AV1 to H.264 leaves a mark", async () => {
  installFakeElementClasses();
  const kept = new Map([
    [
      "veolms.videoCodec",
      JSON.stringify({ choice: "av1", reason: "hardware", at: Date.now() }),
    ],
  ]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    },
  });
  resetVideoCodecChoiceForTests();
  const shaka = createFakeShaka();
  // Shaka keeps one codec of a loaded lesson: H.264 is not among these.
  shaka.tracks.push(
    Object.assign(
      { id: 1, height: 480, active: true },
      { videoCodec: "av01.0.04M.08" },
    ),
  );
  const engine = new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() });
  const media = new FakeMedia();
  const source: VideoSource = {
    id: "lesson-3",
    src: "https://cdn.test/3/manifest.mpd",
  };
  await engine.attach(media.asVideo());
  await engine.load(source);
  media.currentTime = 83;
  performance.clearMarks();

  const pressured = engine as unknown as {
    switchH264OnPressure(source: VideoSource, reason: string): boolean;
  };
  assert.equal(pressured.switchH264OnPressure(source, "frame-drops"), true);
  await sleep(50);
  await engine.destroy();

  const names = performance.getEntriesByType("mark").map(({ name }) => name);
  assert.deepEqual(
    names.filter((name) => /codec-switch|shaka-load/u.test(name)),
    ["veo:codec-switch-reload", "veo:shaka-load"],
  );
  const [mark] = performance.getEntriesByName("veo:codec-switch-reload");
  assert.deepEqual((mark as PerformanceMark).detail, {
    reason: "frame-drops",
    startTime: 83,
  });
});
