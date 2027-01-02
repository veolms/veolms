/**
 * Case 3: the learner rests the pointer on lesson B's row for 0.3 seconds,
 * then clicks it. The rest starts the player's preparation of B; the click
 * lands while that is under way, which is where preparations were lost.
 */
import { sameCourse } from "../support/env.ts";
import { gateCase, test } from "../support/gate.ts";
import { changeLesson, playedOn, startLesson } from "../support/player.ts";

test(
  "3 hover the next lesson for 0.3 s, then click it",
  gateCase({
    id: "hover-then-click",
    skip: (env) =>
      env.lessons.length >= 2 &&
      sameCourse(env.lessons[0] as string, env.lessons[1] as string)
        ? null
        : "needs two lessons of one course as the first two entries of PLAYER_GATE_LESSONS",
    run: async (run) => {
      const { session, lessons } = run;
      await startLesson(run, lessons[0] as string);
      await session.watch(8_000);
      const change = await changeLesson(run, lessons[1] as string, {
        hoverMs: 300,
      });
      // Without the player's own mark for it, the rest on the row started
      // no preparation: the case then tested a plain click, like case 2.
      if (
        !session.recording.events.some(
          (event) => event.kind === "mark" && event.name === "standby-prepare",
        )
      ) {
        run.facts.notValid =
          "the rest on the row started no preparation (no standby-prepare mark)";
        return;
      }
      await session.watch(25_000);

      await playedOn(run, change.movingAt, change);
    },
  }),
);
