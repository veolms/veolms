import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ExamIcon as Exam } from "@phosphor-icons/react/Exam";
import { ListNumbersIcon as ListNumbers } from "@phosphor-icons/react/ListNumbers";
import type { QuizSubmission, StaffQuizList } from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import {
  useQuizSubmission,
  useStudentQuizReport,
} from "../../services/quizzes";
import { StudentAvatar } from "../../students/StudentAvatar";
import { TaskMenu } from "../../tasks/TaskMenu";
import { QuizSubmissionAnswer } from "../submission/QuizSubmissionAnswer";
import {
  Failed,
  Loading,
  Nothing,
  Pairs,
  panelCardClasses,
  panelLineClasses,
} from "./PanelParts";
import { ago, CourseCover, percent, plural, ResultIcon } from "./quizLook";
import type { QuizStudent } from "./QuizStudents";

/** One student of one lesson's quiz: the attempt, the answers, their other quizzes. */
export function StudentView({
  assignmentId,
  quizTitle,
  student,
  courses,
  onBack,
  onOtherQuiz,
}: {
  assignmentId: string;
  quizTitle: string;
  student: QuizStudent;
  courses: StaffQuizList["courses"];
  onBack: () => void;
  onOtherQuiz: (quizId: string, assignmentId: string) => void;
}) {
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const submission = useQuizSubmission(
    student.attemptCount ? assignmentId : null,
    student.studentId,
    attemptId,
  );
  const report = useStudentQuizReport(student.studentId);
  const data = student.attemptCount ? submission.data : undefined;
  const backRef = useRef<HTMLButtonElement>(null);
  // Not from someone already on in the page's search: their Escape would
  // close the student.
  useEffect(() => {
    const back = backRef.current;
    const active = document.activeElement;
    if (
      !active ||
      active.contains(back) ||
      back?.closest("[data-side-panel]")?.contains(active)
    )
      back?.focus({ preventScroll: true });
  }, []);
  // Escape goes back to the quiz first, and only then closes the panel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        event.target instanceof Element &&
        event.target.closest("[role=menu], input, textarea")
      )
        return;
      // Not any menu: the app keeps its closed profile menu on the page.
      if (document.querySelector("[role=alertdialog]")) return;
      event.preventDefault();
      event.stopPropagation();
      onBack();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onBack]);

  const first = student.studentName.split(" ")[0]!;
  const others = (report.data?.quizzes ?? []).filter(
    (quiz) => quiz.assignmentId !== assignmentId,
  );
  return (
    <>
      <button
        ref={backRef}
        type="button"
        onClick={onBack}
        className="-my-1 -ml-2 flex h-8 max-w-full cursor-pointer items-center gap-2 self-start rounded-lg border-0 bg-transparent pr-2.5 pl-2 text-[0.84375rem]! font-semibold! text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) max-[780px]:h-11"
      >
        <ArrowLeft size={16} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{quizTitle}</span>
      </button>
      <div className="flex min-w-0 items-center gap-3.5">
        <StudentAvatar
          name={student.studentName}
          src={student.avatarUrl}
          size={56}
        />
        <span className="grid min-w-0">
          <h3 className="m-0 truncate text-lg font-bold text-(--text)">
            {student.studentName}
          </h3>
          {student.studentEmail ? (
            <span className="truncate text-[0.84375rem] text-(--muted)">
              {student.studentEmail}
            </span>
          ) : null}
        </span>
      </div>

      {!student.attemptCount ? (
        <Nothing>{first} has not taken this quiz yet.</Nothing>
      ) : data ? (
        <Attempt
          submission={data}
          faded={submission.isPlaceholderData}
          onAttempt={setAttemptId}
        />
      ) : submission.isError ? (
        <Failed onRetry={() => void submission.refetch()}>
          This attempt could not be loaded.
        </Failed>
      ) : (
        <Loading />
      )}

      <section className="grid gap-3">
        <h3 className="m-0 flex items-center gap-2 text-sm font-semibold text-(--text)">
          <Exam size={18} aria-hidden="true" />
          All quizzes of {first}
        </h3>
        {report.data ? (
          <>
            <div className={panelCardClasses}>
              <Pairs
                items={[
                  ["Completed", report.data.completedQuizzes],
                  ["Passed", report.data.passed],
                  [
                    "Average",
                    report.data.completedQuizzes
                      ? percent(report.data.averageScore)
                      : "None",
                  ],
                  [
                    "Best",
                    // A score stays while the latest attempt is a retake.
                    report.data.quizzes.some((quiz) => quiz.bestScore !== null)
                      ? percent(report.data.bestScore)
                      : "None",
                  ],
                ]}
              />
            </div>
            {others.length ? (
              <div className={panelCardClasses}>
                {others.map((quiz, index) => {
                  // A deleted lesson's history: nothing to open.
                  const Row = quiz.quizId ? "button" : "div";
                  return (
                    <Row
                      key={quiz.assignmentId}
                      {...(quiz.quizId
                        ? {
                            type: "button" as const,
                            onClick: () =>
                              onOtherQuiz(quiz.quizId!, quiz.assignmentId),
                          }
                        : {})}
                      className={`flex min-h-18 w-full items-center gap-3 rounded-none! border-0 bg-transparent px-3.5 py-2.5 text-left text-(--text) ${quiz.quizId ? "cursor-pointer hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)" : ""} ${index ? panelLineClasses : ""}`}
                    >
                      <CourseCover
                        url={
                          courses.find((course) => course.id === quiz.courseId)
                            ?.thumbnailUrl
                        }
                        className="w-14"
                      />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <b className="truncate text-[0.9375rem]/5.5 font-semibold">
                          {quiz.quizTitle}
                        </b>
                        <span className="truncate text-[0.84375rem] text-(--muted)">
                          {quiz.attempts
                            ? `${plural(quiz.attempts, "attempt")}${quiz.bestScore !== null ? `, best ${percent(quiz.bestScore)}` : ""}`
                            : "Not attempted"}
                        </span>
                      </span>
                      {quiz.latestScore !== null ? (
                        <b className="shrink-0 text-[0.9375rem] font-semibold">
                          {percent(quiz.latestScore)}
                        </b>
                      ) : null}
                      {quiz.attempts ? (
                        <ResultIcon result={quiz.status} size={20} />
                      ) : null}
                    </Row>
                  );
                })}
              </div>
            ) : null}
          </>
        ) : report.isError ? (
          <Failed onRetry={() => void report.refetch()}>
            Their other quizzes could not be loaded.
          </Failed>
        ) : (
          <Loading />
        )}
      </section>
    </>
  );
}

const marks = (value: number) => Number(value.toFixed(1));
const fullTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const pending = (status: QuizSubmission["attempt"]["status"]) =>
  status === "submitted" ? "Being checked" : "Open";

function Attempt({
  submission,
  faded,
  onAttempt,
}: {
  submission: QuizSubmission;
  faded: boolean;
  onAttempt: (attemptId: string) => void;
}) {
  const { attempt, attempts, passPercentage } = submission;
  const [exact, setExact] = useState(false);
  const minutes = attempt.submittedAt
    ? Math.max(
        1,
        Math.round(
          (Date.parse(attempt.submittedAt) - Date.parse(attempt.startedAt)) /
            60_000,
        ),
      )
    : 0;
  const times = `Started ${fullTime(attempt.startedAt)}.${attempt.submittedAt ? ` Handed in ${fullTime(attempt.submittedAt)}.` : ""}`;
  const row =
    "flex min-h-11 w-full items-center gap-2.5 px-3.5 text-left text-(--text)";
  const attemptRow = (
    <>
      <span className="text-[0.8125rem] text-(--muted)">Attempt</span>
      <b className="ml-auto text-sm font-semibold">
        {attempt.attemptNumber} of {attempts.length}
      </b>
    </>
  );
  return (
    <>
      <div className={`${panelCardClasses} ${faded ? "opacity-60" : ""}`}>
        {attempts.length > 1 ? (
          <TaskMenu
            heading="Which attempt?"
            value={attempt.id}
            options={attempts.map((item) => ({
              value: item.id,
              label: `Attempt ${item.attemptNumber}${item.percentage !== null ? `, ${percent(item.percentage)}` : item.status === "submitted" ? ", being checked" : ""}`,
              note: item.submittedAt ? ago(item.submittedAt) : "Still open",
            }))}
            onPick={onAttempt}
            trigger={
              <button
                type="button"
                className={`${row} cursor-pointer border-0 bg-transparent hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
              >
                {attemptRow}
                <CaretDown size={14} aria-hidden="true" />
              </button>
            }
          />
        ) : (
          <div className={row}>{attemptRow}</div>
        )}
        <div data-ruled="">
          <Pairs
            items={[
              [
                "Result",
                attempt.passed === null ? (
                  pending(attempt.status)
                ) : (
                  <>
                    <ResultIcon result={attempt.passed ? "passed" : "failed"} />
                    {attempt.passed ? "Passed" : "Failed"}
                  </>
                ),
              ],
              [
                "Score",
                attempt.percentage === null
                  ? "None yet"
                  : percent(attempt.percentage),
              ],
              [
                "Marks",
                attempt.score === null
                  ? "None yet"
                  : `${marks(attempt.score)} / ${attempt.maxScore}`,
              ],
              attempt.correctCount === null
                ? [
                    "Answered",
                    attempt.answersRecorded
                      ? `${attempt.answeredCount} of ${attempt.questionCount}`
                      : "Unknown",
                  ]
                : [
                    "Correct",
                    `${attempt.correctCount} of ${attempt.questionCount}`,
                  ],
            ]}
          />
        </div>
        {/* The exact times: on hover, and by pressing the line. */}
        <button
          type="button"
          aria-expanded={exact}
          title={times}
          onClick={() => setExact(!exact)}
          className={`block w-full cursor-pointer rounded-none! border-0 bg-transparent px-4 py-3 text-left text-[0.84375rem]/5! text-(--muted) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${panelLineClasses}`}
        >
          {attempt.submittedAt
            ? `Handed in ${ago(attempt.submittedAt)}, after ${plural(minutes, "minute")}. ${attempt.status === "expired" ? "Closed when time ran out. " : ""}`
            : `Started ${ago(attempt.startedAt)} and still open. Marks come when it is handed in. `}
          The pass mark is {passPercentage}%.
          <span className={exact ? "block" : "sr-only"}> {times}</span>
        </button>
      </div>
      <section className="grid gap-3">
        <h3 className="m-0 flex items-center gap-2 text-sm font-semibold text-(--text)">
          <ListNumbers size={18} aria-hidden="true" />
          Answers
          {attempt.answersRecorded ? (
            <span className="ml-auto text-[0.8125rem] font-medium text-(--muted)">
              {attempt.answeredCount} of {attempt.questionCount} answered
            </span>
          ) : null}
        </h3>
        {!attempt.answersRecorded ? (
          // An imported retake: the score is real, the answers are not known.
          <Nothing>
            This attempt was imported with its score and dates only, so the
            answers given are not on record.
          </Nothing>
        ) : attempt.questions.length ? (
          <ol className="m-0 grid list-none gap-2.5 p-0">
            {attempt.questions.map((question, index) => (
              <QuizSubmissionAnswer
                key={question.id}
                question={question}
                index={index}
                open={attempt.status === "in_progress"}
              />
            ))}
          </ol>
        ) : (
          <Nothing>This quiz version has no questions to show.</Nothing>
        )}
      </section>
    </>
  );
}
