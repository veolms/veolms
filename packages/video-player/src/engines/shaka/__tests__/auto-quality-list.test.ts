/// <reference types="node" />
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

import {
  createShakaConfiguration,
  type ShakaRuntimeLike,
} from "../shaka-internal";
import { selectStepDownVariant } from "../ShakaVideoEngine";

// Shaka's own build, as the player runs it (patched, minified). It only
// needs these two names to load outside a browser.
const globals = globalThis as unknown as Record<string, unknown>;
globals.window ??= globalThis;
globals.self ??= globalThis;
const shaka = createRequire(import.meta.url)("shaka-player") as {
  util: {
    PlayerConfiguration: {
      createDefault(): {
        abr: Record<string, unknown>;
        adaptationSetCriteriaFactory: () => Criteria;
      };
    };
  };
  abr: {
    SimpleAbrManager: new () => {
      configure(abr: Record<string, unknown>): void;
      setVariants(variants: Variant[], lowLatency: boolean): void;
      chooseVariant(): Variant;
    };
  };
};

interface Criteria {
  configure(config: Record<string, unknown>): void;
  getConfiguration(): { preferredVideo: Record<string, unknown>[] };
  create(variants: Variant[]): { values(): Iterable<Variant> };
}

type Variant = ReturnType<typeof variant>;

/** A manifest variant as Shaka's parsers make it, as far as the list reads. */
function variant(height: number, codecs: string, bandwidth: number) {
  return {
    id: height,
    language: "und",
    primary: false,
    bandwidth,
    disabledUntilTime: 0,
    allowedByApplication: true,
    allowedByKeySystem: true,
    audio: {
      id: 1,
      type: "audio",
      codecs: "mp4a.40.2",
      mimeType: "audio/mp4",
      language: "und",
      channelsCount: 2,
      roles: [] as string[],
      label: null,
      spatialAudio: false,
    },
    video: {
      id: height,
      type: "video",
      codecs,
      mimeType: "video/mp4",
      height,
      width: Math.round((height * 16) / 9),
      roles: [] as string[],
      label: null,
      hdr: "SDR",
      language: "und",
      videoLayout: "",
    },
  };
}

// AV1 states its level in the codec string, so every height has its own.
const AV1 = [
  variant(360, "av01.0.01M.08", 400_000),
  variant(720, "av01.0.05M.08", 1_500_000),
  variant(1080, "av01.0.08M.08", 3_000_000),
];
// The same lesson in H.264, encoded with one string for every height.
const H264 = [
  variant(360, "avc1.640028", 600_000),
  variant(720, "avc1.640028", 2_500_000),
  variant(1080, "avc1.640028", 5_000_000),
];

const lesson = (streaming: Record<string, unknown> = {}) => ({
  id: "lesson-1",
  src: "https://x.test/1.mpd",
  streaming,
});

/** The list keeper a player loading `source` gets, set as at its start. */
function listKeeper(source: ReturnType<typeof lesson>): Criteria {
  const config = createShakaConfiguration(
    source,
    shaka as unknown as ShakaRuntimeLike,
  );
  const factory =
    (config.adaptationSetCriteriaFactory as (() => Criteria) | undefined) ??
    shaka.util.PlayerConfiguration.createDefault().adaptationSetCriteriaFactory;
  const criteria = factory();
  criteria.configure({
    preferredAudio: config.preferredAudio,
    preferredVideo: config.preferredVideo,
    codecSwitchingStrategy: "reload",
    audioCodec: "",
    activeAudioCodec: "",
    activeAudioChannelCount: 0,
    keySystem: "",
  });
  return criteria;
}

/** What `Player.selectVariantTrack` tells the list keeper (lib/player.js). */
function pick(criteria: Criteria, picked: Variant): void {
  criteria.configure({
    preferredAudio: [
      {
        language: picked.language,
        role: "",
        label: "",
        channelCount: picked.audio.channelsCount,
        codec: picked.audio.codecs,
        spatialAudio: false,
      },
    ],
    preferredVideo: [
      {
        label: "",
        role: "",
        language: picked.video.language,
        codec: picked.video.codecs,
        hdrLevel: picked.video.hdr,
        layout: "",
      },
    ],
    codecSwitchingStrategy: "reload",
    audioCodec: picked.audio.codecs,
    activeAudioCodec: picked.audio.codecs,
    activeAudioChannelCount: 2,
    keySystem: "",
  });
}

const heights = (criteria: Criteria, variants: Variant[]) =>
  Array.from(criteria.create(variants).values(), (item) => item.video.height);

/** What Shaka's own chooser takes from `list` on a line of `bitsPerSecond`. */
function autoChooses(list: Variant[], bitsPerSecond: number): number {
  const chooser = new shaka.abr.SimpleAbrManager();
  chooser.configure({
    ...shaka.util.PlayerConfiguration.createDefault().abr,
    defaultBandwidthEstimate: bitsPerSecond,
    useNetworkInformation: false,
  });
  chooser.setVariants(list, false);
  return chooser.chooseVariant().video.height;
}

describe("the qualities Shaka lets Auto choose from, after one was picked by hand", () => {
  it("are all of an AV1 lesson's, so a fast line gets 1080p again", () => {
    const criteria = listKeeper(lesson());
    assert.deepEqual(heights(criteria, AV1), [360, 720, 1080]);
    pick(criteria, AV1[0]!);
    assert.deepEqual(heights(criteria, AV1), [360, 720, 1080]);
    const list = Array.from(criteria.create(AV1).values());
    assert.equal(autoChooses(list, 20_000_000), 1080);
    assert.equal(autoChooses(list, 500_000), 360);
  });

  it("are all of them after the player's own step-down too", () => {
    const criteria = listKeeper(lesson());
    // The engine's own step-down, on a player that tells the list keeper
    // what Shaka's tells it.
    const tracks = AV1.map((item) => ({
      id: item.id,
      height: item.video.height,
      bandwidth: item.bandwidth,
      active: item.video.height === 1080,
    }));
    selectStepDownVariant(
      {
        getVariantTracks: () => tracks,
        getAudioTracks: () => [],
        getManifest: () => null,
        selectVariantTrack: (track: { id: number }) =>
          pick(
            criteria,
            AV1.find((item) => item.id === track.id)!,
          ),
      } as unknown as Parameters<typeof selectStepDownVariant>[0],
      720,
      0,
    );
    assert.deepEqual(heights(criteria, AV1), [360, 720, 1080]);
  });

  it("never hold H.264 beside AV1, whichever the manifest lists first", () => {
    for (const manifest of [
      [...AV1, ...H264],
      [...H264, ...AV1],
    ]) {
      const criteria = listKeeper(lesson());
      pick(criteria, AV1[0]!);
      const codecs = () =>
        Array.from(
          criteria.create(manifest).values(),
          (item) => item.video.codecs,
        );
      const av1 = AV1.map((item) => item.video.codecs);
      assert.deepEqual(codecs(), av1);
      // `Player.selectAudioTrack`: read, change, give back.
      const config = criteria.getConfiguration();
      Object.assign(config, { audioCodec: "mp4a.40.2" });
      criteria.configure(config);
      assert.deepEqual(codecs(), av1);
    }
  });

  it("are the same as before for an H.264 lesson", () => {
    const criteria = listKeeper(lesson());
    pick(criteria, H264[0]!);
    assert.deepEqual(heights(criteria, H264), [360, 720, 1080]);
  });

  it("were one height for H.264 heights with their own strings, and are all now", () => {
    const levels = [
      variant(360, "avc1.64001e", 600_000),
      variant(720, "avc1.64001f", 2_500_000),
      variant(1080, "avc1.640028", 5_000_000),
    ];
    const plain = listKeeper(lesson({ autoKeepsAllQualities: false }));
    pick(plain, levels[0]!);
    assert.deepEqual(heights(plain, levels), [360]);
    const criteria = listKeeper(lesson());
    pick(criteria, levels[0]!);
    assert.deepEqual(heights(criteria, levels), [360, 720, 1080]);
  });

  it("leave what the pick told Shaka, and the lesson's own codec order, as they are", () => {
    const source = lesson({ videoCodecs: ["av01", "avc1"] });
    const criteria = listKeeper(source);
    const atStart = structuredClone(criteria.getConfiguration().preferredVideo);
    assert.deepEqual(
      atStart.map((entry) => entry.codec),
      ["av01", "avc1"],
    );
    pick(criteria, AV1[0]!);
    assert.deepEqual(criteria.getConfiguration().preferredVideo, [
      {
        label: "",
        role: "",
        language: "und",
        codec: "av01.0.01M.08",
        hdrLevel: "SDR",
        layout: "",
      },
    ]);
  });

  it("are one height only with the switch off, as plain Shaka has it", () => {
    const criteria = listKeeper(lesson({ autoKeepsAllQualities: false }));
    pick(criteria, AV1[0]!);
    assert.deepEqual(heights(criteria, AV1), [360]);
  });
});
