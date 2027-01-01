import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router";
import { useEditorDrafts, useKeptRecords } from "../../../editing/drafts";
import { SlidersIcon as Sliders } from "@phosphor-icons/react/Sliders";
import { Button } from "../../../components/Button";
import { PartFrame } from "../../../components/lesson-editor/PartFrame";
import { PartHeader } from "../../../components/lesson-editor/PartHeader";
import { ResizeGrip } from "../../../components/lesson-editor/ResizeGrip";
import {
  PART_PURPOSES,
  partTile,
} from "../../../components/lesson-editor/partIdentity";
import { SidePanel } from "../../../components/lesson-editor/SidePanel";
import { useEditorPhone } from "../../../components/lesson-editor/useEditorPhone";
import {
  LESSON_EDIT_STORAGE,
  useStoredLayoutState,
  type PanelState,
} from "../../../components/lesson-editor/useStoredLayoutState";
import { useEdgeResize } from "../../../components/lesson-editor/useEdgeResize";
import { getCoursePlayerPath } from "../../../learning/coursePlayerNavigation";
import { getApiError, isFinalRefusal } from "../../../lib/api-error";
import { quizzesStartedFor } from "../../../quizzes/quizBuilderDraft";
import { QuizSwitcher } from "../../../quizzes/part/QuizSwitcher";
import { useRefreshNoteLinks } from "../../../services/lesson-notes";
import { useQuiz } from "../../../services/quizzes";
import { useLessonQuizzes, type LessonQuizItem } from "../useLessonQuizzes";

// The quiz builder is large: fetched when the Quiz part first opens.
const QuizAuthoringPanel = lazy(() =>
  import("../../../quizzes/QuizAuthoringPanel").then((module) => ({
    default: module.QuizAuthoringPanel,
  })),
);

const PANEL_STATES: readonly PanelState[] = ["open", "closed"];

/** Narrower window than this, "Quiz settings" starts closed. */
const SETTINGS_ROOM_PX = 1200;

/** The lesson's own quiz, also while it is being made (it has no id yet). */
const LESSON_QUIZ = "lesson";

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

const SETTINGS_MIN_PX = 320;
const SETTINGS_MAX_PX = 560;

/**
 * The part's frame with "Quiz settings" resizable from a grip on its left
 * edge (320 to 560px). Its own component, so that a drag draws only the
 * frame again: the header, the panel and the quizzes come in already made.
 */
function QuizPartFrame({
  header,
  panelOpen,
  panel,
  children,
}: {
  header: ReactNode;
  panelOpen: boolean;
  panel: ReactNode;
  children: ReactNode;
}) {
  const { width, resizing, gripProps } = useEdgeResize({
    storageKey: "lesson-editor.quiz-settings-width",
    label: "Resize Quiz settings",
    min: SETTINGS_MIN_PX,
    max: () => SETTINGS_MAX_PX,
    defaultWidth: () => SETTINGS_MIN_PX,
  });
  return (
    <PartFrame
      header={header}
      panel={{
        open: panelOpen,
        width,
        node: panel,
        grip: <ResizeGrip {...gripProps} resizing={resizing} />,
        resizing,
      }}
    >
      {children}
    </PartFrame>
  );
}

/**
 * The Edit lesson page's Quiz part: a switcher above the reading sheet
 * (the lesson's quiz first, then the quizzes its notes use), the chosen
 * one in the part look, and its "Quiz settings" panel. A quiz opened once
 * stays mounted (hidden), so switching quizzes never drops an edit.
 */
export function LessonQuizPart({
  courseId,
  courseSlug,
  lessonId,
  lessonNumber,
  lessonTitle,
  shown,
  phoneSheet,
}: {
  courseId: string;
  courseSlug: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  /** The Quiz part is the one on screen. */
  shown: boolean;
  /**
   * On a phone "Quiz settings" is a sheet from the bottom, opened from the
   * button beside the parts menu (the page holds whether it is open).
   */
  phoneSheet?: { open: boolean; onOpenChange: (open: boolean) => void };
}) {
  // "Create quiz" on the Quizzes page brings the title typed there. It is in
  // the history entry, so a reload keeps it.
  const askedTitle = (useLocation().state as { quizTitle?: string } | null)
    ?.quizTitle;
  const { items, hasLessonQuiz, isLoading, isError, refetch } =
    useLessonQuizzes(courseId, lessonId, true);
  const refreshNoteLinks = useRefreshNoteLinks(courseId, lessonId);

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
  const phone = useEditorPhone();
  const sheet = phone ? phoneSheet : undefined;
  const closeSheet = phoneSheet?.onOpenChange;
  // Back on a laptop width, a sheet left open must not pop up on the next phone width.
  useEffect(() => {
    if (!phone) closeSheet?.(false);
  }, [phone, closeSheet]);
  const panelOpen = sheet ? sheet.open : panel === "open";

  // A quiz opened for the lesson that the lesson turns out not to have (see
  // below): it keeps a row and an editor of its own.
  const [spare, setSpare] = useState<string | null>(null);
  const spareId = items.some((item) => item.quizId === spare) ? null : spare;
  const keys = [...items.map(keyOf), ...(spareId ? [spareId] : [])];
  const [chosen, setChosen] = useState<string | null>(null);
  // A quiz with work kept from before opens first, so it is put back.
  const keptQuizRecords = useKeptRecords("quiz:");
  const keptQuizIds = keptQuizRecords.map(
    (record) => record.path.slice("quiz:".length).split(".")[0],
  );
  // The lesson's quiz is attached only on Save as draft or Publish. Left
  // before that, saved or not, it is opened again: one with work kept first.
  // Decided once, when the server has answered: undefined until then.
  const drafts = useEditorDrafts();
  const [started, setStarted] = useState<string | null>();
  const [notStarted, setNotStarted] = useState<readonly string[]>([]);
  const notThis = (id: string) => setNotStarted((ids) => [...ids, id]);
  const candidate =
    started !== undefined || isLoading || isError || (drafts && !drafts.ready)
      ? undefined
      : (!hasLessonQuiz &&
          drafts &&
          quizzesStartedFor(drafts.userId, lessonId)
            .filter(
              (id) =>
                !notStarted.includes(id) &&
                !items.some((item) => item.quizId === id),
            )
            .sort(
              (a, b) =>
                Number(keptQuizIds.includes(b)) -
                Number(keptQuizIds.includes(a)),
            )[0]) ||
        null;
  const startedQuiz = useQuiz(candidate);
  // A lesson with no quiz shows a blank one; the quiz is only made on the
  // server once the person touches it. A delete starts that over.
  const [touched, setTouched] = useState(false);
  if (candidate === null) setStarted(null);
  else if (candidate && startedQuiz.data) {
    // Only a published quiz can be on a lesson, so a published one may have
    // been taken off on purpose: it does not come back by itself.
    if (startedQuiz.data.versions.some((version) => version.publishedAt))
      notThis(candidate);
    else {
      setStarted(candidate);
      // Back with work kept from before: it counts as written in.
      if (keptQuizIds.includes(candidate)) setTouched(true);
    }
  } else if (
    candidate &&
    startedQuiz.error &&
    isFinalRefusal(getApiError(startedQuiz.error).status)
  )
    notThis(candidate);
  const startedFailed = Boolean(candidate && startedQuiz.isError);
  const deciding = !hasLessonQuiz && started === undefined;
  // Kept work of a quiz no longer on the lesson: the "was deleted" line.
  const setAside = drafts?.setAside;
  useEffect(() => {
    if (isLoading || isError || started === undefined || !setAside) return;
    const known = new Set(items.map((item) => item.quizId));
    if (started) known.add(started);
    if (spare) known.add(spare);
    setAside(
      keptQuizRecords.filter(
        (record) =>
          !known.has(record.path.slice("quiz:".length).split(".")[0]!),
      ),
    );
  }, [isError, isLoading, items, keptQuizRecords, setAside, spare, started]);
  const keptItem = items.find((item) => keptQuizIds.includes(item.quizId));
  const keptQuiz = started
    ? LESSON_QUIZ
    : keptItem
      ? keyOf(keptItem)
      : undefined;
  // Chosen for good: the record leaves the list once it is put back.
  if (chosen === null && keptQuiz) setChosen(keptQuiz);
  const active =
    chosen === LESSON_QUIZ || (chosen !== null && keys.includes(chosen))
      ? chosen
      : (keys[0] ?? (isLoading || isError || deciding ? null : LESSON_QUIZ));
  const [opened, setOpened] = useState<readonly string[]>([]);
  const [blankRound, setBlankRound] = useState(0);
  // The refresh can bring the lesson's quiz after an earlier one was opened
  // or made here. The lesson's row and editor then show the lesson's; the
  // earlier one keeps a row of its own, so what was typed in it stays.
  const lessonItem = items.find((item) => item.usedIn === "lesson");
  if (lessonItem && started && started !== lessonItem.quizId) {
    setSpare(started);
    setStarted(null);
    setTouched(false);
    setBlankRound((round) => round + 1);
    setOpened((current) =>
      current.includes(started) ? current : [...current, started],
    );
    // Someone writing in it stays with it.
    if (touched)
      setChosen((current) =>
        current === null || current === LESSON_QUIZ ? started : current,
      );
  } else if (active && !opened.includes(active)) {
    setOpened([...opened, active]);
  }
  const spareQuiz = useQuiz(spareId);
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
    if (sheet) sheet.onOpenChange(open);
    else setPanel(open ? "open" : "closed");
  };
  const headerRef = useRef<HTMLDivElement | null>(null);
  const focusPanelToggle = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        `[aria-controls="${CSS.escape(panelId)}"]`,
      ),
    )
      .find((el) => el.getClientRects().length > 0)
      ?.focus();

  const published = items.filter((item) => item.status === "published").length;
  // The lesson's own quiz, until it has one: a row to write it in, beside
  // the quizzes its notes use.
  const lessonRow = !isLoading && !isError && !hasLessonQuiz && !deciding;

  const switcherItems = [
    ...(lessonRow
      ? [
          {
            id: LESSON_QUIZ,
            title: "This lesson's quiz",
            status: { tone: "draft" as const, label: "Draft" },
            line: "Not attached yet",
          },
        ]
      : []),
    ...items.map((item) => ({
      id: keyOf(item),
      title: item.title,
      status:
        item.status === "published"
          ? { tone: "live" as const, label: "Published" }
          : { tone: "draft" as const, label: "Draft" },
      line:
        item.questionCount === null
          ? item.usedIn === "note"
            ? "In a note"
            : "In this lesson"
          : (item.questionCount === 0
              ? "No questions"
              : count(item.questionCount, "question", "questions")) +
            (item.hasUnpublishedChanges ? " · unpublished changes" : ""),
    })),
    ...(spareId
      ? [
          {
            id: spareId,
            title: spareQuiz.data?.title ?? "Quiz",
            status: { tone: "draft" as const, label: "Draft" },
            line: "Not attached yet",
          },
        ]
      : []),
  ];

  const header = (
    // Hidden on a phone: the parts menu row names the part and holds its
    // settings button.
    <div ref={headerRef} className="contents max-sm:hidden">
      <PartHeader
        tile={partTile("quiz")}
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

  const lessonPreview = getCoursePlayerPath(courseSlug, lessonNumber, {
    view: "quiz",
  });
  const notePreview = getCoursePlayerPath(courseSlug, lessonNumber, {
    view: "notes",
  });

  return (
    <QuizPartFrame
      header={header}
      panelOpen={panelOpen && !phone}
      panel={
        <SidePanel
          id={panelId}
          title="Quiz settings"
          closeLabel="Close settings"
          onClose={() => {
            setPanelOpen(false);
            focusPanelToggle();
          }}
          open={panelOpen}
          sheetOnPhone
          tile={{ colour: "yellow", icon: Sliders }}
        >
          {active ? null : (
            <p className="m-0 px-4.5 text-[calc(0.8125rem*var(--le-scale,1))] text-(--muted)">
              The chosen quiz&apos;s settings show here.
            </p>
          )}
          {opened.map((key) => (
            <div key={key} ref={hostRef(key)} hidden={key !== active} />
          ))}
        </SidePanel>
      }
    >
      {switcherItems.length > 1 ? (
        <div className="max-w-230 px-5 pt-4.5 xl:px-7">
          <QuizSwitcher
            quizzes={switcherItems}
            currentId={active}
            onSelect={select}
          />
        </div>
      ) : null}
      {(isLoading || (deciding && !isError && !startedFailed)) && !active
        ? FALLBACK
        : null}
      {isError || startedFailed ? (
        <div className="px-5 py-6 xl:px-7">
          <div
            role="alert"
            className="grid max-w-230 justify-items-start gap-3 rounded-xl bg-(--track) p-7"
          >
            <strong className="text-[calc(0.94rem*var(--le-scale,1))] text-(--text)">
              The quizzes could not be loaded
            </strong>
            <Button
              variant="helper"
              elevation="flat"
              onClick={
                startedFailed ? () => void startedQuiz.refetch() : refetch
              }
            >
              Try again
            </Button>
          </div>
        </div>
      ) : null}
      {opened.map((key) => (
        // On a phone the quiz fills the work area, so its bar of actions
        // can sit at the bottom of it.
        <div
          key={key}
          hidden={key !== active}
          className="max-sm:flex max-sm:min-h-full max-sm:flex-col"
          // Only the lesson's own quiz counts: using a note's quiz must not
          // make an empty quiz for the lesson when it is switched to.
          onPointerDownCapture={
            key === LESSON_QUIZ ? () => setTouched(true) : undefined
          }
          onKeyDownCapture={
            key === LESSON_QUIZ ? () => setTouched(true) : undefined
          }
        >
          <Suspense fallback={FALLBACK}>
            {key === LESSON_QUIZ ? (
              <QuizAuthoringPanel
                key={blankRound}
                look="part"
                phoneLayout
                saveMode="page"
                deferNewQuiz={!touched}
                initialQuizId={started}
                onQuizStarted={setStarted}
                active={shown && key === active}
                courseId={courseId}
                lessonId={lessonId}
                lessonTitle={askedTitle ?? lessonTitle}
                onQuizDeleted={() => {
                  setStarted(null);
                  setTouched(false);
                  setBlankRound((round) => round + 1);
                  setOpened((current) =>
                    current.filter((item) => item !== LESSON_QUIZ),
                  );
                  setChosen((current) =>
                    current === LESSON_QUIZ ? null : current,
                  );
                }}
                lessonPreviewElsewhere="Free preview is set in the Content part, and saved with Save."
                settingsContainer={hosts[key] ?? null}
                settingsOpen={panelOpen}
                previewHref={lessonItem ? lessonPreview : null}
              />
            ) : (
              <QuizAuthoringPanel
                look="part"
                phoneLayout
                saveMode="page"
                active={shown && key === active}
                initialQuizId={key}
                forNote
                settingsContainer={hosts[key] ?? null}
                settingsOpen={panelOpen}
                onPublished={refreshNoteLinks}
                previewHref={key === spare ? null : notePreview}
              />
            )}
          </Suspense>
        </div>
      ))}
    </QuizPartFrame>
  );
}
