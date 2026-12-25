/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ADAPTATION_COOLDOWN_MS,
  ADAPTATION_GRACE_MS,
  AV_LAG_DRIFT_SECONDS,
  assessSamplePressure,
  AutoQualityPressureController,
  nextLowerAutoHeight,
  type AdaptationSample,
} from "../autoQualityAdaptation";

function makeSample(
  overrides: Partial<AdaptationSample> = {},
): AdaptationSample {
  return {
    now: 5_000,
    playing: true,
    visible: true,
    currentTime: 20,
    playbackRate: 1.5,
    bufferedAhead: 15,
    readyState: 4,
    bufferingHold: false,
    totalVideoFrames: 500,
    droppedVideoFrames: 0,
    sourceFps: 30,
    videoLagSeconds: 0,
    currentHeight: 1080,
    availableHeights: [1080, 720, 480, 360],
    autoQuality: true,
    isAv1Active: true,
    canSwitchToH264: true,
    ...overrides,
  };
}

describe("assessSamplePressure", () => {
  it("ignores display-refresh frame drops on high-fps playback when A/V sync and frame cadence stay healthy", () => {
    const prev = makeSample({
      now: 10_000,
      currentTime: 10,
      playbackRate: 2.0,
      sourceFps: 50,
      totalVideoFrames: 1000,
      droppedVideoFrames: 100,
    });
    // 100 target fps on a 60Hz display drops ~40% of frames while presenting 60fps cleanly.
    const next = makeSample({
      now: 11_000,
      currentTime: 12,
      playbackRate: 2.0,
      sourceFps: 50,
      totalVideoFrames: 1100,
      droppedVideoFrames: 140,
      videoLagSeconds: 0.01,
    });

    const assessment = assessSamplePressure(next, prev);
    assert.equal(assessment.pressured, false);
    assert.equal(assessment.severe, false);
    assert.equal(assessment.reason, "healthy");
  });

  it("flags sustained A/V lag or collapsed frame presentation even above 58 target fps", () => {
    const prev = makeSample({
      now: 10_000,
      currentTime: 10,
      playbackRate: 2.0,
      sourceFps: 50,
      totalVideoFrames: 1000,
      droppedVideoFrames: 100,
    });
    const next = makeSample({
      now: 11_000,
      currentTime: 12,
      playbackRate: 2.0,
      sourceFps: 50,
      totalVideoFrames: 1100,
      droppedVideoFrames: 185, // only 15 presented fps + explicit A/V drift
      videoLagSeconds: AV_LAG_DRIFT_SECONDS + 0.1,
    });

    const assessment = assessSamplePressure(next, prev);
    assert.equal(assessment.pressured, true);
    assert.equal(assessment.severe, true);
    assert.ok(assessment.reason.includes("av-lag"));
  });

  it("flags moderate frame-drop ratio when effective fps is within display refresh limits", () => {
    const prev = makeSample({
      now: 10_000,
      currentTime: 10,
      playbackRate: 1.25,
      sourceFps: 30,
      totalVideoFrames: 1000,
      droppedVideoFrames: 10,
    });
    const next = makeSample({
      now: 11_000,
      currentTime: 11.25,
      playbackRate: 1.25,
      sourceFps: 30,
      totalVideoFrames: 1038,
      droppedVideoFrames: 20, // 10 / 38 = 26% dropped at 37.5 effective fps
    });

    const assessment = assessSamplePressure(next, prev);
    assert.equal(assessment.pressured, true);
    assert.equal(assessment.reason, "frame-drops");
  });
});

describe("nextLowerAutoHeight", () => {
  it("picks the next strictly lower quality below the active height and cap", () => {
    assert.equal(nextLowerAutoHeight([360, 480, 720, 1080], 1080, null), 720);
    assert.equal(nextLowerAutoHeight([360, 480, 720, 1080], 1080, 720), 480);
    assert.equal(nextLowerAutoHeight([360, 480, 720, 1080], 360, 360), null);
    assert.equal(nextLowerAutoHeight([1080], 1080, null), null);
  });
});

describe("AutoQualityPressureController", () => {
  it("steps Auto down through resolution tiers before switching from AV1 to H.264, and gates PlaybackStrainNotice until exhausted", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);

    let now = ADAPTATION_GRACE_MS;
    let time = 10;
    let totalFrames = 0;
    let droppedFrames = 0;

    const pushPressuredTick = (overrides: Partial<AdaptationSample> = {}) => {
      now += 1_000;
      time += 1.5;
      totalFrames += 30;
      droppedFrames += 15; // 50% severe drop at 45 effective fps
      return controller.evaluateTick(
        makeSample({
          now,
          currentTime: time,
          totalVideoFrames: totalFrames,
          droppedVideoFrames: droppedFrames,
          videoLagSeconds: 0.4,
          ...overrides,
        }),
      );
    };

    // The engine keeps sampling once a second while a change settles.
    const sampleThroughCooldown = (currentHeight: number) => {
      for (let s = 0; s < 4; s += 1) {
        assert.equal(pushPressuredTick({ currentHeight }).type, "none");
      }
    };

    // Baseline + first severe tick stays within threshold/cooldown; wait for 2 severe ticks.
    assert.equal(pushPressuredTick().type, "none");
    assert.equal(pushPressuredTick().type, "none"); // 1st pressured after baseline
    const firstStep = pushPressuredTick({ currentHeight: 1080 });
    assert.deepEqual(firstStep, {
      type: "step-down",
      toHeight: 720,
      reason: "av-lag+frame-drops",
    });

    // While cooling down and with lower heights/H.264 remaining, strain notice stays suppressed.
    assert.equal(
      controller.shouldSuppressStrainNotice({
        now: now + 1_000,
        autoQuality: true,
        currentHeight: 720,
        availableHeights: [1080, 720, 480, 360],
        isAv1Active: true,
        canSwitchToH264: true,
      }),
      true,
    );

    // Cooldown ticks must hold off further adaptations (< 5s).
    sampleThroughCooldown(720);
    // At t = cooldown end, require fresh sustained pressure before stepping down: 720 -> 480.
    assert.equal(pushPressuredTick({ currentHeight: 720 }).type, "none");
    assert.equal(
      (pushPressuredTick({ currentHeight: 720 }) as { toHeight?: number })
        .toHeight,
      480,
    );

    sampleThroughCooldown(480);
    assert.equal(pushPressuredTick({ currentHeight: 480 }).type, "none");
    assert.equal(
      (pushPressuredTick({ currentHeight: 480 }) as { toHeight?: number })
        .toHeight,
      360,
    );

    // Still at 360p on AV1 with no lower height: switch smoothly to H.264 before warning user.
    sampleThroughCooldown(360);
    assert.equal(pushPressuredTick({ currentHeight: 360 }).type, "none");
    const codecFallback = pushPressuredTick({ currentHeight: 360 });
    assert.equal(codecFallback.type, "switch-codec-h264");

    // Once H.264 is active AND Auto is exhausted down to bottom, strain notice is allowed & emitted once.
    now += ADAPTATION_COOLDOWN_MS;
    assert.equal(
      pushPressuredTick({
        currentHeight: 360,
        isAv1Active: false,
        canSwitchToH264: false,
      }).type,
      "none",
    );
    assert.equal(
      pushPressuredTick({
        currentHeight: 360,
        isAv1Active: false,
        canSwitchToH264: false,
      }).type,
      "none",
    );
    // H.264 reset height cap so let's verify shouldSuppressStrainNotice checks remaining heights cleanly:
    assert.equal(
      controller.shouldSuppressStrainNotice({
        now: now + 10_000,
        autoQuality: true,
        currentHeight: 360,
        availableHeights: [360],
        isAv1Active: false,
        canSwitchToH264: false,
      }),
      false,
    );
  });

  it("does not switch codecs in Auto while resolution step-downs remain, and switches directly in manual quality mode", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);

    let now = ADAPTATION_GRACE_MS;
    let totalFrames = 0;
    let droppedFrames = 0;
    const tickManual = () => {
      now += 1_000;
      totalFrames += 30;
      droppedFrames += 15;
      return controller.evaluateTick(
        makeSample({
          now,
          currentTime: now / 1000,
          autoQuality: false,
          currentHeight: 1080,
          totalVideoFrames: totalFrames,
          droppedVideoFrames: droppedFrames,
          videoLagSeconds: 0.4,
        }),
      );
    };

    tickManual(); // baseline
    tickManual(); // severe #1
    const action = tickManual(); // severe #2
    assert.equal(action.type, "switch-codec-h264");
  });

  it("switches software AV1 to H.264 before giving up any height, then steps H.264 down", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);

    let now = ADAPTATION_GRACE_MS;
    let totalFrames = 0;
    let droppedFrames = 0;
    const tick = (overrides: Partial<AdaptationSample> = {}) => {
      now += 1_000;
      totalFrames += 30;
      droppedFrames += 15;
      return controller.evaluateTick(
        makeSample({
          now,
          currentTime: (now / 1000) * 1.5,
          totalVideoFrames: totalFrames,
          droppedVideoFrames: droppedFrames,
          videoLagSeconds: 0.4,
          av1Software: true,
          ...overrides,
        }),
      );
    };

    tick(); // baseline
    tick(); // severe #1
    assert.equal(tick().type, "switch-codec-h264"); // at 1080, not 720

    now += ADAPTATION_COOLDOWN_MS;
    const h264 = { isAv1Active: false, canSwitchToH264: false };
    tick(h264);
    tick(h264);
    assert.deepEqual(tick(h264), {
      type: "step-down",
      toHeight: 720,
      reason: "av-lag+frame-drops",
    });
  });

  it("does not take a pause for a slow picture: pausing often keeps the quality", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);

    let now = ADAPTATION_GRACE_MS;
    let time = 10;
    const actions: string[] = [];
    for (let pause = 0; pause < 6; pause += 1) {
      // Two seconds of healthy play, then no samples for five.
      for (let second = 0; second < 2; second += 1) {
        now += 1_000;
        time += 1;
        actions.push(
          controller.evaluateTick(
            makeSample({ now, currentTime: time, playbackRate: 1 }),
          ).type,
        );
      }
      now += 5_000;
    }
    assert.deepEqual([...new Set(actions)], ["none"]);
    assert.equal(controller.adaptationCapHeight, null);
  });

  it("still lowers a picture that is slow after a pause", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);

    let now = ADAPTATION_GRACE_MS;
    let time = 10;
    controller.evaluateTick(
      makeSample({ now, currentTime: time, playbackRate: 1 }),
    );
    now += 60_000;
    const slowSecond = () => {
      now += 1_000;
      time += 0.4;
      return controller.evaluateTick(
        makeSample({ now, currentTime: time, playbackRate: 1 }),
      ).type;
    };
    assert.deepEqual(
      [slowSecond(), slowSecond(), slowSecond(), slowSecond()],
      ["none", "none", "none", "step-down"],
    );
  });

  it("never stops the learner itself when nothing is left to lower (drops and lag alone)", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    controller.markCodecFallbackApplied(1_000, false);
    controller.recordStepDownCap(360, 1_000);

    let now = 1_000 + ADAPTATION_COOLDOWN_MS;
    let totalFrames = 0;
    let droppedFrames = 0;
    for (let i = 0; i < 10; i += 1) {
      now += 1_000;
      totalFrames += 30;
      droppedFrames += 15;
      const action = controller.evaluateTick(
        makeSample({
          now,
          currentTime: now / 1000,
          playbackRate: 1.5,
          bufferedAhead: 12,
          currentHeight: 360,
          availableHeights: [1080, 720, 480, 360],
          isAv1Active: false,
          canSwitchToH264: false,
          totalVideoFrames: totalFrames,
          droppedVideoFrames: droppedFrames,
          videoLagSeconds: 0.45,
        }),
      );
      assert.equal(action.type, "none");
    }
  });
});
