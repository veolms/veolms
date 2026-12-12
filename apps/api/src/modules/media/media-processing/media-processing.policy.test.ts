import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILTIN_TRANSCODING_PROFILE_IDS,
  BUILTIN_TRANSCODING_PROFILES,
  DEFAULT_MEDIA_PROCESSING_SETTINGS,
  mediaJobSnapshotSchema,
  type TranscodingProfile,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import {
  applyTranscodingProfileUpdate,
  buildAudioProfileSnapshot,
  buildVideoProfileSnapshot,
  mergeMediaProcessingSettings,
  planVideoJob,
} from "./media-processing.policy.ts";

const SITE_PROFILE_ID = BUILTIN_TRANSCODING_PROFILE_IDS.camera;
const ADVANCED_ID = "0b6a3c3e-6d1f-4c47-9d0c-6b1f5c8d2a11";

function builtin(base: "camera" | "coding" = "camera"): TranscodingProfile {
  const source = BUILTIN_TRANSCODING_PROFILES.find(
    (profile) => profile.base === base,
  )!;
  return {
    id: source.id,
    name: source.name,
    kind: "builtin",
    base: source.base,
    ladder: structuredClone(source.ladder),
    encoder: structuredClone(source.encoder),
    extraArgs: [],
    isHidden: false,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

function advanced(): TranscodingProfile {
  return {
    ...builtin(),
    id: ADVANCED_ID,
    name: "My camera",
    kind: "advanced",
    extraArgs: ["-x264-params", "aq-mode=3"],
  };
}

function assertAppError(fn: () => unknown, status: number, code: string) {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, status);
    assert.equal(error.code, code);
    return true;
  });
}

const staff = { isAdmin: false, siteProfileId: SITE_PROFILE_ID };
const admin = { isAdmin: true, siteProfileId: SITE_PROFILE_ID };

void test("a built-in profile accepts ticking rungs on and off", () => {
  const current = builtin();
  const ladder = current.ladder.map((rung) =>
    rung.quality === "2160p" ? { ...rung, enabled: true } : rung,
  );
  const changes = applyTranscodingProfileUpdate(current, { ladder }, staff);
  assert.equal(
    changes.ladder.find((rung) => rung.quality === "2160p")?.enabled,
    true,
  );
  assert.equal(changes.name, current.name);
  assert.deepEqual(changes.encoder, current.encoder);
});

void test("a built-in profile can be hidden unless it is the site profile", () => {
  const coding = builtin("coding");
  assert.equal(
    applyTranscodingProfileUpdate(coding, { isHidden: true }, staff).isHidden,
    true,
  );
  assertAppError(
    () => applyTranscodingProfileUpdate(builtin(), { isHidden: true }, admin),
    400,
    "SITE_PROFILE_HIDDEN",
  );
});

void test("a built-in profile refuses any other change, even from an admin", () => {
  const current = builtin();
  const bitrate = current.ladder.map((rung, index) =>
    index === 0
      ? { ...rung, videoBitrateKbps: rung.videoBitrateKbps + 1 }
      : rung,
  );
  for (const patch of [
    { name: "Renamed" },
    { encoder: { ...current.encoder, crf: 30 } },
    { extraArgs: ["-tune", "zerolatency"] },
    { ladder: bitrate },
    { ladder: current.ladder.slice(1) },
    { ladder: [...current.ladder].reverse() },
  ]) {
    assertAppError(
      () => applyTranscodingProfileUpdate(current, patch, admin),
      400,
      "BUILTIN_PROFILE_LOCKED",
    );
  }
});

void test("a built-in profile accepts its own values sent back unchanged", () => {
  const current = builtin();
  const changes = applyTranscodingProfileUpdate(
    current,
    {
      name: current.name,
      encoder: { ...current.encoder },
      extraArgs: [],
      ladder: structuredClone(current.ladder),
    },
    staff,
  );
  assert.deepEqual(changes.ladder, current.ladder);
});

void test("an Advanced profile accepts every option", () => {
  const changes = applyTranscodingProfileUpdate(
    advanced(),
    {
      name: "Sharper",
      encoder: { ...advanced().encoder, crf: 18, preset: "slow" },
    },
    staff,
  );
  assert.equal(changes.name, "Sharper");
  assert.equal(changes.encoder.crf, 18);
  assert.deepEqual(changes.extraArgs, advanced().extraArgs);
});

void test("extra FFmpeg arguments are admin-only", () => {
  assertAppError(
    () =>
      applyTranscodingProfileUpdate(
        advanced(),
        { extraArgs: ["-tune", "zerolatency"] },
        staff,
      ),
    403,
    "EXTRA_ARGS_ADMIN_ONLY",
  );
  assert.deepEqual(
    applyTranscodingProfileUpdate(
      advanced(),
      { extraArgs: ["-tune", "zerolatency"] },
      admin,
    ).extraArgs,
    ["-tune", "zerolatency"],
  );
  // Sending the stored value back (a form saving every field) is no change.
  assert.deepEqual(
    applyTranscodingProfileUpdate(
      advanced(),
      { name: "x", extraArgs: advanced().extraArgs },
      staff,
    ).extraArgs,
    advanced().extraArgs,
  );
});

void test("settings merge keeps what the change leaves out", () => {
  const merged = mergeMediaProcessingSettings(
    DEFAULT_MEDIA_PROCESSING_SETTINGS,
    {
      video: { playableWhen: "first_ready" },
      images: { variantWidths: [] },
    },
  );
  assert.equal(merged.video.playableWhen, "first_ready");
  assert.equal(
    merged.video.transcodingProfileId,
    DEFAULT_MEDIA_PROCESSING_SETTINGS.video.transcodingProfileId,
  );
  assert.deepEqual(merged.images.variantWidths, []);
  assert.equal(
    merged.images.quality,
    DEFAULT_MEDIA_PROCESSING_SETTINGS.images.quality,
  );
  assert.deepEqual(merged.audio, DEFAULT_MEDIA_PROCESSING_SETTINGS.audio);
});

void test("settings merge refuses a result that is not valid", () => {
  assertAppError(
    () =>
      mergeMediaProcessingSettings(DEFAULT_MEDIA_PROCESSING_SETTINGS, {
        audio: { bitratesKbps: [] },
      }),
    400,
    "INVALID_MEDIA_PROCESSING_SETTINGS",
  );
});

void test("a video snapshot carries the profile and the site's playableWhen", () => {
  const snapshot = buildVideoProfileSnapshot(advanced(), {
    ...DEFAULT_MEDIA_PROCESSING_SETTINGS,
    video: {
      ...DEFAULT_MEDIA_PROCESSING_SETTINGS.video,
      playableWhen: "first_ready",
    },
  });
  assert.equal(snapshot.kind, "video");
  assert.equal(snapshot.profileId, ADVANCED_ID);
  assert.equal(snapshot.profileName, "My camera");
  assert.equal(snapshot.playableWhen, "first_ready");
  assert.deepEqual(snapshot.extraArgs, advanced().extraArgs);
  assert.ok(mediaJobSnapshotSchema.safeParse(snapshot).success);
});

void test("an audio snapshot uses the audio settings and 6 s segments", () => {
  const snapshot = buildAudioProfileSnapshot(DEFAULT_MEDIA_PROCESSING_SETTINGS);
  assert.deepEqual(snapshot, {
    kind: "audio",
    bitratesKbps: DEFAULT_MEDIA_PROCESSING_SETTINGS.audio.bitratesKbps,
    channels: DEFAULT_MEDIA_PROCESSING_SETTINGS.audio.channels,
    normalize: DEFAULT_MEDIA_PROCESSING_SETTINGS.audio.normalize,
    segmentSeconds: 6,
  });
});

void test("an audio snapshot carries Opus when the site chose it", () => {
  const snapshot = buildAudioProfileSnapshot({
    ...DEFAULT_MEDIA_PROCESSING_SETTINGS,
    audio: { ...DEFAULT_MEDIA_PROCESSING_SETTINGS.audio, codec: "opus" },
  });
  assert.equal(snapshot.codec, "opus");
  assert.ok(mediaJobSnapshotSchema.safeParse(snapshot).success);
});

void test("a job plan never upscales a known source", () => {
  const snapshot = buildVideoProfileSnapshot(
    builtin(),
    DEFAULT_MEDIA_PROCESSING_SETTINGS,
  );
  const plan = planVideoJob(snapshot, { width: 1280, height: 720, fps: 30 });
  // Camera ticks 1080p, 720p, 480p, 360p, 240p.
  assert.deepEqual(plan.qualities, ["1080p", "720p", "480p", "360p", "240p"]);
  assert.deepEqual(plan.renditions, [
    { quality: "1080p", status: "not_applicable" },
    { quality: "720p", status: "pending" },
    { quality: "480p", status: "pending" },
    { quality: "360p", status: "pending" },
    { quality: "240p", status: "pending" },
  ]);
  assert.equal(plan.profileId, SITE_PROFILE_ID);
  assert.equal(plan.requiredTag, null);
});

void test("a job plan leaves every ticked rung pending when the size is unknown", () => {
  const snapshot = buildVideoProfileSnapshot(
    builtin(),
    DEFAULT_MEDIA_PROCESSING_SETTINGS,
  );
  const plan = planVideoJob(snapshot, { width: null, height: null });
  assert.ok(
    plan.renditions.every((rendition) => rendition.status === "pending"),
  );
  assert.deepEqual(
    plan.renditions.map((rendition) => rendition.quality),
    plan.qualities,
  );
});

void test("a job plan takes the profile's required worker tag", () => {
  const profile = advanced();
  profile.encoder = { ...profile.encoder, requiredTag: "gpu" };
  const plan = planVideoJob(
    buildVideoProfileSnapshot(profile, DEFAULT_MEDIA_PROCESSING_SETTINGS),
    { height: 1080, width: 1920 },
  );
  assert.equal(plan.requiredTag, "gpu");
});
