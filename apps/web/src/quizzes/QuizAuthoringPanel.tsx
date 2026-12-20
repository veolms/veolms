// Both looks draw with the lesson editor's kit (card, status and tile
// colours, the le-card outline): the builder loads it itself, on every
// page it opens on (the quiz builder, the course studio, the Edit lesson
// page).
import "../components/lesson-editor/lesson-editor.css";
import {
  useQuizAuthoring,
  type QuizAuthoringProps,
} from "./authoring/useQuizAuthoring";
import { QuizClassicLook } from "./authoring/QuizClassicLook";
import { QuizPartLook } from "./authoring/QuizPartLook";

export type { QuizAuthoringProps } from "./authoring/useQuizAuthoring";

/**
 * The quiz builder: its state lives in `useQuizAuthoring`, and it is drawn
 * in the part look (the Edit lesson page, a note's builder panel) or the
 * classic look (the quiz builder's cards).
 */
export function QuizAuthoringPanel(props: QuizAuthoringProps) {
  const authoring = useQuizAuthoring(props);
  if (authoring.look === "part")
    return (
      <QuizPartLook authoring={authoring} phoneLayout={props.phoneLayout} />
    );
  return <QuizClassicLook authoring={authoring} />;
}
