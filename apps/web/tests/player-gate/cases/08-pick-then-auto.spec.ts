/**
 * Case 8: the learner picks 360p by hand, then picks Auto again. On a line
 * that carries it, the full quality has to be back within 10 seconds.
 *
 * Audit finding 3.29, fixed since: on AV1, Auto stayed on the hand-picked
 * height for the rest of the lesson (each AV1 height has its own codec
 * string, and the player library keeps only tracks with the picked one).
 * `playsAv1` says whether a run could show it.
 */
import {
  ready,
  secondsBetween,
  trackReachesAt,
  tracksSince,
} from "../support/analysis.ts";
import { gateCase, test } from "../support/gate.ts";
import {
  latestTrack,
  pickQuality,
  playedOn,
  startLesson,
} from "../support/player.ts";

const WATCH_AFTER_AUTO_MS = 45_000;

test(
  "8 pick 360p by hand, then Auto: full quality returns",
  gateCase({
    id: "pick-then-auto",
    run: async (run) => {
      const { session, metrics, facts } = run;
      metrics.caseReady = null;
      metrics.autoBackToFullS = null;
      await startLesson(run, run.lessons[0] as string);
      // The case is about getting the full quality back: it has to be there.
      await session.until(() => {
        const track = latestTrack(session);
        return track !== null && track.height >= track.top;
      }, 30_000);
      await session.watch(8_000);

      const before = latestTrack(session);
      // Finding 3.29 was a fault of AV1 only.
      metrics.playsAv1 = before?.codec === "av01" ? 1 : 0;
      const low = await pickQuality(session, "360p");
      await session.until(
        () => (latestTrack(session)?.height ?? 9999) <= 360,
        15_000,
      );
      const picked = latestTrack(session);
      await session.watch(12_000);

      const auto = await pickQuality(session, "Auto");
      const autoAt = auto.pickedAt ?? Date.now();
      facts.menus = { before360: low.menu, beforeAuto: auto.menu };
      facts.tracks = { before, afterPick: picked };
      const reached = () =>
        low.picked &&
        auto.picked &&
        ready.pickThenAuto(
          before,
          picked,
          tracksSince(session.recording.samples, autoAt),
        );
      await session.until(reached, 5_000);
      metrics.caseReady = reached() ? 1 : 0;
      if (!before || metrics.caseReady !== 1) return;

      const back = () =>
        trackReachesAt(session.recording.samples, autoAt, before.top);
      await session.until(() => back() !== null, WATCH_AFTER_AUTO_MS);
      // Never, in the time watched, is reported as that time: over the limit.
      metrics.autoBackToFullS =
        secondsBetween(autoAt, back()) ?? WATCH_AFTER_AUTO_MS / 1000;
      facts.backToFull = back() !== null;
      await session.watch(10_000);
      await playedOn(run, autoAt);
      facts.trackAtEnd = latestTrack(session);
      facts.estimateAtEndMbit =
        Math.round((latestTrack(session)?.estimate ?? 0) / 1e4) / 100;
    },
  }),
);
