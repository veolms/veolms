import { lazy, Suspense } from "react";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import type { LessonPracticePanelProps } from "./LessonPracticePanel";

const Panel = lazy(() => import("./LessonPracticePanel"));

const FALLBACK = (
  <div
    className="h-24 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
    aria-hidden="true"
  />
);

/**
 * A lecture's coding practice, loaded only when it is opened: the question
 * editor (CodeMirror, the runner) is never in the course editor's first
 * bundle. On the Edit lesson page the part header shows while it loads.
 */
export function LessonPracticePanelLazy(props: LessonPracticePanelProps) {
  return (
    <Suspense
      fallback={
        props.layout === "page" ? (
          <PartFrame header={props.header}>
            <div className="px-5 py-5 xl:px-7">{FALLBACK}</div>
          </PartFrame>
        ) : (
          FALLBACK
        )
      }
    >
      <Panel {...props} />
    </Suspense>
  );
}
