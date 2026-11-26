import type { ComponentProps } from "react";
import { MotionConfig, useReducedMotion } from "motion/react";
import { QuizAttemptPanel } from "../QuizAttemptPanel";

const QUIZ_TRANSITION = { type: "spring", duration: 0.25, bounce: 0 } as const;
const INSTANT_TRANSITION = { duration: 0 } as const;

/**
 * The quiz attempt as its own chunk, loaded when a learner opens a quiz:
 * the panel and Motion never weigh on the lesson page's first load. Every
 * animation inside takes its timing from here and none sets its own, so a
 * learner who asks for less motion sees each change at once.
 */
export default function LazyQuizAttempt(
  props: ComponentProps<typeof QuizAttemptPanel>,
) {
  const reduceMotion = useReducedMotion();
  return (
    <MotionConfig
      reducedMotion="user"
      transition={reduceMotion ? INSTANT_TRANSITION : QUIZ_TRANSITION}
    >
      <QuizAttemptPanel {...props} />
    </MotionConfig>
  );
}
