/**
 * Case 6: the line goes away for 20 seconds while the buffer is empty, then
 * returns. Play has to go on within 3 seconds of the return.
 *
 * To empty the buffer at a known moment, on any line speed, the test cuts
 * the line and then moves the playhead past what is buffered. From then on
 * the player wants pieces it cannot get.
 *
 * Audit finding 3.12, fixed since: the player's retry wait was not cut short
 * when the line returned (8.7 s in the audit's run).
 */
import { clockMovesAt, ready, secondsBetween } from "../support/analysis.ts";
import { gateCase, test } from "../support/gate.ts";
import { playedOn, seekTo, startLesson } from "../support/player.ts";

test(
  "6 the line is cut for 20 s on an empty buffer, then returns",
  gateCase({
    id: "line-cut",
    run: async (run) => {
      const { session, metrics, facts } = run;
      metrics.caseReady = null;
      metrics.resumeAfterLineBackS = null;
      await startLesson(run, run.lessons[0] as string);
      await session.watch(10_000);

      const now = session.latest();
      const duration = now?.duration ?? 0;
      const target = Math.round((now?.ct ?? 0) + (now?.ahead ?? 0) + 90);
      facts.beforeCut = { ct: now?.ct, ahead: now?.ahead, duration, target };
      if (!now || target > duration - 30) {
        // Nothing to cut, and no fault of the player.
        facts.notValid =
          "the lesson is too short for the line cut: it needs about three minutes";
        return;
      }

      await session.setLine(false);
      await seekTo(session, target);
      await session.watch(20_000);
      // Standing, on an empty buffer, with play wanted: the state under test.
      const standing = session.latest();
      metrics.caseReady = ready.lineCut(session.recording.samples, target)
        ? 1
        : 0;
      facts.atLineBack = {
        ct: standing?.ct,
        ahead: standing?.ahead,
        loader: standing?.loader,
        paused: standing?.paused,
      };

      await session.setLine(true);
      const backAt = Date.now();
      await session.until(
        (recording) => clockMovesAt(recording.samples, backAt) !== null,
        40_000,
      );
      const movingAt = clockMovesAt(session.recording.samples, backAt);
      // Never, in the 40 s watched, is reported as those 40 s: over any limit.
      metrics.resumeAfterLineBackS = secondsBetween(backAt, movingAt) ?? 40;
      facts.resumed = movingAt !== null;
      await session.watch(8_000);
      if (movingAt !== null) await playedOn(run, movingAt);
    },
  }),
);
