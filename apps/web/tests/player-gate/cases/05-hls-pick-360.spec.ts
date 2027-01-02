/**
 * Case 5: on an HLS lesson, the learner picks 360p fifteen seconds into
 * play. The playhead has to stay where it is.
 *
 * Audit finding 8.1: without the project's Shaka patch the next piece lands
 * past the old buffer end and the playhead jumps ahead by a minute or more.
 *
 * Needs an HLS lesson in PLAYER_GATE_HLS_LESSON.
 */
import { ready, tracksSince } from "../support/analysis.ts";
import { gateCase, test } from "../support/gate.ts";
import {
  latestTrack,
  pickQuality,
  playedOn,
  startLesson,
} from "../support/player.ts";

test(
  "5 HLS: pick 360p at 15 s",
  gateCase({
    id: "hls-pick-360",
    skip: (env) =>
      env.hlsLesson
        ? null
        : "PLAYER_GATE_HLS_LESSON is not set: no HLS lesson to test (case 5 covers HLS only)",
    run: async (run) => {
      const { session, metrics, facts, env } = run;
      metrics.caseReady = null;
      await startLesson(run, env.hlsLesson as string);
      await session.watch(15_000);

      const before = latestTrack(session);
      const pick = await pickQuality(session, "360p");
      facts.menu = pick.menu;
      facts.trackBefore = before;
      const pickedAt = Date.now();
      // The jump came with the first pieces of the new quality.
      await session.watch(30_000);
      // A pick by hand empties the buffer: the first seconds may stand.
      await playedOn(run, pickedAt + 5_000);
      // An HLS lesson that went to 360p by the pick: the state under test.
      metrics.caseReady = ready.hlsPick(
        before,
        pick.picked,
        tracksSince(session.recording.samples, pickedAt),
      )
        ? 1
        : 0;
      facts.trackAfter = latestTrack(session);
    },
  }),
);
