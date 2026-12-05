import {
  useQuizAuthoring,
  type QuizAuthoringProps,
} from "./authoring/useQuizAuthoring";
import { QuizClassicLook } from "./authoring/QuizClassicLook";
import { QuizPartLook } from "./authoring/QuizPartLook";

export type { QuizUsedIn } from "./part/QuizSettingsBody";
export type { QuizAuthoringProps } from "./authoring/useQuizAuthoring";

/**
 * The quiz builder: its state lives in `useQuizAuthoring`, and it is drawn
 * in the part look (the Edit lesson page, a note's builder panel) or the
 * classic look (the quiz builder's cards).
 */
export function QuizAuthoringPanel(props: QuizAuthoringProps) {
  const authoring = useQuizAuthoring(props);
  if (authoring.look === "part") return <QuizPartLook authoring={authoring} />;
  return <QuizClassicLook authoring={authoring} />;
}
