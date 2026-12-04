import {
  lazy,
  Suspense,
  useCallback,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ListDashesIcon as ListDashes } from "@phosphor-icons/react/ListDashes";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { SlidersIcon as Sliders } from "@phosphor-icons/react/Sliders";
import { StatusWord } from "../../../components/lesson-editor/chips";
import { InnerList } from "../../../components/lesson-editor/InnerList";
import { PartFrame } from "../../../components/lesson-editor/PartFrame";
import { PartHeader } from "../../../components/lesson-editor/PartHeader";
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

/** Hidden while the list is a strip (only the numbers show). */
const STRIP_HIDDEN =
  "transition-opacity duration-160 motion-reduce:transition-none [:where([data-list-state=strip])_&]:pointer-events-none [:where([data-list-state=strip])_&]:opacity-0";

const keyOf = (item: LessonQuizItem) =>
  item.usedIn === "lesson" ? LESSON_QUIZ : item.quizId;

function QuizListItem({
  number,
  title,
  facts,
  selected,
  onSelect,
}: {
  number: number;
  title: string;
  facts: ReactNode;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      title={title}
      onClick={onSelect}
      className={`flex w-full cursor-pointer items-start gap-3 rounded-xl py-2.5 pr-2.5 pl-0.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) [:where([data-list-state=strip])_&]:bg-transparent ${
        selected
          ? "bg-(--selected) text-(--text)"
          : "text-(--text-secondary) hover:bg-(--track)"
      }`}
    >
      <span
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-[0.8125rem] font-bold ${
          selected
            ? "bg-(--accent) text-(--on-accent)"
            : "bg-(--surface-strong) text-(--text-secondary)"
        }`}
      >
        {number}
      </span>
      <span className={`grid min-w-0 flex-1 gap-1 ${STRIP_HIDDEN}`}>
        <strong className="truncate text-sm font-semibold text-(--text)">
          {title}
        </strong>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--muted)">
          {facts}
        </span>
      </span>
    </button>
  );
}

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
}: {
  courseId: string;
  courseSlug: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  onOpenNotes: () => void;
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
  const [listId, setListId] = useState<string | undefined>();
  const listHostRef = useCallback((element: HTMLDivElement | null) => {
    setListId(element?.querySelector("section")?.id || undefined);
  }, []);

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
  // The lesson's quiz being made: a row of its own until it is attached.
  const making = active === LESSON_QUIZ && !hasLessonQuiz;

  const header = (
    <div ref={headerRef} className="contents">
      <PartHeader
        part="quiz"
        title="Quiz"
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
            <button
              type="button"
              aria-expanded={false}
              aria-controls={listId}
              onClick={() => setList("open")}
              className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.75 rounded-lg px-3 text-[0.84rem] font-semibold whitespace-nowrap text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            >
              <ListDashes size={16} weight="bold" aria-hidden="true" />
              Quiz list
            </button>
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
    <div ref={listHostRef} className="contents">
      <InnerList
        title="Quizzes in this lesson"
        state={list}
        onStateChange={setList}
        newAction={newQuiz}
      >
        <div className="grid gap-1">
          {making ? (
            <QuizListItem
              number={1}
              title="New quiz"
              facts={<StatusWord tone="draft">Draft</StatusWord>}
              selected
              onSelect={() => select(LESSON_QUIZ)}
            />
          ) : null}
          {items.map((item, index) => (
            <QuizListItem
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
    </div>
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
                initialQuizId={key}
                forNote
                settingsContainer={hosts[key] ?? null}
                usedIn={{ kind: "note", onOpenNote: onOpenNotes }}
                previewHref={notePreview}
              />
            )}
          </Suspense>
        </div>
      ))}
    </PartFrame>
  );
}
