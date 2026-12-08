import { Dialog } from "@base-ui/react/dialog";
import { CaretDoubleRightIcon as CaretDoubleRight } from "@phosphor-icons/react/CaretDoubleRight";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from "motion/react";
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button } from "../../components/Button";
import "../../components/lesson-editor/lesson-editor.css";
import { useInLessonEditorDepth } from "../../components/lesson-editor/LessonEditorDepthContext";
import { LESSON_EDITOR_ICON_BUTTON } from "../../components/lesson-editor/partIdentity";
import { ResizeGrip } from "../../components/lesson-editor/ResizeGrip";
import { useEdgeResize } from "../../components/lesson-editor/useEdgeResize";
import {
  LESSON_EDIT_STORAGE,
  RAIL_STATES,
  RAIL_WIDTH_PX,
  useStoredLayoutState,
} from "../../components/lesson-editor/useStoredLayoutState";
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
/** Out a little faster than in. */
const SLIDE_OUT = { type: "spring", bounce: 0, visualDuration: 0.2 } as const;

/** The drawer's narrowest, from 1024px. */
const DRAWER_MIN_PX = 768;

const BODY_FALLBACK = (
  <div
    className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
    aria-hidden="true"
  />
);

const QUIZ_FALLBACK = <div className="px-5 py-5">{BODY_FALLBACK}</div>;

/**
 * The drawer on the page: open; sliding out after "Close panel"; or tucked
 * away behind the tab on the right edge, its builder still mounted.
 */
type DrawerState = "open" | "closing" | "tucked";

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
  /**
   * False while the notes are kept mounted but hidden (the Edit lesson page
   * shows another part). On turning false the open question is saved and
   * the panel ends as Done ends it. Default true.
   */
  shown?: boolean;
}

/**
 * The quiz builder or a lab's editor over the notes, so a quiz or lab made
 * from the note is written without leaving it. It holds the same builder as
 * the Quiz and Practice parts, with their own save and publish; Done closes
 * it and the note stays where it was.
 *
 * On the page it is a drawer from the right. From 1024px a grip on its
 * left edge resizes it, from 768px up to the "Lesson parts" rail (never
 * over it); the width is remembered. "Close panel" tucks it away behind a
 * slim tab on the right edge without ending the editing: the builder stays
 * mounted (nothing typed is lost) and its scroll place is put back when
 * the tab opens it again. While tucked the dialog is closed, so the note
 * behind is usable (no focus trap, nothing inert) and Escape does nothing.
 */
export function NoteBuilderPanel({
  target,
  onDone,
  layout,
  courseId,
  canManageLabs,
  returnFocus,
  shown: notesShown = true,
}: NoteBuilderPanelProps) {
  // The last target stays drawn while the panel slides away.
  const [shown, setShown] = useState(target);
  const [drawer, setDrawer] = useState<DrawerState>("open");
  if (target && target !== shown) {
    setShown(target);
    // Another quiz or lab asked for (or the same one again): show it.
    setDrawer("open");
  }
  if (!target && drawer !== "open") setDrawer("open");
  const open = target !== null;
  const isPage = layout === "page";
  // Another part shown on the Edit lesson page: the editing ends as Done
  // ends it (the builder below has saved its open question first, its
  // effect running before this one). Tucked away, it would otherwise stay
  // mounted while the same quiz is changed in the Quiz part, and its older
  // copy would be saved over those changes when the tab opened it again.
  useEffect(() => {
    if (!notesShown && open) onDone();
  }, [notesShown, open, onDone]);
  const reduceMotion = useReducedMotion();
  // On the Edit lesson page the builder takes the page's depth colours
  // (it is drawn outside the page's root); elsewhere it keeps the site's.
  const inLessonEditor = useInLessonEditorDepth();

  // The rail the drawer may grow up to (the page's "Lesson parts").
  const [rail] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.rail,
    RAIL_STATES,
    "open",
  );
  const kind = shown?.kind === "lab" ? "Edit lab" : "Edit quiz";
  const resize = useEdgeResize({
    storageKey: "lesson-editor.edit-quiz-width",
    label: `Resize ${kind} panel`,
    min: DRAWER_MIN_PX,
    max: () => window.innerWidth - RAIL_WIDTH_PX[rail],
    defaultWidth: () => Math.round(window.innerWidth * 0.6),
  });

  const popupRef = useRef<HTMLDivElement | null>(null);
  const tabRef = useRef<HTMLButtonElement | null>(null);
  // Where the builder was scrolled when it was tucked away (hidden, a
  // scroll box forgets its place).
  const keptScroll = useRef<Array<[Element, number]>>([]);
  const closePanel = () => {
    const popup = popupRef.current;
    keptScroll.current = popup
      ? Array.from(popup.querySelectorAll("*"))
          .filter((element) => element.scrollTop > 0)
          .map((element) => [element, element.scrollTop])
      : [];
    setDrawer(reduceMotion ? "tucked" : "closing");
  };
  useEffect(() => {
    if (drawer !== "open" || keptScroll.current.length === 0) return;
    const frame = requestAnimationFrame(() => {
      for (const [element, top] of keptScroll.current) element.scrollTop = top;
      keptScroll.current = [];
    });
    return () => cancelAnimationFrame(frame);
  }, [drawer]);

  const away = isPage && drawer !== "open";
  const style = {
    "--note-builder-w": `${resize.width}px`,
  } as CSSProperties;

  return (
    <MotionConfig reducedMotion="user">
      <Dialog.Root
        open={open && drawer !== "tucked"}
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
                    animate={{ opacity: away ? 0 : 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  />
                }
                className="fixed inset-0 z-[1200] bg-black/40"
              />
              <Dialog.Popup
                ref={popupRef}
                // While tucked away, a click on the note does not close the
                // question open in it (QuizReadingSheet.tsx).
                data-quiz-tucked={away || undefined}
                // Tucked away: focus goes to the tab that brings it back.
                finalFocus={
                  drawer === "open"
                    ? () => returnFocus() ?? true
                    : () => tabRef.current ?? true
                }
                style={isPage ? style : undefined}
                render={
                  <motion.div
                    initial={
                      isPage ? { x: "100%" } : { opacity: 0, scale: 0.98 }
                    }
                    animate={
                      isPage
                        ? away
                          ? { x: "100%", transition: SLIDE_OUT }
                          : { x: 0, transition: SLIDE }
                        : { opacity: 1, scale: 1 }
                    }
                    exit={
                      isPage
                        ? { x: "100%", transition: SLIDE_OUT }
                        : { opacity: 0, scale: 0.98 }
                    }
                    transition={SLIDE}
                    onAnimationComplete={() => {
                      if (drawer === "closing") setDrawer("tucked");
                    }}
                  />
                }
                className={`fixed z-[1200] flex flex-col overflow-hidden border-(--border) shadow-[0_20px_48px_rgba(0,0,0,0.35)] outline-none ${
                  inLessonEditor
                    ? "lesson-editor-depth bg-(--main-surface)"
                    : "bg-(--surface)"
                } ${
                  isPage
                    ? "inset-y-0 right-0 w-full border-l lg:w-(--note-builder-w) lg:rounded-l-[16px]"
                    : "inset-0 m-auto h-[min(90dvh,64rem)] w-[min(72rem,calc(100vw-2rem))] rounded-[16px] border"
                }`}
              >
                {isPage ? (
                  <div className="hidden lg:contents">
                    <ResizeGrip
                      {...resize.gripProps}
                      resizing={resize.resizing}
                    />
                  </div>
                ) : null}
                <div className="flex shrink-0 items-start justify-between gap-4 border-b border-(--border) px-5 py-4">
                  <div className="min-w-0">
                    <Dialog.Title className="m-0 text-[1.1rem] font-bold tracking-tight text-(--text)">
                      {kind}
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
                  <div className="flex shrink-0 items-center gap-2">
                    {isPage ? (
                      <button
                        type="button"
                        aria-label="Close panel"
                        data-keeps-question-open=""
                        title="Close panel (your place is kept)"
                        onClick={closePanel}
                        className={LESSON_EDITOR_ICON_BUTTON}
                      >
                        <CaretDoubleRight
                          size={16}
                          weight="bold"
                          aria-hidden="true"
                        />
                      </button>
                    ) : null}
                    <Button className="shrink-0" onClick={onDone}>
                      Done
                    </Button>
                  </div>
                </div>
                <NoteBuilderBody
                  target={shown}
                  onDone={onDone}
                  courseId={courseId}
                  canManageLabs={canManageLabs}
                  inLessonEditor={inLessonEditor}
                  active={notesShown}
                />
              </Dialog.Popup>
            </Dialog.Portal>
          ) : null}
        </AnimatePresence>
      </Dialog.Root>
      {/* Only while the notes are on screen: unmounted at once (no fade)
          when another part is shown. */}
      {notesShown ? (
        <AnimatePresence>
          {open && away ? (
            <motion.button
              ref={tabRef}
              type="button"
              aria-label={`Open ${kind}`}
              data-keeps-question-open=""
              onClick={() => setDrawer("open")}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0, transition: SLIDE }}
              exit={{ opacity: 0, x: 12, transition: SLIDE_OUT }}
              className="fixed top-[calc(50%-3.75rem)] right-0 z-[1100] flex h-30 w-10 cursor-pointer items-center justify-center gap-2 rounded-l-[10px] border border-r-0 border-(--le-field-line-hover) bg-(--le-card) text-xs font-bold text-(--text) shadow-[-8px_0_24px_rgba(0,0,0,0.25)] [writing-mode:vertical-rl] hover:bg-(--le-strip) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            >
              <CaretLeft size={14} weight="bold" aria-hidden="true" />
              {kind}
            </motion.button>
          ) : null}
        </AnimatePresence>
      ) : null}
    </MotionConfig>
  );
}

/**
 * What the panel holds: the quiz builder (its settings in a column on the
 * right that is always open) or the lab's editor. Its own memoised piece,
 * so a drag of the drawer's grip draws only the drawer again.
 */
const NoteBuilderBody = memo(function NoteBuilderBody({
  target,
  onDone,
  courseId,
  canManageLabs,
  inLessonEditor,
  active,
}: {
  target: NoteBuilderTarget;
  onDone: () => void;
  courseId: string;
  canManageLabs: boolean;
  inLessonEditor: boolean;
  /** False once the notes are hidden: the open question is saved. */
  active: boolean;
}) {
  // Where the quiz draws its settings (the column on the right).
  const [quizSettings, setQuizSettings] = useState<HTMLElement | null>(null);
  const settingsTitleId = useId();
  if (target.kind === "quiz") {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain lg:flex-row lg:overflow-hidden">
        <div className="min-w-0 flex-1 lg:overflow-y-auto lg:overscroll-contain">
          <Suspense fallback={QUIZ_FALLBACK}>
            <QuizAuthoringPanel
              key={target.quizId}
              look="part"
              initialQuizId={target.quizId}
              forNote
              active={active}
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
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
      <Suspense fallback={BODY_FALLBACK}>
        <NoteLabEditor
          key={target.assignmentId}
          courseId={courseId}
          assignmentId={target.assignmentId}
          exerciseId={target.exerciseId}
          canManage={canManageLabs}
          onDeleted={onDone}
        />
      </Suspense>
    </div>
  );
});
