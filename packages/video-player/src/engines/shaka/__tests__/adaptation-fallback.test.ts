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
  STEP_UP_CLEAN_TICKS,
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

  it("holds the strain notice back while a picture above the lowest limit is on screen", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    controller.recordStepDownCap(360, 0);
    const suppressed = (currentHeight: number) =>
      controller.shouldSuppressStrainNotice({
        now: 60_000,
        autoQuality: true,
        currentHeight,
        availableHeights: [1080, 720, 360],
        isAv1Active: false,
        canSwitchToH264: false,
      });
    assert.equal(suppressed(1080), true);
    assert.equal(suppressed(360), false);
  });

  it("brings a picture above the limit down to it, not below it (a held height under a kept limit)", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0, false);
    controller.restoreCap(360, [360, 720, 1080]);
    const lesson = watching(controller, ADAPTATION_GRACE_MS);
    const heights = { currentHeight: 1080, availableHeights: [360, 720, 1080] };
    lesson.lagging(heights);
    lesson.lagging(heights);
    assert.deepEqual(lesson.lagging(heights), {
      type: "step-down",
      toHeight: 360,
      reason: "av-lag",
    });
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

/** A lesson watched second by second, as the engine samples it. */
function watching(controller: AutoQualityPressureController, start = 0) {
  let now = start;
  let time = 10;
  let frames = 0;
  const played: number[] = [];
  const tick = (slow: boolean, overrides: Partial<AdaptationSample>) => {
    const rate = overrides.playbackRate ?? 1;
    now += 1_000;
    time += slow ? 0.4 * rate : rate;
    frames += 30;
    played.push(time);
    return controller.evaluateTick(
      makeSample({
        now,
        currentTime: time,
        playbackRate: rate,
        totalVideoFrames: frames,
        isAv1Active: false,
        canSwitchToH264: false,
        ...overrides,
      }),
    );
  };
  return {
    clean: (overrides: Partial<AdaptationSample> = {}) =>
      tick(false, overrides),
    /** The picture a quarter of a second behind the sound, the clock on time. */
    lagging: (overrides: Partial<AdaptationSample> = {}) =>
      tick(false, { videoLagSeconds: 0.4, ...overrides }),
    /** As the engine tells it: a seek starts the measuring over. */
    seek: (to: number) => {
      time = to;
      controller.notePlaybackTransition(now);
    },
    /** The second of video each sample was taken at. */
    played,
    /** The picture cannot keep up with the clock. */
    slow: (overrides: Partial<AdaptationSample> = {}) => tick(true, overrides),
    /** `count` clean seconds: what was done in them, without the "none". */
    cleanFor: (count: number, overrides: Partial<AdaptationSample> = {}) => {
      const done: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const action = tick(false, overrides);
        if (action.type !== "none") done.push(action.type);
      }
      return done;
    },
    /** A pause or a hidden tab: no samples. */
    away: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

describe("no strain reading before a lesson's first frames", () => {
  // Loaded and asked to play, the playhead still: the decoder is starting,
  // or the key is on its way. It read as a picture that cannot keep up.
  const starting = (now: number, frames: number | null) =>
    makeSample({
      now,
      currentTime: 0,
      playbackRate: 1,
      bufferedAhead: 8,
      readyState: 1,
      totalVideoFrames: frames,
      droppedVideoFrames: frames,
      isAv1Active: false,
      canSwitchToH264: false,
    });

  for (const [what, frames] of [
    ["no frame counted yet", 0],
    ["no picture size yet", null],
  ] as const) {
    it(`keeps the quality while the picture has not started (${what})`, () => {
      const controller = new AutoQualityPressureController();
      controller.reset(0);
      for (let now = 3_000; now <= 12_000; now += 1_000) {
        assert.equal(
          controller.evaluateTick(starting(now, frames)).type,
          "none",
        );
      }
      assert.equal(controller.adaptationCapHeight, null);
      assert.equal(controller.lastPressuredAt, 0);
    });
  }

  it("does not hold the first second of picture against the still seconds before it", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    for (let now = 3_000; now <= 6_000; now += 1_000) {
      controller.evaluateTick(starting(now, 0));
    }
    // The picture started late in this second: 0.3s of video in 1s of clock.
    controller.evaluateTick(
      makeSample({
        now: 7_000,
        currentTime: 0.3,
        playbackRate: 1,
        totalVideoFrames: 9,
      }),
    );
    assert.equal(controller.lastPressuredAt, 0);
  });

  it("still lowers a picture that is slow once it has started", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    for (let now = 3_000; now <= 6_000; now += 1_000) {
      controller.evaluateTick(starting(now, 0));
    }
    const lesson = watching(controller, 6_000);
    assert.deepEqual(
      [lesson.slow(), lesson.slow(), lesson.slow(), lesson.slow()].map(
        (action) => action.type,
      ),
      ["none", "none", "none", "step-down"],
    );
  });

  it("reads from the start with the switch off, as before", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0, false);
    const actions = [3_000, 4_000, 5_000].map(
      (now) => controller.evaluateTick(starting(now, 0)).type,
    );
    assert.deepEqual(actions, ["none", "none", "step-down"]);
  });
});

describe("the limit after clean minutes", () => {
  const lowered = (toHeight: number, switchOn = true) => {
    const controller = new AutoQualityPressureController();
    controller.reset(0, switchOn);
    controller.recordStepDownCap(toHeight, 0);
    return { controller, lesson: watching(controller, ADAPTATION_COOLDOWN_MS) };
  };

  it("goes up one step after two clean minutes, and is gone at the top", () => {
    const { controller, lesson } = lowered(480);
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1), []);
    assert.equal(controller.adaptationCapHeight, 480);
    assert.deepEqual(lesson.clean(), { type: "step-up", toHeight: 720 });
    assert.equal(controller.adaptationCapHeight, 720);

    // The 15s loaded at the raise play out before a clean second counts.
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1 + 14), []);
    assert.deepEqual(lesson.clean(), { type: "step-up", toHeight: 1080 });
    assert.equal(controller.adaptationCapHeight, null);
    assert.deepEqual(lesson.cleanFor(3 * STEP_UP_CLEAN_TICKS), []);
  });

  it("starts counting again after a strained second", () => {
    const { controller, lesson } = lowered(480);
    lesson.cleanFor(100);
    assert.equal(lesson.slow().type, "none");
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1), []);
    assert.equal(lesson.clean().type, "step-up");
    assert.equal(controller.adaptationCapHeight, 720);
  });

  it("counts seconds watched, not a pause", () => {
    const { lesson } = lowered(480);
    lesson.cleanFor(60);
    lesson.away(10 * 60_000);
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 61), []);
    assert.equal(lesson.clean().type, "step-up");
  });

  it("starts counting again when the speed goes up", () => {
    const { lesson } = lowered(480);
    lesson.cleanFor(100);
    const faster = { playbackRate: 2 };
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1, faster), []);
    assert.equal(lesson.clean(faster).type, "step-up");
  });

  it("stays where it is for a quality picked by hand", () => {
    const { controller, lesson } = lowered(480);
    assert.deepEqual(
      lesson.cleanFor(2 * STEP_UP_CLEAN_TICKS, { autoQuality: false }),
      [],
    );
    assert.equal(controller.adaptationCapHeight, 480);
  });

  it("waits twice as long after a raise that did not hold", () => {
    const { controller, lesson } = lowered(480);
    lesson.cleanFor(STEP_UP_CLEAN_TICKS);
    assert.equal(controller.adaptationCapHeight, 720);
    // The taller picture reaches the screen and the computer strains again.
    lesson.cleanFor(60, { currentHeight: 720 });
    const again = { currentHeight: 720 };
    assert.deepEqual(
      [lesson.slow(again), lesson.slow(again), lesson.slow(again)].map(
        (action) => action.type,
      ),
      ["none", "none", "step-down"],
    );
    assert.equal(controller.adaptationCapHeight, 480);
    lesson.away(ADAPTATION_COOLDOWN_MS);

    assert.deepEqual(lesson.cleanFor(2 * STEP_UP_CLEAN_TICKS - 1), []);
    assert.equal(lesson.clean().type, "step-up");

    // And four times as long after the second: the engine's own step down
    // (a frozen picture) counts as the pressure readings do.
    lesson.cleanFor(30);
    controller.recordStepDownCap(480, lesson.now());
    lesson.away(ADAPTATION_COOLDOWN_MS);
    assert.deepEqual(lesson.cleanFor(4 * STEP_UP_CLEAN_TICKS - 1), []);
    assert.equal(lesson.clean().type, "step-up");
  });

  it("waits no longer after a raise that held", () => {
    const { controller, lesson } = lowered(480);
    lesson.cleanFor(STEP_UP_CLEAN_TICKS);
    // Held for as long as it was waited for, with a strained second since
    // that keeps the next raise away.
    lesson.cleanFor(80);
    lesson.slow();
    lesson.cleanFor(60);
    controller.recordStepDownCap(480, lesson.now());
    lesson.away(ADAPTATION_COOLDOWN_MS);
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1), []);
    assert.equal(lesson.clean().type, "step-up");
  });

  it("stays down with the switch off, as before", () => {
    const { controller, lesson } = lowered(480, false);
    assert.deepEqual(lesson.cleanFor(3 * STEP_UP_CLEAN_TICKS), []);
    assert.equal(controller.adaptationCapHeight, 480);
  });
});

describe("the limit after clean minutes, with minutes loaded ahead", () => {
  const LOADED = { bufferedAhead: 300 };
  const raised = () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    controller.recordStepDownCap(480, 0);
    const lesson = watching(controller, ADAPTATION_COOLDOWN_MS);
    lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1, LOADED);
    assert.equal(lesson.clean(LOADED).type, "step-up");
    return { controller, lesson };
  };

  it("counts no clean second, and raises no further, until the raised picture plays", () => {
    const { controller, lesson } = raised();
    // 299 more seconds of the lower picture, then two clean minutes of 720p.
    assert.deepEqual(
      lesson.cleanFor(299 + STEP_UP_CLEAN_TICKS - 1, LOADED),
      [],
    );
    assert.equal(controller.adaptationCapHeight, 720);
    assert.equal(lesson.clean(LOADED).type, "step-up");
  });

  it("doubles the wait when the raised picture strains as soon as it plays", () => {
    const { controller, lesson } = raised();
    lesson.cleanFor(300, LOADED);
    const seen = { ...LOADED, currentHeight: 720 };
    assert.deepEqual(
      [lesson.lagging(seen), lesson.lagging(seen)].map((action) => action.type),
      ["none", "step-down"],
    );
    assert.equal(controller.adaptationCapHeight, 480);
    lesson.away(ADAPTATION_COOLDOWN_MS);
    assert.deepEqual(lesson.cleanFor(2 * STEP_UP_CLEAN_TICKS - 1, LOADED), []);
    assert.equal(lesson.clean(LOADED).type, "step-up");
  });

  for (const [where, to] of [
    ["past what was loaded", 2_000],
    ["back before the raise", 0],
  ] as const) {
    it(`counts again after a seek ${where}: what plays there is fetched anew`, () => {
      const { lesson } = raised();
      lesson.cleanFor(20, LOADED);
      lesson.seek(to);
      // The first second after a seek is not read.
      assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS, LOADED), []);
      assert.equal(lesson.clean(LOADED).type, "step-up");
    });
  }

  /**
   * Ninety minutes on a computer that plays 480p and strains at anything
   * taller, with `loaded` seconds ahead: how often the limit moved. A raise
   * plays after what is loaded; a step down 8s ahead, where the engine cut.
   */
  function limitChanges(loaded: number): number {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    let limit = 1080;
    let changes = 0;
    /** The height playing from each second of video on. */
    const onScreen = [{ from: 0, height: 1080 }];
    for (let second = 1; second <= 90 * 60; second += 1) {
      const height = onScreen.findLast((item) => item.from <= second)!.height;
      const action = controller.evaluateTick(
        makeSample({
          now: second * 1_000,
          currentTime: second,
          playbackRate: 1,
          bufferedAhead: loaded,
          totalVideoFrames: second * 30,
          videoLagSeconds: height > 480 ? 0.4 : 0,
          currentHeight: limit,
          isAv1Active: false,
          canSwitchToH264: false,
        }),
      );
      if (action.type !== "step-down" && action.type !== "step-up") continue;
      changes += 1;
      limit = action.toHeight;
      const from = second + (action.type === "step-up" ? loaded : 8);
      while (onScreen.at(-1)!.from >= from) onScreen.pop();
      onScreen.push({ from, height: limit });
      if (action.type === "step-down") controller.holdReadings(second, from);
    }
    return changes;
  }

  for (const loaded of [30, 60, 120, 300]) {
    it(`does not go up and down all lesson with ${loaded}s loaded`, () => {
      // Two steps down to 480p, then raises 2, 4, 8, 16, 32 minutes apart,
      // each taken back when it plays.
      const changes = limitChanges(loaded);
      assert.ok(changes <= 12, `${changes} changes in 90 minutes`);
    });
  }

  it("counts no clean second while the line holds the picture under the limit", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    controller.recordStepDownCap(720, 0);
    const lesson = watching(controller, ADAPTATION_COOLDOWN_MS);
    assert.deepEqual(
      lesson.cleanFor(3 * STEP_UP_CLEAN_TICKS, { currentHeight: 360 }),
      [],
    );
    assert.equal(controller.adaptationCapHeight, 720);
    const carried = { currentHeight: 720 };
    assert.deepEqual(lesson.cleanFor(STEP_UP_CLEAN_TICKS - 1, carried), []);
    assert.equal(lesson.clean(carried).type, "step-up");
  });
});

describe("readings after a step down that cut the buffer", () => {
  /** Lowered at second 10 of the video, the cut 8s ahead. */
  const cut = () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    controller.recordStepDownCap(720, 0);
    controller.holdReadings(10, 18);
    return watching(controller, ADAPTATION_COOLDOWN_MS);
  };
  const strained = { currentHeight: 720 };
  /** The second of video the next step down came at, the picture lagging. */
  const nextStepDown = (lesson: ReturnType<typeof cut>) => {
    for (let second = 0; second < 30; second += 1) {
      if (lesson.lagging(strained).type === "step-down") {
        return lesson.played.at(-1);
      }
    }
    return null;
  };

  it("wait until the playhead has passed the cut", () => {
    // 18 is the first second of the lower picture, 19 and 20 the two lagging
    // ones it takes; without the wait it came at second 13.
    assert.equal(nextStepDown(cut()), 20);
  });

  it("wait as long after a pause on the way there", () => {
    const lesson = cut();
    lesson.lagging(strained);
    lesson.away(10 * 60_000);
    assert.equal(nextStepDown(lesson), 20);
  });

  it("keep the notice about a struggling device waiting", () => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    const waits = () =>
      controller.shouldSuppressStrainNotice({
        now: 60_000,
        autoQuality: true,
        currentHeight: 360,
        availableHeights: [360],
        isAv1Active: false,
        canSwitchToH264: false,
      });
    assert.equal(waits(), false);
    controller.holdReadings(10, 18);
    assert.equal(waits(), true);
  });

  it("end with a seek away from what was kept", () => {
    const lesson = cut();
    lesson.seek(500);
    assert.equal(nextStepDown(lesson), 503);
  });
});
