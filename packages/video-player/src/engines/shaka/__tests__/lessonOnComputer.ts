import type { TestContext } from "node:test";

import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

/** What makes a lesson a locked one. */
export const locked: Partial<VideoSource> = {
  drm: { widevine: { licenseUrl: "https://x.test/key" } },
};

/** A lesson at 1080p on a computer, where the test out of sight may run. */
export async function lessonOnComputer(
  t: TestContext,
  id: string,
  source: Partial<VideoSource> = {},
) {
  const saved = new Map<string, string>();
  const page: Record<string, unknown> = {
    MediaSource: { isTypeSupported: () => true },
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  };
  const globals = globalThis as Record<string, unknown>;
  const before = Object.keys(page).map((key) => [key, globals[key]] as const);
  Object.assign(globals, page);
  Object.assign(window, { matchMedia: () => ({ matches: true }) });
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
    delete (window as { matchMedia?: unknown }).matchMedia;
  });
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
    source: { id, src: `https://x.test/${id}.mpd`, ...source },
  });

  const playOn = async (time: number) => {
    media.currentTime = time;
    media.dispatchEvent(new Event("seeking"));
    await sleep(50);
  };
  const plays = (track: typeof high) => {
    high.active = track === high;
    low.active = track === low;
  };
  const segments = {
    find: (time: number) => Math.floor(time / 5),
    get: (position: number) => ({
      startTime: position * 5,
      endTime: position * 5 + 5,
      getUris: () => [`https://x.test/1080/${position}.m4s`],
    }),
  };
  shaka.players[0]!.getManifest = () =>
    ({
      variants: [
        {
          id: 1,
          video: {
            height: 1080,
            codecs: "avc1.640028",
            mimeType: "video/mp4",
            encrypted: source.drm !== undefined,
            segmentIndex: segments,
          },
        },
      ],
    }) as never;
  const failAt = async (time: number) => {
    media.currentTime = time;
    Object.assign(media, {
      error: { code: 3, message: "PIPELINE_ERROR_DECODE: video decode error" },
    });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await sleep(50);
  };
  /** Shaka leaves a quality above the limit out of its list. */
  const heldAt = (height: number) => {
    const all = [high, low];
    shaka.tracks.splice(0, 2, ...all.filter((track) => track.height <= height));
    plays(height < 1080 ? low : high);
  };
  const menu = () =>
    engine
      .getSnapshot()
      .qualities.map(
        ({ label, limited }) => `${label}${limited ? " limited" : ""}`,
      );
  return {
    shaka,
    media,
    controller,
    notices,
    high,
    low,
    playOn,
    plays,
    saved,
    segments,
    failAt,
    heldAt,
    menu,
  };
}
