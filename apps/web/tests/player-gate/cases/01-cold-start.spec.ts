/**
 * Case 1: a visitor opens a lesson for the first time (fresh browser
 * profile), presses Play and watches for 40 seconds.
 *
 * Also the case that checks the player library the page really loaded for
 * the markers of the project's Shaka patch.
 */
import { gateCase, test } from "../support/gate.ts";
import { playedOn, startLesson } from "../support/player.ts";

test(
  "1 cold start of a lesson, 40 s of play",
  gateCase({
    id: "cold-start",
    run: async (run) => {
      const { session, metrics } = run;
      metrics.playerLibraryPatched = null;
      const start = await startLesson(run, run.lessons[0] as string);
      await session.watch(40_000);

      await playedOn(run, start.movingAt);
      const patch = session.library?.patch;
      if (patch) metrics.playerLibraryPatched = patch.patched ? 1 : 0;
    },
  }),
);
