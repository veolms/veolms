/**
 * Case 4: the start on an older laptop: no AV1 hardware decoder, H.264
 * hardware decoding kept, the browser held to two slow processors (see
 * support/session.ts, "older-laptop").
 *
 * Audit finding 3.2: on such a computer the player starts AV1 in software,
 * then loads the lesson again in H.264 a few seconds into play.
 */
import { countTracksNot } from "../support/analysis.ts";
import { gateCase, test } from "../support/gate.ts";
import { playedOn, startLesson } from "../support/player.ts";

test(
  "4 start on an older laptop (two slow processors, no AV1 hardware)",
  gateCase({
    id: "older-laptop",
    device: "older-laptop",
    budgetSeconds: 420,
    run: async (run) => {
      const { session, metrics, facts } = run;
      const start = await startLesson(run, run.lessons[0] as string, {
        pictureMs: 180_000,
        playMs: 60_000,
      });
      await session.watch(40_000);

      await playedOn(run, start.movingAt);
      metrics.notH264Readings = countTracksNot(
        session.recording.samples,
        "avc1",
      );
      // What the player decided for this device, as it keeps it.
      facts.codecDecision = await session.page
        .evaluate(() => localStorage.getItem("veolms.videoCodec"))
        .catch(() => null);
    },
  }),
);
