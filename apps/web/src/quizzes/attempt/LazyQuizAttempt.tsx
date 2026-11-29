import { useSyncExternalStore, type ComponentProps } from "react";
import { MotionConfig } from "motion/react";
import { QuizAttemptPanel } from "../QuizAttemptPanel";

const QUIZ_TRANSITION = { type: "spring", duration: 0.25, bounce: 0 } as const;
const INSTANT_TRANSITION = { duration: 0 } as const;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function prefersReducedMotion() {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * Whether the learner asks for less motion, kept up to date while the quiz
 * is open. Motion's own `useReducedMotion` reads the setting once, when the
 * quiz opens, so turning it on mid-quiz left the option's tick drawing in.
 */
function useReducedMotionSetting() {
  return useSyncExternalStore(
    subscribeToReducedMotion,
    prefersReducedMotion,
    () => false,
  );
}

/**
 * The quiz attempt as its own chunk, loaded when a learner opens a quiz:
 * the panel and Motion never weigh on the lesson page's first load. Every
 * animation inside takes its timing from here and none sets its own, so a
 * learner who asks for less motion sees each change at once.
 */
export default function LazyQuizAttempt(
  props: ComponentProps<typeof QuizAttemptPanel>,
) {
  const reduceMotion = useReducedMotionSetting();
  return (
    <MotionConfig
      reducedMotion="user"
      transition={reduceMotion ? INSTANT_TRANSITION : QUIZ_TRANSITION}
    >
      <QuizAttemptPanel {...props} />
    </MotionConfig>
  );
}
