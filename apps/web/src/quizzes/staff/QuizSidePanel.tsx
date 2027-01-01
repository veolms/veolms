import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import type { StaffQuizList } from "@veolms/contracts";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { handleRovingTabKeyDown } from "../../accessibility/rovingTabFocus";
import { Button } from "../../components/Button";
import {
  SidePanel,
  SidePanelHeader,
  sidePanelIconButtonClasses,
  useSidePanel,
  type SidePanelStep,
} from "../../components/SidePanel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import {
  readSelection,
  useSearchBox,
  writeSelection,
} from "../../components/useAddressFilters";
import {
  scheduleActiveLayerRestoration,
  useBackDismiss,
} from "../../navigation/useBackDismiss";
import { useQuizAnalytics } from "../../services/quizzes";
import { SmallWindow } from "../../tasks/SmallWindow";
import { taskQuietClasses, taskSendClasses } from "../../tasks/taskStyles";
import { QuizPanel } from "../QuizPanel";
import { LessonPicker } from "./LessonPicker";
import { Failed, Loading, Nothing } from "./PanelParts";
import { QuizAnalytics } from "./QuizAnalytics";
import { QuizDetails } from "./QuizDetails";
import { CourseCover, plural, QUIZ_RESULT, type QuizCourse } from "./quizLook";
import {
  QuizStudents,
  shownStudents,
  type StudentFilter,
} from "./QuizStudents";
import { courseLine } from "./StaffQuizRow";
import { StudentView } from "./StudentView";

const SECTIONS = [
  ["details", "Details", Info, "text-blue-400"],
  ["analytics", "Analytics", ChartBar, "text-orange-400"],
  ["students", "Students", Users, "text-teal-400"],
] as const;
export type QuizSection = (typeof SECTIONS)[number][0] | "edit";

/** What the address keeps of the open quiz. */
export interface QuizPanelPlace {
  tab: string;
  lesson: string | undefined;
  student: string | undefined;
  /** Of its students: the search and the picked results. */
  find: string;
  result: string;
  exceptResult: string;
}

/** Students shown before "Show more". */
const FIRST_STUDENTS = 8;

export interface QuizSidePanelProps {
  quizId: string | null;
  /** The open quiz with its course; none while it loads. */
  data: StaffQuizList | undefined;
  error: boolean;
  /** The address names no quiz there could be. */
  missing?: boolean;
  onRetry: () => void;
  place: QuizPanelPlace;
  onPlace: (changes: Partial<QuizPanelPlace>) => void;
  onClose: () => void;
  onReopen: (quizId: string) => void;
  /** Another quiz, on one student of it. */
  onOpenStudent: (quizId: string, assignmentId: string) => void;
  /** Where the quiz stands in the list, to step through it. */
  step: SidePanelStep;
  position: { index: number; total: number };
  can: { update: boolean; publish: boolean; delete: boolean };
  onStatus: (status: "draft" | "published") => void;
  onDelete: () => void;
  onLearnerView: (courseId: string, lessonId: string) => void;
  /** The message of a change, shown in the panel when it covers the page. */
  notice: ReactNode;
}

export function QuizSidePanel(props: QuizSidePanelProps) {
  const { quizId, data, place, onPlace } = props;
  const quiz = data?.quizzes.find((item) => item.id === quizId);
  const courses = new Map<string, QuizCourse>(
    data?.courses.map((course) => [course.id, course]),
  );
  // Null: not the caller's to see. Then there is no section about results.
  const seesResults = Boolean(data?.canSeeResults && quiz?.results);
  const section: QuizSection =
    place.tab === "edit" && props.can.update
      ? "edit"
      : seesResults && (place.tab === "analytics" || place.tab === "students")
        ? place.tab
        : "details";
  // Analytics and Students take a lesson whose results the caller may read,
  // also when Details has another one chosen. Details keeps them all.
  const results = section === "analytics" || section === "students";
  const chosen = quiz?.lessons.find(
    (item) => item.assignmentId === place.lesson,
  );
  const lesson =
    (results && !chosen?.resultsVisible
      ? quiz?.lessons.find((item) => item.resultsVisible)
      : chosen) ??
    chosen ??
    quiz?.lessons[0];
  const readable = quiz?.lessons.filter((item) => item.resultsVisible) ?? [];

  const analytics = useQuizAnalytics(
    seesResults ? (lesson?.assignmentId ?? null) : null,
  );
  const studentSearch = useSearchBox(place.find, (find) => onPlace({ find }));
  const filter: StudentFilter = {
    search: studentSearch.text,
    result: readSelection(
      place.result,
      place.exceptResult,
      Object.keys(QUIZ_RESULT),
    ),
  };
  const [shown, setShown] = useState(FIRST_STUDENTS);
  const [filterFor, setFilterFor] = useState(lesson?.assignmentId);
  if (filterFor !== lesson?.assignmentId) {
    setFilterFor(lesson?.assignmentId);
    setShown(FIRST_STUDENTS);
    // Typed for the one before, and not in the address yet.
    if (!place.find) studentSearch.empty();
  }
  const students = shownStudents(analytics.data?.students ?? [], filter);
  const student =
    section === "students" && place.student
      ? analytics.data?.students.find(
          (item) => item.studentId === place.student,
        )
      : undefined;
  const studentIndex = student
    ? students.findIndex((item) => item.studentId === student.studentId)
    : -1;
  // Stepped on past the rows drawn: draw them, to go back onto that student.
  if (studentIndex >= shown) setShown(studentIndex + 1);
  // Going back returns to the same place in the list, on that student.
  const box = useRef<HTMLDivElement>(null);
  const keptScroll = useRef(0);
  const left = useRef<{ quizId: string | null; studentId: string }>(null);
  const openStudent = (studentId: string) => {
    if (!student) keptScroll.current = box.current?.scrollTop ?? 0;
    onPlace({ tab: "students", student: studentId });
  };
  const openId = student?.studentId;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (openId) {
      left.current = { quizId, studentId: openId };
      element.scrollTop = 0;
    } else if (left.current) {
      if (left.current.quizId === quizId) {
        element.scrollTop = keptScroll.current;
        const row = element.querySelector<HTMLElement>(
          `[data-student="${left.current.studentId}"]`,
        );
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "nearest" });
      }
      left.current = null;
    }
  }, [openId, quizId, lesson?.assignmentId]);
  const stepStudent = (to: number) => {
    const next = students[to];
    if (next) openStudent(next.studentId);
  };

  const actions = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      .writeText(`${window.location.origin}/quizzes/${quizId}`)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      });
  };

  const { index, total } = props.position;
  const title = student ? (
    <>
      Students
      {studentIndex >= 0 ? ` / ${studentIndex + 1} of ${students.length}` : ""}
    </>
  ) : (
    <>Quizzes{index >= 0 ? ` / ${index + 1} of ${total}` : ""}</>
  );
  const header = (
    <SidePanelHeader
      title={title}
      actions={
        student ? null : (
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? "Link copied" : "Copy link"}
            title={copied ? "Link copied" : "Copy link"}
            className={sidePanelIconButtonClasses}
          >
            {copied ? (
              <Check size={17} weight="bold" aria-hidden="true" />
            ) : (
              <LinkSimple size={18} aria-hidden="true" />
            )}
          </button>
        )
      }
    />
  );

  let body: ReactNode = null;
  if (quiz && section === "edit")
    body = (
      <QuizPanel
        quizId={quiz.id}
        onSelectQuiz={props.onReopen}
        header={
          <>
            {header}
            <button
              type="button"
              onClick={() => onPlace({ tab: "" })}
              className="flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-none border-0 bg-transparent px-4 text-left text-[0.84375rem]! font-semibold! text-(--text-secondary) hover:bg-(--hover)"
            >
              <ArrowLeft size={16} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{quiz.title}</span>
            </button>
          </>
        }
      />
    );
  else
    body = (
      <>
        {header}
        <div
          ref={box}
          className="@container/quiz-panel flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto *:shrink-0 overscroll-contain px-4.5 pt-4.5 pb-4.5 max-[780px]:px-3.5"
        >
          {!quiz ? (
            props.error ? (
              <Failed onRetry={props.onRetry}>
                This quiz could not be loaded.
              </Failed>
            ) : data || props.missing ? (
              <Nothing>
                This quiz is not here any more, or it is not yours to see.
              </Nothing>
            ) : (
              <Loading />
            )
          ) : student && lesson ? (
            <StudentView
              key={`${lesson.assignmentId}:${student.studentId}`}
              assignmentId={lesson.assignmentId}
              quizTitle={quiz.title}
              student={student}
              courses={data!.courses}
              onBack={() => onPlace({ student: undefined })}
              onOtherQuiz={props.onOpenStudent}
            />
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-3.5 max-[350px]:gap-2.5">
                <CourseCover
                  url={courses.get(lesson?.courseId ?? "")?.thumbnailUrl}
                  className="w-28 max-[350px]:w-22"
                />
                <span className="min-w-0">
                  <h2 className="m-0 text-lg/6 font-bold tracking-[-0.01em] text-pretty wrap-anywhere text-(--text)">
                    {quiz.title}
                  </h2>
                  <span className="mt-0.5 block text-[0.84375rem] text-(--muted)">
                    {courseLine(quiz, courses)}
                  </span>
                </span>
              </div>
              <div ref={actions} className="flex gap-2">
                {props.can.update ? (
                  <button
                    type="button"
                    onClick={() => onPlace({ tab: "edit" })}
                    className={`${taskSendClasses} flex-1 justify-center px-2! whitespace-nowrap`}
                  >
                    <PencilSimple size={17} aria-hidden="true" />
                    Edit quiz
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!lesson}
                  title={lesson ? undefined : "Put it on a lesson first"}
                  onClick={() =>
                    lesson &&
                    props.onLearnerView(lesson.courseId, lesson.lessonId)
                  }
                  className={`${taskQuietClasses} flex-1 justify-center px-2! whitespace-nowrap`}
                >
                  <Eye size={18} aria-hidden="true" />
                  Learner view
                </button>
                {props.can.delete ? (
                  <MoreMenu
                    // Never left open over another quiz.
                    key={quiz.id}
                    anchor={actions}
                    learners={quiz.results?.attempted ?? 0}
                    placed={quiz.lessons.length > 0}
                    inNote={quiz.inNote}
                    onDelete={props.onDelete}
                  />
                ) : null}
              </div>
              {seesResults ? (
                <div
                  role="tablist"
                  aria-label="Quiz sections"
                  className="sticky -top-4.5 z-3 -mx-4.5 flex justify-between border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-(--card-surface) px-4.5 max-[780px]:-mx-3.5 max-[780px]:px-3.5"
                >
                  {SECTIONS.map(([id, label, SectionIcon, tone]) => {
                    const on = id === section;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        tabIndex={on ? 0 : -1}
                        onKeyDown={handleRovingTabKeyDown}
                        onClick={() =>
                          onPlace({ tab: id === "details" ? "" : id })
                        }
                        className={`relative flex h-12 cursor-pointer items-center gap-2 rounded-none border-0 bg-transparent px-1.5 text-[0.90625rem]! font-semibold! whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-(--accent) max-[350px]:gap-1.5 max-[350px]:text-[0.84375rem]! ${on ? "text-(--text) after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-(--accent)" : "text-(--muted) hover:text-(--text)"}`}
                      >
                        <SectionIcon
                          size={17}
                          weight={on ? "fill" : "regular"}
                          aria-hidden="true"
                          className={on ? tone : ""}
                        />
                        {label}
                        {id === "students" &&
                        analytics.data?.assignedStudents ? (
                          <span className="grid h-5 min-w-6 place-items-center rounded-full bg-(--surface-strong) px-1.5 text-xs text-(--text-secondary)">
                            {analytics.data.assignedStudents}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {/* Room below a short section: the switch stays where it is. */}
              <div
                role={seesResults ? "tabpanel" : undefined}
                className="grid min-h-[calc(100%-5.375rem)] min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5"
              >
                {section !== "details" && readable.length > 1 && lesson ? (
                  <LessonPicker
                    quiz={{ ...quiz, lessons: readable }}
                    courses={courses}
                    assignmentId={lesson.assignmentId}
                    onPick={(assignmentId) => onPlace({ lesson: assignmentId })}
                  />
                ) : null}
                {section === "details" ? (
                  <QuizDetails
                    quiz={quiz}
                    assignmentId={lesson?.assignmentId}
                    canChange={props.can.publish}
                    onStatus={props.onStatus}
                    pickLesson={
                      quiz.lessons.length > 1 && lesson
                        ? (row) => (
                            <LessonPicker
                              quiz={quiz}
                              courses={courses}
                              assignmentId={lesson.assignmentId}
                              onPick={(assignmentId) =>
                                onPlace({ lesson: assignmentId })
                              }
                              trigger={row}
                            />
                          )
                        : undefined
                    }
                  />
                ) : !lesson ? (
                  <Nothing>
                    It is not on a lesson yet. Results show up here once
                    learners can take it.
                  </Nothing>
                ) : analytics.isError && !analytics.data ? (
                  <Failed onRetry={() => void analytics.refetch()}>
                    The results could not be loaded.
                  </Failed>
                ) : !analytics.data ? (
                  <Loading />
                ) : !analytics.data.attempted &&
                  (section === "analytics" ||
                    !analytics.data.students.length) ? (
                  <Nothing>
                    {quiz.status === "published"
                      ? "Nobody has taken it yet."
                      : "Learners cannot see it yet. Publish it to get results."}
                  </Nothing>
                ) : section === "analytics" ? (
                  <QuizAnalytics data={analytics.data} />
                ) : (
                  <QuizStudents
                    students={analytics.data.students}
                    filter={filter}
                    onSearch={(text) => {
                      studentSearch.type(text);
                      setShown(FIRST_STUDENTS);
                    }}
                    onResult={(next) => {
                      const { chosen, except } = writeSelection(next);
                      onPlace({ result: chosen, exceptResult: except });
                      setShown(FIRST_STUDENTS);
                    }}
                    shown={shown}
                    onShowMore={() => setShown(shown + 20)}
                    onOpen={openStudent}
                    onPrepare={() =>
                      void import("../submission/QuizSubmissionAnswer")
                    }
                  />
                )}
              </div>
            </>
          )}
        </div>
      </>
    );

  return (
    <SidePanel
      itemId={quizId}
      noun={student ? "student" : "quiz"}
      storageKey="veolms-quizzes-panel-width"
      onClose={props.onClose}
      onReopen={props.onReopen}
      onTablet="narrow"
      wideList={section === "edit"}
      wideItem={section === "edit"}
      step={
        student
          ? {
              hasPrev: studentIndex > 0,
              hasNext: studentIndex >= 0 && studentIndex < students.length - 1,
              onPrev: () => stepStudent(studentIndex - 1),
              onNext: () => stepStudent(studentIndex + 1),
            }
          : props.step
      }
    >
      <StudentBackStep
        studentId={student?.studentId}
        onBack={() => onPlace({ student: undefined })}
      />
      {body}
      {props.notice}
    </SidePanel>
  );
}

/** Back goes from a student to the students, and only then to the list. */
function StudentBackStep({
  studentId,
  onBack,
}: {
  studentId?: string;
  onBack: () => void;
}) {
  const { variant } = useSidePanel();
  // A turned phone puts another frame around the panel, with its own step for
  // Back. The student's goes on after it, so that it is still the first one.
  const [frame, setFrame] = useState<typeof variant>();
  useLayoutEffect(() => setFrame(variant), [variant]);
  useBackDismiss({
    open: Boolean(studentId) && frame === variant,
    onDismiss: onBack,
  });
  // Stepping on to the next student takes that step away: it goes on again.
  useEffect(() => {
    if (studentId) scheduleActiveLayerRestoration();
  }, [studentId]);
  return null;
}

function MoreMenu({
  learners,
  placed,
  inNote,
  onDelete,
  anchor,
}: {
  /** The row of buttons the question stands under. */
  anchor: RefObject<HTMLDivElement | null>;
  learners: number;
  placed: boolean;
  inNote: boolean;
  onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  const taken = learners
    ? `${plural(learners, "learner")} ${learners === 1 ? "has" : "have"} taken it. `
    : "";
  return (
    <>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label="More for this quiz"
              title="More"
              className={`${taskQuietClasses} w-10 justify-center px-0`}
            >
              <DotsThree size={20} weight="bold" aria-hidden="true" />
            </button>
          }
        />
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem
            className="min-h-10 gap-2.5 text-rose-500"
            onClick={() => setAsking(true)}
          >
            <Trash size={17} aria-hidden="true" />
            Delete quiz
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SmallWindow
        open={asking}
        onOpenChange={(open) => {
          setAsking(open);
          if (!open)
            requestAnimationFrame(() =>
              anchor.current
                ?.querySelector<HTMLElement>(
                  '[aria-label="More for this quiz"]',
                )
                ?.focus({ preventScroll: true }),
            );
        }}
        stays
        anchor={anchor}
        icon={Trash}
        danger
        title="Delete this quiz?"
        line={`${taken}${placed ? "It is taken off its lesson too. Anyone taking it now is stopped, and Undo does not bring that attempt back." : "It is not on a lesson."}${inNote ? " A note shows it." : ""}`}
        // Only what the window is measured from: the menu opens it.
        trigger={
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="hidden"
          />
        }
      >
        {(close) => (
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} className={taskQuietClasses}>
              Keep it
            </button>
            <Button
              motion="static"
              elevation="flat"
              className="rounded-lg! bg-rose-600! text-sm! font-semibold! text-white!"
              onClick={() => {
                close();
                onDelete();
              }}
            >
              Delete quiz
            </Button>
          </div>
        )}
      </SmallWindow>
    </>
  );
}
