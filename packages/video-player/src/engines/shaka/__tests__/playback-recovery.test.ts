/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  canSeekToRecover,
  isDecoderBoundFailure,
  PlaybackRecoveryStateManager,
  STARVED_NUDGE_MAX_ATTEMPTS,
  STARVED_NUDGE_RECOVERY_RESET_MS,
  starvedNudgeDelayMs,
  StarvedNudgeTracker,
} from "../playbackRecovery";

describe("StarvedNudgeTracker", () => {
  it("applies exponential backoff (10s -> 20s -> 40s) and caps retries at 3", () => {
    assert.equal(starvedNudgeDelayMs(0), 10_000);
    assert.equal(starvedNudgeDelayMs(1), 20_000);
    assert.equal(starvedNudgeDelayMs(2), 40_000);
    assert.equal(starvedNudgeDelayMs(3), 40_000);

    const tracker = new StarvedNudgeTracker();

    // Attempt 1 allowed after 10s when genuinely empty at playhead
    assert.equal(
      tracker.evaluate({
        now: 9_999,
        starvedSince: 0,
        aheadSeconds: 0,
        readyState: 2,
        decoderPressured: false,
      }).allowSeekNudge,
      false,
    );
    const first = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0.05,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(first.allowSeekNudge, true);
    assert.equal(first.allowRetryStreaming, true);
    tracker.recordAttempt(10_000);

    // Attempt 2 blocked before 20s backoff elapses since previous nudge
    const tooSoon = tracker.evaluate({
      now: 25_000,
      starvedSince: 5_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(tooSoon.allowSeekNudge, false);
    assert.equal(tooSoon.reason, "backoff-wait");

    const second = tracker.evaluate({
      now: 30_000,
      starvedSince: 10_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(second.allowSeekNudge, true);
    tracker.recordAttempt(30_000);

    // Attempt 3 requires 40s backoff
    assert.equal(
      tracker.evaluate({
        now: 69_999,
        starvedSince: 10_000,
        aheadSeconds: 0,
        readyState: 2,
        decoderPressured: false,
      }).reason,
      "backoff-wait",
    );
    const third = tracker.evaluate({
      now: 70_000,
      starvedSince: 30_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(third.allowSeekNudge, true);
    tracker.recordAttempt(70_000);
    assert.equal(tracker.attempts, STARVED_NUDGE_MAX_ATTEMPTS);

    // Attempt 4 permanently capped without sustained healthy playback
    const capped = tracker.evaluate({
      now: 200_000,
      starvedSince: 80_000,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(capped.allowSeekNudge, false);
    assert.equal(capped.allowRetryStreaming, false);
    assert.equal(capped.reason, "retry-limit-reached");
  });

  it("never seeks when decoder-pressured, future data ready, or buffered ahead", () => {
    const tracker = new StarvedNudgeTracker();

    const decoderBound = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0,
      readyState: 2,
      decoderPressured: true,
    });
    assert.equal(decoderBound.allowSeekNudge, false);
    assert.equal(decoderBound.allowRetryStreaming, false);
    assert.equal(decoderBound.reason, "decoder-bound");

    const bufferedAhead = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0.4,
      readyState: 2,
      decoderPressured: false,
    });
    assert.equal(bufferedAhead.allowSeekNudge, false);
    assert.equal(bufferedAhead.allowRetryStreaming, true);
    assert.equal(bufferedAhead.reason, "buffered-ahead");

    const futureDataReady = tracker.evaluate({
      now: 10_000,
      starvedSince: 0,
      aheadSeconds: 0.1,
      readyState: 3,
      decoderPressured: false,
    });
    assert.equal(futureDataReady.allowSeekNudge, false);
    assert.equal(futureDataReady.allowRetryStreaming, true);
    assert.equal(futureDataReady.reason, "buffered-ahead");
  });

  it("resets nudge budget only after sustained healthy progress", () => {
    const tracker = new StarvedNudgeTracker();
    tracker.recordAttempt(10_000);
    tracker.recordProgress(11_000, true);
    tracker.recordProgress(20_000, false); // brief interruption breaks streak
    assert.equal(tracker.attempts, 1);

    tracker.recordProgress(25_000, true);
    tracker.recordProgress(25_000 + STARVED_NUDGE_RECOVERY_RESET_MS, true);
    assert.equal(tracker.attempts, 0);
  });
});

describe("decoder-bound seek guards", () => {
  it("flags decoder-bound failures and refuses recovery skip seeks for them", () => {
    assert.equal(isDecoderBoundFailure("PLAYHEAD_FROZEN"), true);
    assert.equal(isDecoderBoundFailure("NO_VIDEO_FRAMES"), true);
    assert.equal(isDecoderBoundFailure("STREAM_STARVED"), false);

    assert.equal(canSeekToRecover("PLAYHEAD_FROZEN", false), false);
    assert.equal(canSeekToRecover("NO_VIDEO_FRAMES", false), false);
    assert.equal(canSeekToRecover("STREAM_STARVED", true), false);
    assert.equal(canSeekToRecover("STREAM_STARVED", false), true);
  });
});

describe("PlaybackRecoveryStateManager", () => {
  it("preserves speed, live play/pause intent, position, and manual/auto quality across recovery", () => {
    const state = new PlaybackRecoveryStateManager();
    state.setPlayIntent(true);
    state.setQualityChoice("manual", 720);

    const first = state.beginRecoveryAttempt(1_000, 42.5);
    assert.equal(first.allowed, true);
    assert.equal(first.attempt, 1);
    assert.equal(first.maxAutoHeight, null);
    assert.equal(state.inFlight, true);
    assert.equal(state.isStuckNearLastRecovery(45), true);

    // User pauses while async reload is in flight; restore snapshot honors the pause.
    state.setPlayIntent(false);
    const snap = state.buildRestoreSnapshot({
      startTime: 42.5,
      fallbackPlaying: true,
      currentDesiredRate: 1.75,
      fallbackRate: 1,
    });
    assert.deepEqual(snap, {
      startTime: 42.5,
      playing: false,
      rate: 1.75,
      qualityMode: "manual",
      manualHeight: 720,
      maxAutoHeight: null,
    });
    state.finishRecoveryAttempt();
    assert.equal(state.inFlight, false);

    // Second recovery within window steps Auto cap to <=720p when in auto mode.
    state.setQualityChoice("auto", null);
    const second = state.beginRecoveryAttempt(2_000, 43.0);
    assert.equal(second.allowed, true);
    assert.equal(second.attempt, 2);
    assert.equal(second.maxAutoHeight, 720);
    state.finishRecoveryAttempt();

    const third = state.beginRecoveryAttempt(3_000, 44.0);
    assert.equal(third.allowed, true);
    assert.equal(third.attempt, 3);

    const fourth = state.beginRecoveryAttempt(4_000, 44.5);
    assert.equal(fourth.allowed, false);

    // Codec switch clears failure history while keeping manual quality / play intent intact.
    state.setQualityChoice("manual", 1080);
    state.setPlayIntent(true);
    state.clearRecoveryHistory();
    assert.equal(state.recentAttemptCount, 0);
    assert.equal(state.manualHeight, 1080);
    assert.equal(state.desiredPlaying, true);
  });
});
