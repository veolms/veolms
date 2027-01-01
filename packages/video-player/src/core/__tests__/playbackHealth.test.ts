/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { VideoEngineError } from "../errors";
import {
  buildPlaybackHealth,
  connectOf,
  keyOutcomeOf,
  recoveryStepOf,
  waitingStepOf,
  type EngineHealth,
  type PlaybackHealthInput,
  type RequestTiming,
} from "../playbackHealth";

const engine: EngineHealth = {
  videoCodec: "avc1.640028",
  streamFormat: "dash",
  encrypted: false,
  browserKeys: false,
  droppedFrames: 3,
  totalFrames: 900,
  maxLagMs: 20,
  estimateKbps: 21_000,
  canPlayAt: 1_400.4,
  firstPictureAt: 1_450,
  keyMs: null,
};
const input = (more: Partial<PlaybackHealthInput> = {}) => ({
  appBuild: "abc123",
  engine,
  firstCodec: "av01.0.08M.08",
  loadStartedAt: 1_000,
  askedAt: 800,
  loaderMs: 250.6,
  topSpeed: 1.5,
  strainNotices: 0,
  streamRetries: [],
  keyOutcome: null,
  waitingStep: null,
  leftBeforeStart: false,
  marks: [],
  requests: [],
  startAnswer: undefined,
  connection: undefined,
  ...more,
});
const request = (more: Partial<RequestTiming>): RequestTiming => ({
  name: "https://media.test/seg-1.m4s",
  startTime: 1_100,
  responseEnd: 1_300,
  requestStart: 1_150,
  connectStart: 1_110,
  connectEnd: 1_140,
  transferSize: 5_000,
  ...more,
});
const error = (code: string, details: readonly unknown[]) =>
  new VideoEngineError({ category: "DRM", code, message: "x", details });

describe("the health report", () => {
  it("tells a lesson that started and played", () => {
    assert.deepEqual(buildPlaybackHealth(input()), {
      appBuild: "abc123",
      videoCodec: "avc1.640028",
      firstCodec: "av01.0.08M.08",
      streamFormat: "dash",
      decryptPath: "none",
      clickToFrameMs: 650,
      canPlayMs: 400,
      maxLagMs: 20,
      loaderMs: 251,
      droppedFrames: 3,
      totalFrames: 900,
      topSpeed: 1.5,
      strainNotices: 0,
      connection: { estimateKbps: 21_000 },
      preloadUsed: false,
    });
  });

  it("leaves out what is not known, and never sends a zero for it", () => {
    const report = buildPlaybackHealth(
      input({ engine: null, askedAt: null, loaderMs: null, firstCodec: null }),
    );
    assert.deepEqual(report, {
      appBuild: "abc123",
      topSpeed: 1.5,
      strainNotices: 0,
      preloadUsed: false,
    });
  });

  it("tells who decrypts, by where the keys are", () => {
    const path = (more: Partial<EngineHealth>) =>
      buildPlaybackHealth(input({ engine: { ...engine, ...more } }))
        .decryptPath;
    assert.equal(path({ encrypted: true, browserKeys: true }), "browser");
    assert.equal(path({ encrypted: true }), "script");
    assert.equal(path({ encrypted: true, firstPictureAt: null }), undefined);
  });

  it("keeps every number in the bounds of the server", () => {
    const report = buildPlaybackHealth(
      input({
        engine: { ...engine, firstPictureAt: 9e9, totalFrames: 9e9 },
        loaderMs: -5,
        topSpeed: 40,
        strainNotices: 5_000,
        streamRetries: Array.from({ length: 30 }, () => ({
          code: "X".repeat(50),
          atSeconds: 12.34,
        })),
      }),
    );
    assert.equal(report.clickToFrameMs, 600_000);
    assert.equal(report.totalFrames, 100_000_000);
    assert.equal(report.loaderMs, undefined);
    assert.equal(report.topSpeed, 16);
    assert.equal(report.strainNotices, 1_000);
    assert.equal(report.recoverySteps?.length, 20);
    assert.deepEqual(report.recoverySteps?.[0], {
      kind: "stream_retry",
      from: "X".repeat(32),
      atSeconds: 12.3,
    });
  });

  it("does not take the marks and requests of the lesson before", () => {
    const old = {
      name: "veo:media-recovery",
      startTime: 900,
      detail: { startTime: 5 },
    };
    const report = buildPlaybackHealth(
      input({
        marks: [old, { ...old, startTime: 1_200 }],
        requests: [request({ startTime: 900, connectEnd: 1_110 }), request({})],
      }),
    );
    assert.deepEqual(report.recoverySteps, [{ kind: "reload", atSeconds: 5 }]);
    assert.deepEqual(report.connects, {
      firstPiece: { ms: 30, reused: false },
    });
  });

  it("counts a prepared lesson only while it was not dropped again", () => {
    const used = (...names: string[]) =>
      buildPlaybackHealth(
        input({ marks: names.map((name) => ({ name, startTime: 500 })) }),
      ).preloadUsed;
    assert.equal(used("veo:preload-adopted-on-attach"), true);
    assert.equal(
      used("veo:preload-adopted-on-attach", "veo:preload-codec-mismatch"),
      false,
    );
    assert.equal(
      used("veo:standby-switched", "veo:preload-start-mismatch"),
      true,
    );
    assert.equal(used("veo:shaka-load"), false);
  });

  it("tells a connection only where the browser lets it be read", () => {
    assert.equal(connectOf(request({ requestStart: 0 })), undefined);
    assert.equal(connectOf(request({ transferSize: 0 })), undefined);
    assert.deepEqual(connectOf(request({ connectEnd: 1_110 })), {
      reused: true,
    });
  });

  it("names the repairs, and nothing that is none", () => {
    const step = (name: string, detail: object) =>
      recoveryStepOf({ name: `veo:${name}`, startTime: 0, detail });
    assert.deepEqual(
      step("auto-quality-step-down", { fromHeight: 1080, toHeight: 720 }),
      { kind: "step_down", from: "1080p", to: "720p" },
    );
    assert.deepEqual(
      step("codec-switch-smooth", { from: "av01", to: "avc1" }),
      {
        kind: "codec_switch",
        from: "av01",
        to: "avc1",
      },
    );
    assert.equal(step("decode-recovery", { step: "test-passed" }), null);
    assert.equal(step("shaka-load", { id: "x" }), null);
  });

  it("tells a refused key from one that never came", () => {
    const of = (inner: object) => keyOutcomeOf(error("SHAKA_6007", [inner]));
    assert.equal(of({ code: 1001, data: ["u", 403] }), "refused");
    assert.equal(of({ code: 1001, data: ["u", 503] }), null);
    assert.equal(of({ code: 1003, data: [] }), "timed_out");
    assert.equal(keyOutcomeOf(error("SHAKA_1001", ["u", 403])), null);
    assert.equal(
      buildPlaybackHealth(input({ engine: { ...engine, keyMs: 120 } }))
        .keyOutcome,
      "answered",
    );
  });

  it("names the step a start waits for", () => {
    const step = (more: object) =>
      waitingStepOf({
        awaitingKey: false,
        loaded: false,
        playlistHere: false,
        bufferedAhead: 0,
        ...more,
      });
    assert.equal(step({}), "playlist");
    assert.equal(step({ playlistHere: true }), "first_pieces");
    assert.equal(step({ loaded: true }), "first_pieces");
    assert.equal(step({ loaded: true, bufferedAhead: 4 }), "decoder");
    assert.equal(step({ loaded: true, awaitingKey: true }), "key");
  });
});
