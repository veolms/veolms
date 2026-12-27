import { useEffect, useRef, useState, type FormEvent } from "react";
import type { NoteQuiz, NoteQuizCheckResponse } from "@veolms/contracts";
import { LoadError } from "../../components/LoadError";
import { Button } from "../../components/Button";
import { QuizQuestionView } from "../../quizzes/attempt/QuizQuestionView";
import { STAGE_TONES } from "../../quizzes/attempt/QuizStage";
import { useCheckNoteQuestion, useNoteQuiz } from "../../services/lesson-notes";
import { useNearViewport } from "./useNearViewport";

type NoteQuizQuestion = NoteQuiz["questions"][number];

interface NoteQuizBlockProps {
  courseId: string;
  lessonId: string;
  quizId: string;
}

/** The question in the shape the quiz screens' view draws. */
function asViewQuestion(question: NoteQuizQuestion) {
  return {
    id: question.id,
    questionType: question.type,
    prompt: question.prompt,
    points: 0,
    options: question.options,
    importance: null,
    category: null,
    answerLimits: null,
  };
}

/** The line that says how a check went. Always on the page for readers. */
function Verdict({
  result,
  failed,
}: {
  result: NoteQuizCheckResponse | null;
  failed: boolean;
}) {
  let content = null;
  if (failed) {
    content = "Couldn't check. Try again.";
  } else if (result?.correct) {
    content = (
      <>
        <span className="font-bold text-(--quiz-positive)">Right</span>
        {result.reason ? ` ${result.reason}` : null}
      </>
    );
  } else if (result?.missedRight) {
    content = (
      <>
        <span className="font-bold text-(--quiz-negative)">Not quite</span> Not
        all the right answers are picked.
      </>
    );
  } else if (result) {
    content = result.reason ? (
      <>
        <span className="font-bold text-(--quiz-negative)">Not quite</span>{" "}
        {result.reason}
      </>
    ) : (
      <span className="font-bold text-(--quiz-negative)">
        Not quite. Try again.
      </span>
    );
  }
  return (
    <div
      role="status"
      className={
        content
          ? "mt-4 rounded-xl bg-[color-mix(in_srgb,var(--text)_6%,transparent)] px-3.5 py-2.5 text-[0.9375rem] leading-relaxed text-(--text)"
          : "sr-only"
      }
    >
      {content}
    </div>
  );
}

const CARD_CLASSES =
  "my-3 rounded-2xl bg-(--card-surface-raised,var(--surface-strong)) p-4 ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)] ring-inset sm:p-5";

/**
 * A quiz inside a lesson note: one question at a time, checked as often as
 * the learner likes. Nothing is saved; the score lives here.
 */
export function NoteQuizBlock({
  courseId,
  lessonId,
  quizId,
}: NoteQuizBlockProps) {
  const { ref, near } = useNearViewport();
  const quiz = useNoteQuiz(courseId, lessonId, quizId, near);
  const check = useCheckNoteQuestion(courseId, lessonId, quizId);

  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<NoteQuizCheckResponse | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [missedFirst, setMissedFirst] = useState(false);
  const [firstTryRight, setFirstTryRight] = useState(0);
  const [finished, setFinished] = useState(false);
  // A retry clears the failure until it settles; its card stays meanwhile.
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // Move the focus to the new question's heading, but not on first draw.
  useEffect(() => {
    if (moved.current) headingRef.current?.focus();
  }, [index, finished]);

  const questions = quiz.data?.questions ?? [];
  const total = questions.length;
  // A 4xx (404, 409): the quiz is gone or no longer fit for a note. Draw
  // nothing. Any other failure may pass, so its place says so.
  const gone = quiz.error !== null && quiz.error !== undefined;
  const question =
    total > 0 && !gone ? questions[Math.min(index, total - 1)] : undefined;

  // A check that failed for a reason the learner can retry (offline, busy).
  // A changed, graded or gone quiz is handled by asking for the quiz again.
  const checkFailed =
    check.isError &&
    check.error.code !== "NOTE_QUIZ_CHANGED" &&
    check.error.code !== "NOTE_QUIZ_GRADED" &&
    check.error.status !== 404;

  function restart() {
    setIndex(0);
    setPicked([]);
    setResult(null);
    setCheckedIds([]);
    setMissedFirst(false);
    setFirstTryRight(0);
    setFinished(false);
  }

  function toggle(optionId: string) {
    if (!question || result?.correct) return;
    check.reset();
    setResult(null);
    setPicked((current) => {
      if (question.type === "multiple_choice") {
        return current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId];
      }
      return [optionId];
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!question || picked.length === 0 || check.isPending || result) return;
    const sent = picked;
    check.mutate(
      { questionId: question.id, optionIds: sent },
      {
        onSuccess: (response) => {
          setResult(response);
          setCheckedIds(sent);
          if (response.correct) {
            if (!missedFirst) setFirstTryRight((count) => count + 1);
          } else {
            setMissedFirst(true);
          }
        },
        onError: (error) => {
          // The quiz changed under the learner: start over on the new one.
          if (error.code === "NOTE_QUIZ_CHANGED") restart();
        },
      },
    );
  }

  function next() {
    moved.current = true;
    setPicked([]);
    setResult(null);
    setMissedFirst(false);
    if (index + 1 >= total) setFinished(true);
    else setIndex(index + 1);
  }

  function tryAgain() {
    setPicked([]);
    setResult(null);
  }

  const loadFailed =
    !quiz.data &&
    (retrying ||
      (quiz.isError && !(quiz.error.status >= 400 && quiz.error.status < 500)));

  return (
    <div ref={ref}>
      {loadFailed ? (
        <section aria-label="Quiz" className={`${CARD_CLASSES} ${STAGE_TONES}`}>
          <LoadError
            compact
            subject="this quiz"
            retrying={retrying}
            onRetry={() => {
              setRetrying(true);
              void quiz.refetch().finally(() => setRetrying(false));
            }}
          />
        </section>
      ) : question ? (
        <section
          aria-label={`Quiz: ${quiz.data?.title ?? ""}`}
          className={`${CARD_CLASSES} ${STAGE_TONES}`}
        >
          {finished ? (
            <div>
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="text-lg font-bold text-(--text) outline-none"
              >
                {firstTryRight} of {total} right on the first try.
              </h2>
              <div className="mt-4">
                <Button
                  variant="quiet"
                  onClick={() => {
                    moved.current = true;
                    restart();
                  }}
                >
                  Start again
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit}>
              <QuizQuestionView
                key={question.id}
                question={asViewQuestion(question)}
                index={index}
                total={total}
                selectedOptionIds={picked}
                textResponse=""
                disabled={result?.correct === true || check.isPending}
                onToggleOption={toggle}
                onTextChange={() => {}}
                headingRef={headingRef}
                verdict={
                  // A wrong multiple-choice answer does not say which pick
                  // was wrong, so no option is marked; the status line speaks.
                  result &&
                  (result.correct || question.type !== "multiple_choice")
                    ? { optionIds: checkedIds, correct: result.correct }
                    : null
                }
                practice
              />
              <Verdict result={result} failed={checkFailed && !result} />
              <div className="mt-4 flex flex-wrap gap-2">
                {result?.correct ? (
                  <Button type="button" onClick={next}>
                    {index + 1 >= total ? "See how you did" : "Next question"}
                  </Button>
                ) : result ? (
                  <Button type="button" onClick={tryAgain}>
                    Try again
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    disabled={picked.length === 0 || check.isPending}
                  >
                    Check
                  </Button>
                )}
              </div>
            </form>
          )}
        </section>
      ) : null}
    </div>
  );
}
