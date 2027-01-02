/**
 * Case 7: three quick pause/play cycles at full quality. The quality has to
 * stay where it was.
 *
 * Audit finding 3.27: the player counts each pause as a slow picture, and
 * the third resume within six seconds lowers the quality (1080p to 720p in
 * 12 of 12 runs).
 */
import { heightLost, ready, trackHeights } from "../support/analysis.ts";
import { gateCase, test } from "../support/gate.ts";
import {
  latestTrack,
  playedOn,
  pressPauseKey,
  startLesson,
} from "../support/player.ts";

test(
  "7 three pause/play cycles keep the quality",
  gateCase({
    id: "pause-cycles",
    run: async (run) => {
      const { session, metrics, facts } = run;
      metrics.caseReady = null;
      metrics.heightLostAfterCycles = null;
      await startLesson(run, run.lessons[0] as string);
      await session.watch(20_000);

      const before = latestTrack(session);
      facts.trackBeforeCycles = before;

      const cyclesFrom = Date.now();
      for (let cycle = 0; cycle < 3; cycle++) {
        await pressPauseKey(session, "pause");
        await session.watch(1_500);
        await pressPauseKey(session, "play");
        await session.watch(1_200);
      }
      const cyclesEnd = Date.now();
      await session.watch(10_000);
      await playedOn(run, cyclesEnd);
      // The case is about losing the full quality in real pauses: 1080p has
      // to be there first, and the key has to have paused and played.
      metrics.caseReady = ready.pauseCycles(
        before,
        session.recording.events,
        cyclesFrom,
      )
        ? 1
        : 0;

      if (before) {
        const { samples } = session.recording;
        metrics.heightLostAfterCycles = heightLost(
          before,
          samples,
          cyclesFrom,
          cyclesEnd,
        );
        facts.trackHeightsAfterCycles = trackHeights(samples, cyclesFrom).map(
          (step) => step.height,
        );
      }
    },
  }),
);
