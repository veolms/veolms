import { Dialog } from "@base-ui/react/dialog";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { lazy, Suspense, useId, useState } from "react";
import { Button } from "../../components/Button";
import "../../components/lesson-editor/lesson-editor.css";
import { useInLessonEditorDepth } from "../../components/lesson-editor/LessonEditorDepthContext";
import type { NoteBuilderTarget } from "./NoteBuilderContext";

/** The note rules a quiz must meet before the note can be published. */
const NOTE_QUIZ_RULES =
  "For a note: up to 5 questions, choice questions only, and publish it.";

// Both builders are large: fetched when the panel first opens.
const QuizAuthoringPanel = lazy(() =>
  import("../../quizzes/QuizAuthoringPanel").then((module) => ({
    default: module.QuizAuthoringPanel,
  })),
);
const NoteLabEditor = lazy(() =>
  import("../../coding-practice/authoring/LessonPracticePanel").then(
    (module) => ({ default: module.NoteLabEditor }),
  ),
);

const SLIDE = { type: "spring", bounce: 0, visualDuration: 0.25 } as const;

const BODY_FALLBACK = (
  <div
    className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
    aria-hidden="true"
  />
);

const QUIZ_FALLBACK = <div className="px-5 py-5">{BODY_FALLBACK}</div>;

export interface NoteBuilderPanelProps {
  /** What is open; null when the panel is closed. */
  target: NoteBuilderTarget | null;
  /** Done, Escape, or the quiz or lab was deleted. */
  onDone: () => void;
  /** "page": over the right of the Edit lesson page; "card": a large dialog. */
  layout: "page" | "card";
  courseId: string;
  /** May edit the lab (coding.manage); otherwise it opens read only. */
  canManageLabs: boolean;
  /** Where focus goes back to when the panel closes. */
  returnFocus: () => HTMLElement | null;
}

/**
 * The quiz builder or a lab's editor over the notes, so a quiz or lab made
 * from the note is written without leaving it. It holds the same builder as
 * the Quiz and Practice parts, with their own save and publish; Done closes
 * it and the note stays where it was.
 */
export function NoteBuilderPanel({
  target,
  onDone,
  layout,
  courseId,
  canManageLabs,
  returnFocus,
}: NoteBuilderPanelProps) {
  // The last target stays drawn while the panel slides away.
  const [shown, setShown] = useState(target);
  if (target && target !== shown) setShown(target);
  const open = target !== null;
  const isPage = layout === "page";
  // Where the quiz draws its settings (the column on the right).
  const [quizSettings, setQuizSettings] = useState<HTMLElement | null>(null);
  const settingsTitleId = useId();
  // On the Edit lesson page the builder takes the page's depth colours
  // (it is drawn outside the page's root); elsewhere it keeps the site's.
  const inLessonEditor = useInLessonEditorDepth();

  return (
    <MotionConfig reducedMotion="user">
      <Dialog.Root
        open={open}
        onOpenChange={(next) => {
          if (!next) onDone();
        }}
        disablePointerDismissal
      >
        <AnimatePresence>
          {open && shown ? (
            <Dialog.Portal keepMounted>
              <Dialog.Backdrop
                render={
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  />
                }
                className="fixed inset-0 z-[1200] bg-black/40"
              />
              <Dialog.Popup
                finalFocus={() => returnFocus() ?? true}
                render={
                  <motion.div
                    initial={
                      isPage ? { x: "100%" } : { opacity: 0, scale: 0.98 }
                    }
                    animate={isPage ? { x: 0 } : { opacity: 1, scale: 1 }}
                    exit={isPage ? { x: "100%" } : { opacity: 0, scale: 0.98 }}
                    transition={SLIDE}
                  />
                }
                className={`fixed z-[1200] flex flex-col overflow-hidden border-(--border) shadow-[0_20px_48px_rgba(0,0,0,0.35)] outline-none ${
                  inLessonEditor
                    ? "lesson-editor-depth bg-(--main-surface)"
                    : "bg-(--surface)"
                } ${
                  isPage
                    ? "inset-y-0 right-0 w-full border-l lg:w-[60vw] lg:min-w-[48rem] lg:rounded-l-[16px]"
                    : "inset-0 m-auto h-[min(90dvh,64rem)] w-[min(72rem,calc(100vw-2rem))] rounded-[16px] border"
                }`}
              >
                <div className="flex shrink-0 items-start justify-between gap-4 border-b border-(--border) px-5 py-4">
                  <div className="min-w-0">
                    <Dialog.Title className="m-0 text-[1.1rem] font-bold tracking-tight text-(--text)">
                      {shown.kind === "quiz" ? "Edit quiz" : "Edit lab"}
                    </Dialog.Title>
                    {shown.kind === "quiz" ? (
                      <Dialog.Description className="m-0 mt-1 text-sm text-(--text-secondary)">
                        {NOTE_QUIZ_RULES}
                      </Dialog.Description>
                    ) : (
                      <Dialog.Description className="m-0 mt-1 text-sm text-(--text-secondary)">
                        Learners open it from the note once you publish it.
                      </Dialog.Description>
                    )}
                  </div>
                  <Button className="shrink-0" onClick={onDone}>
                    Done
                  </Button>
                </div>
                {shown.kind === "quiz" ? (
                  // The quiz in the part look, its settings in a column on
                  // the right that is always open.
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain lg:flex-row lg:overflow-hidden">
                    <div className="min-w-0 flex-1 lg:overflow-y-auto lg:overscroll-contain">
                      <Suspense fallback={QUIZ_FALLBACK}>
                        <QuizAuthoringPanel
                          key={shown.quizId}
                          look="part"
                          initialQuizId={shown.quizId}
                          forNote
                          onQuizDeleted={onDone}
                          settingsContainer={quizSettings}
                          settingsOpen={false}
                          previewHref={null}
                        />
                      </Suspense>
                    </div>
                    <aside
                      aria-labelledby={settingsTitleId}
                      className={`shrink-0 border-t border-(--border) bg-(--canvas) lg:w-80 lg:overflow-y-auto lg:overscroll-contain lg:border-t-0 lg:border-l ${
                        inLessonEditor ? "lesson-editor-chrome" : ""
                      }`}
                    >
                      <h2
                        id={settingsTitleId}
                        className="m-0 px-4.5 pt-4 pb-3 text-sm font-bold text-(--text)"
                      >
                        Quiz settings
                      </h2>
                      <div ref={setQuizSettings} />
                    </aside>
                  </div>
                ) : (
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
                    <Suspense fallback={BODY_FALLBACK}>
                      <NoteLabEditor
                        key={shown.assignmentId}
                        courseId={courseId}
                        assignmentId={shown.assignmentId}
                        exerciseId={shown.exerciseId}
                        canManage={canManageLabs}
                        onDeleted={onDone}
                      />
                    </Suspense>
                  </div>
                )}
              </Dialog.Popup>
            </Dialog.Portal>
          ) : null}
        </AnimatePresence>
      </Dialog.Root>
    </MotionConfig>
  );
}
