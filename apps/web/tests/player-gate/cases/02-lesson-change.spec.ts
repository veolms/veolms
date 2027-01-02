/**
 * Case 2: while lesson A plays, the learner clicks lesson B in the lesson
 * list (no resting on the row first). B has to show and play by itself.
 */
import { sameCourse } from "../support/env.ts";
import { gateCase, test } from "../support/gate.ts";
import { changeLesson, playedOn, startLesson } from "../support/player.ts";

test(
  "2 lesson change by a click, from lesson A to lesson B",
  gateCase({
    id: "lesson-change",
    skip: (env) =>
      env.lessons.length >= 2 &&
      sameCourse(env.lessons[0] as string, env.lessons[1] as string)
        ? null
        : "needs two lessons of one course as the first two entries of PLAYER_GATE_LESSONS",
    run: async (run) => {
      const { session, lessons } = run;
      await startLesson(run, lessons[0] as string);
      await session.watch(8_000);
      const change = await changeLesson(run, lessons[1] as string);
      await session.watch(25_000);

      await playedOn(run, change.movingAt, change);
    },
  }),
);
