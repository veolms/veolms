/// <reference types="node" />
/**
 * The pieces fetched before a lesson opens (the web app's
 * prepareLessonStart.ts) are in the quality its player then starts in.
 * Opening a lesson stops the player before it, so the new one goes by the
 * careful share of what that one measured, not by the measurement itself.
 * The engine's own settings against Shaka's real quality chooser.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, describe, it } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { rememberLowerHeight } from "../decodeLadder";
import {
  resetShakaBandwidthEstimateForTests,
  type ShakaRuntimeLike,
} from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia } from "./fakePlayback";

// By a name the type check does not follow: the web app's own types (Vite's)
// are not known in this package.
const planner = "../../../../../../apps/web/src/learning/player/cdnWarm";
const { planFiles } = (await import(planner)) as {
  planFiles(
    bootstrap: object,
    token: string,
    windowSeconds: number,
    laterHeight: number | undefined,
    forPlayer: boolean,
  ): Promise<string[]>;
};

interface Settings {
  abr: { restrictions: object };
}
interface Chooser {
  configure(configuration: unknown): void;
  setVariants(variants: unknown[]): void;
  chooseVariant(): { video: { height: number } };
  release(): void;
}

const globals = globalThis as unknown as Record<string, unknown>;
globals.self ??= globalThis;
// The stand-in page of fakePlayback.ts lacks what Shaka reads as it loads.
(globals.window as { URL?: unknown }).URL ??= URL;
const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  },
});
const shaka = createRequire(import.meta.url)(
  "shaka-player",
) as ShakaRuntimeLike & {
  util: { PlayerConfiguration: { createDefault(): Settings } };
};

const SOUND = 20_000;
/** The lesson of the measurement: 1080p needs 2.51 Mbps. */
const LADDER = [
  [1080, 2_363_624],
  [720, 1_326_898],
  [480, 722_832],
  [360, 415_220],
] as const;
const track = (id: string, attributes: string) =>
  `<Representation id="${id}" ${attributes}><BaseURL>${id}/</BaseURL>
<SegmentTemplate timescale="1" initialization="init.mp4" media="seg-$Number$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="4" r="59" /></SegmentTimeline></SegmentTemplate></Representation>`;
const MPD = `<MPD><Period start="PT0S"><AdaptationSet contentType="video">${LADDER.map(
  ([height, bandwidth]) =>
    track(
      String(height),
      `bandwidth="${bandwidth}" height="${height}" codecs="avc1.640028"`,
    ),
).join("")}</AdaptationSet><AdaptationSet contentType="audio">${track(
  "sound",
  `bandwidth="${SOUND}" codecs="mp4a.40.2"`,
)}</AdaptationSet></Period></MPD>`;

const address = (n: number) => `https://x.test/transcoded/${n}/manifest.mpd`;
const lesson = (n: number) => ({
  source: { id: `lesson-${n}`, src: address(n) },
});

/** The height prepared for lesson `n`. */
async function prepared(n: number): Promise<string | undefined> {
  const files = await planFiles(
    {
      manifestUrl: address(n),
      mediaKey: `lesson-${n}`,
      inlinedMasterManifest: MPD,
    },
    "token",
    1.5,
    undefined,
    true,
  );
  assert.ok(files.some((file) => file.endsWith("/sound/seg-1.m4s")));
  return /\/(\d+)\/seg-1\.m4s$/u.exec(
    files.find((file) => /\/\d+\/seg-/u.test(file)) ?? "",
  )?.[1];
}

/** Lesson 1 plays, with its player measuring `measured`. */
async function playing(measured: number, changesQuality = false) {
  const fake = createFakeShaka();
  const controller = new PlayerController(
    new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() }),
  );
  await controller.attachMedia(new FakeMedia().asVideo());
  await controller.load(lesson(1));
  Object.assign(fake.players.at(-1)!, {
    getStats: () => ({ estimatedBandwidth: measured }),
  });
  // Its measurement is kept for the page only then, and when it is stopped.
  if (changesQuality) fake.players.at(-1)!.listeners.get("adaptation")!({});
  /** Opens lesson `n` as the lesson page does; the height it starts in. */
  const open = async (n: number): Promise<string> => {
    void controller.stop();
    const before = fake.configs.length;
    await controller.load(lesson(n));
    const set = fake.configs.slice(before) as {
      abr?: Settings["abr"];
      restrictions?: { maxHeight?: number };
    }[];
    const most = set.findLast((config) => config.restrictions)?.restrictions
      ?.maxHeight;
    const { abr } = shaka.util.PlayerConfiguration.createDefault();
    const own = set.find((config) => config.abr)!.abr!;
    const chooser = new shaka.abr!.SimpleAbrManager!() as unknown as Chooser;
    chooser.configure({
      ...abr,
      ...own,
      restrictions: { ...abr.restrictions, ...own.restrictions },
    });
    chooser.setVariants(
      LADDER.filter(([height]) => height <= (most ?? Infinity)).map(
        ([height, bandwidth]) => ({
          bandwidth: bandwidth + SOUND,
          video: { height, width: (height * 16) / 9 },
          audio: {},
        }),
      ),
    );
    const { height } = chooser.chooseVariant().video;
    chooser.release();
    await controller.destroy();
    return String(height);
  };
  return { open };
}

describe("the quality a lesson is prepared in", () => {
  beforeEach(() => {
    kept.clear();
    resetShakaBandwidthEstimateForTests();
  });

  for (const [measured, height] of [
    [100_000_000, "720"],
    [3_500_000, "720"],
    [1_900_000, "480"],
    [800_000, "360"],
  ] as const) {
    it(`is the one its player starts in, on a line of ${measured / 1e6} Mbps`, async () => {
      const { open } = await playing(measured);
      const files = await prepared(2);
      assert.equal(await open(2), height);
      assert.equal(files, height);
    });
  }

  it("is that one too once the playing lesson has changed its quality", async () => {
    const { open } = await playing(3_500_000, true);
    const files = await prepared(2);
    assert.equal(await open(2), "720");
    assert.equal(files, "720");
  });

  it("is no higher than the lesson last could be decoded in here", async () => {
    rememberLowerHeight("lesson-2", 480);
    const { open } = await playing(3_500_000);
    const files = await prepared(2);
    assert.equal(await open(2), "480");
    assert.equal(files, "480");
  });
});
