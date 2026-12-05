import { lazy, Suspense, useId, useRef, useState } from "react";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { SlidersIcon as Sliders } from "@phosphor-icons/react/Sliders";
import { StatusWord } from "../../../components/lesson-editor/chips";
import { InnerList } from "../../../components/lesson-editor/InnerList";
import {
  InnerListItem,
  InnerListReopenButton,
  STRIP_HIDDEN,
} from "../../../components/lesson-editor/InnerListItem";
import { PartFrame } from "../../../components/lesson-editor/PartFrame";
import { PartHeader } from "../../../components/lesson-editor/PartHeader";
import { PART_PURPOSES } from "../../../components/lesson-editor/partIdentity";
import { SidePanel } from "../../../components/lesson-editor/SidePanel";
import {
  LESSON_EDIT_STORAGE,
  useStoredLayoutState,
  type ListState,
  type PanelState,
} from "../../../components/lesson-editor/useStoredLayoutState";
import { getCoursePlayerPath } from "../../../learning/coursePlayerNavigation";
import { useRefreshNoteLinks } from "../../../services/lesson-notes";
import { useLessonQuizzes, type LessonQuizItem } from "../useLessonQuizzes";

// The quiz builder is large: fetched when the Quiz part first opens.
const QuizAuthoringPanel = lazy(() =>
  import("../../../quizzes/QuizAuthoringPanel").then((module) => ({
    default: module.QuizAuthoringPanel,
  })),
);

const LIST_STATES: readonly ListState[] = ["open", "strip", "closed"];
const PANEL_STATES: readonly PanelState[] = ["open", "closed"];

/** Narrower window than this, "Quiz settings" starts closed. */
const SETTINGS_ROOM_PX = 1200;

/** The lesson's own quiz, also while it is being made (it has no id yet). */
const LESSON_QUIZ = "lesson";

const NO_NEW_QUIZ =
  "This lesson has its quiz. Make more quizzes from a note's Check yourself.";

const FALLBACK = (
  <div className="px-5 py-6 xl:px-7">
    <div
      className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
      aria-hidden="true"
    />
  </div>
);

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const keyOf = (item: LessonQuizItem) =>
  item.usedIn === "lesson" ? LESSON_QUIZ : item.quizId;

/**
 * The Edit lesson page's Quiz part: the lesson's quizzes in a list (its own
 * quiz, then the quizzes its notes use), the chosen one in the part look,
 * and its "Quiz settings" panel. A quiz opened once stays mounted (hidden),
 * so switching quizzes never drops an edit.
 */
export function LessonQuizPart({
  courseId,
  courseSlug,
  lessonId,
  lessonNumber,
  lessonTitle,
  onOpenNotes,
  shown,
}: {
  courseId: string;
  courseSlug: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  onOpenNotes: () => void;
  /** The Quiz part is the one on screen. */
  shown: boolean;
}) {
  const { items, hasLessonQuiz, isLoading } = useLessonQuizzes(
    courseId,
    lessonId,
    true,
  );
  const refreshNoteLinks = useRefreshNoteLinks(courseId, lessonId);

  const [list, setList] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.list("quiz"),
    LIST_STATES,
    "open",
  );
  // "Quiz settings": remembered, but closed when the page opens narrow
  // (until it is toggled). One instance: the first-load rule is its own.
  const [narrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < SETTINGS_ROOM_PX,
  );
  const [panel, setPanel] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.panel("quiz"),
    PANEL_STATES,
    "open",
    narrow ? { forceOnLoad: "closed" } : undefined,
  );
  const panelId = useId();
  const panelOpen = panel === "open";

  // The inner list's id, for the "Quiz list" button that opens it again.
  const listId = useId();

  const keys = items.map(keyOf);
  const [chosen, setChosen] = useState<string | null>(null);
  const active =
    chosen === LESSON_QUIZ || (chosen !== null && keys.includes(chosen))
      ? chosen
      : (keys[0] ?? null);
  const [opened, setOpened] = useState<readonly string[]>([]);
  if (active && !opened.includes(active)) setOpened([...opened, active]);
  const select = (key: string) => {
    setChosen(key);
    // The list's note quizzes show what was published since.
    refreshNoteLinks();
  };

  // Where each opened quiz draws its settings: one host per quiz in the
  // panel, each with a ref callback made once.
  const [hosts, setHosts] = useState<Record<string, HTMLElement | null>>({});
  const hostRefs = useRef(
    new Map<string, (element: HTMLElement | null) => void>(),
  );
  const hostRef = (key: string) => {
    let ref = hostRefs.current.get(key);
    if (!ref) {
      ref = (element) =>
        setHosts((current) =>
          current[key] === element ? current : { ...current, [key]: element },
        );
      hostRefs.current.set(key, ref);
    }
    return ref;
  };

  // Closing the panel first lets a focused field apply what was typed (it
  // does so as it loses focus), before the panel goes inert.
  const setPanelOpen = (open: boolean) => {
    const focused = document.activeElement;
    if (
      !open &&
      focused instanceof HTMLElement &&
      document.getElementById(panelId)?.contains(focused)
    )
      focused.blur();
    setPanel(open ? "open" : "closed");
  };
  const headerRef = useRef<HTMLDivElement | null>(null);
  const focusPanelToggle = () =>
    headerRef.current
      ?.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(panelId)}"]`)
      ?.focus();

  const lessonItem = items.find((item) => item.usedIn === "lesson");
  const published = items.filter((item) => item.status === "published").length;
  // The lesson's quiz being made: a row of its own until it is attached,
  // also while another quiz is chosen.
  const making = opened.includes(LESSON_QUIZ) && !hasLessonQuiz;

  const header = (
    <div ref={headerRef} className="contents">
      <PartHeader
        part="quiz"
        title="Quiz"
        purpose={PART_PURPOSES.quiz}
        facts={
          items.length ? (
            <>
              <span>{count(items.length, "quiz", "quizzes")}</span>
              <span>{count(published, "published", "published")}</span>
            </>
          ) : null
        }
        actions={
          list === "closed" ? (
            <InnerListReopenButton
              listId={listId}
              onOpen={() => setList("open")}
            >
              Quiz list
            </InnerListReopenButton>
          ) : null
        }
        panelToggle={{
          panelId,
          open: panelOpen,
          onToggle: () => setPanelOpen(!panelOpen),
          label: "Quiz settings",
          icon: Sliders,
        }}
      />
    </div>
  );

  const newQuizLineId = useId();
  const newQuiz = (
    <div className="grid gap-1.5">
      <button
        type="button"
        aria-label="New quiz"
        aria-describedby={hasLessonQuiz ? newQuizLineId : undefined}
        title={hasLessonQuiz ? NO_NEW_QUIZ : "New quiz"}
        disabled={hasLessonQuiz}
        onClick={() => select(LESSON_QUIZ)}
        className="inline-flex h-9 w-full shrink-0 cursor-pointer items-center gap-2.25 overflow-hidden rounded-lg bg-(--surface-strong) pl-2.25 text-sm font-semibold whitespace-nowrap text-(--text) transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-55 [:where([data-list-state=strip])_&]:w-9"
      >
        <Plus size={18} weight="bold" aria-hidden="true" className="shrink-0" />
        <span className={STRIP_HIDDEN}>New quiz</span>
      </button>
      {hasLessonQuiz ? (
        <p
          id={newQuizLineId}
          className={`m-0 text-xs leading-snug text-(--muted) ${STRIP_HIDDEN}`}
        >
          {NO_NEW_QUIZ}
        </p>
      ) : null}
    </div>
  );

  const listNode = (
    <InnerList
      id={listId}
      title="Quizzes in this lesson"
      state={list}
      onStateChange={setList}
      newAction={newQuiz}
    >
      <div className="grid gap-1">
        {making ? (
          <InnerListItem
            number={1}
            title="New quiz"
            facts={<StatusWord tone="draft">Draft</StatusWord>}
            selected={active === LESSON_QUIZ}
            onSelect={() => select(LESSON_QUIZ)}
          />
        ) : null}
        {items.map((item, index) => (
          <InnerListItem
            key={keyOf(item)}
            number={index + (making ? 2 : 1)}
            title={item.title}
            facts={
              <>
                <span>
                  {item.questionCount === null
                    ? item.usedIn === "note"
                      ? "In a note"
                      : "In this lesson"
                    : item.questionCount === 0
                      ? "No questions"
                      : count(item.questionCount, "question", "questions")}
                </span>
                {item.status === "published" ? (
                  <StatusWord tone="live">Published</StatusWord>
                ) : (
                  <StatusWord tone="draft">Draft</StatusWord>
                )}
              </>
            }
            selected={keyOf(item) === active}
            onSelect={() => select(keyOf(item))}
          />
        ))}
      </div>
    </InnerList>
  );

  const lessonPreview = getCoursePlayerPath(courseSlug, lessonNumber, {
    view: "quiz",
  });
  const notePreview = getCoursePlayerPath(courseSlug, lessonNumber, {
    view: "notes",
  });

  return (
    <PartFrame
      header={header}
      list={{ state: list, node: listNode }}
      panel={{
        open: panelOpen,
        width: 320,
        node: (
          <SidePanel
            id={panelId}
            title="Quiz settings"
            closeLabel="Close settings"
            onClose={() => {
              setPanelOpen(false);
              focusPanelToggle();
            }}
            open={panelOpen}
          >
            {active ? null : (
              <p className="m-0 px-4.5 text-[0.8125rem] text-(--muted)">
                The chosen quiz&apos;s settings show here.
              </p>
            )}
            {opened.map((key) => (
              <div key={key} ref={hostRef(key)} hidden={key !== active} />
            ))}
          </SidePanel>
        ),
      }}
    >
      {isLoading && !active ? FALLBACK : null}
      {!isLoading && !active ? (
        <div className="px-5 py-6 xl:px-7">
          <div className="grid max-w-230 gap-1 rounded-xl bg-(--track) p-7">
            <strong className="text-[0.94rem] text-(--text)">
              No quizzes yet
            </strong>
            <span className="text-[0.84rem] text-(--muted)">
              Make one with New quiz, or from a note&apos;s Check yourself.
            </span>
          </div>
        </div>
      ) : null}
      {opened.map((key) => (
        <div key={key} hidden={key !== active}>
          <Suspense fallback={FALLBACK}>
            {key === LESSON_QUIZ ? (
              <QuizAuthoringPanel
                look="part"
                active={shown && key === active}
                courseId={courseId}
                lessonId={lessonId}
                lessonTitle={lessonTitle}
                lessonPreviewElsewhere="Free preview is set in the Content part, and saved with Save lesson."
                settingsContainer={hosts[key] ?? null}
                usedIn={{ kind: "lesson" }}
                previewHref={lessonItem ? lessonPreview : null}
              />
            ) : (
              <QuizAuthoringPanel
                look="part"
                active={shown && key === active}
                initialQuizId={key}
                forNote
                settingsContainer={hosts[key] ?? null}
                usedIn={{ kind: "note", onOpenNote: onOpenNotes }}
                onPublished={refreshNoteLinks}
                previewHref={notePreview}
              />
            )}
          </Suspense>
        </div>
      ))}
    </PartFrame>
  );
}
