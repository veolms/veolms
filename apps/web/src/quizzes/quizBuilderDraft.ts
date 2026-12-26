import {
  DEFAULT_ANSWER_LIMITS,
  QUIZ_TEXT_RESPONSE_MAX_LENGTH,
  quizAnswerLimitsSchema,
  type CreateQuizQuestionRequest,
  quizQuestionCategorySchema,
  type QuizAnswerLimits,
  type QuizQuestionCategory,
  type QuizQuestionType,
} from "@veolms/contracts";
import { accountScopedStorageKey } from "../store/accountScopedStorage";

const startedQuizKey = (accountId: string, quizId: string) =>
  accountScopedStorageKey(accountId, `quiz-started-on:${quizId}`);

/**
 * Edit lesson > Quiz makes a lesson's quiz at the first touch, and attaches
 * it only on Save as draft or Publish. Until then only this note says which
 * lesson it belongs to.
 * shortcut: in this browser only, until Save puts the quiz on its lesson.
 */
export function rememberStartedQuiz(
  accountId: string,
  quizId: string,
  lessonId: string,
) {
  try {
    window.localStorage.setItem(startedQuizKey(accountId, quizId), lessonId);
  } catch {
    // Storage can be full or blocked: the quiz is then not reopened.
  }
}

/** The quizzes started for `lessonId` in this browser. */
export function quizzesStartedFor(accountId: string, lessonId: string) {
  const prefix = startedQuizKey(accountId, "");
  try {
    return Object.keys(window.localStorage)
      .filter(
        (key) =>
          key.startsWith(prefix) &&
          window.localStorage.getItem(key) === lessonId,
      )
      .map((key) => key.slice(prefix.length));
  } catch {
    return [];
  }
}

export interface QuizBuilderOptionDraft {
  id?: string;
  text: string;
  isCorrect: boolean;
  /** A one-line reason shown on a graded result; "" means none. */
  feedback: string;
}

export interface QuizBuilderQuestionDraft {
  id: string;
  questionType: QuizQuestionType;
  prompt: string;
  points: number;
  position: number;
  explanation: string;
  options: QuizBuilderOptionDraft[];
  /** 1 to 5 stars; null or missing when the question is not rated. */
  importance?: number | null;
  /** The question's category; null or missing when it has none. */
  category?: QuizQuestionCategory | null;
  /** A short answer's length limits; null or missing until it is edited. */
  answerLimits?: QuizAnswerLimits | null;
}

export interface QuizBuilderAssignmentDraft {
  required: boolean;
  passPercentage: number;
  maxAttempts: number;
  timeLimitMinutes: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  availableFrom: string;
  availableUntil: string;
  feedbackMode: "after_submit" | "after_attempt" | "never";
}

export interface QuizBuilderBrowserDraft {
  title: string;
  description: string;
  instructions: string;
  questions: QuizBuilderQuestionDraft[];
  assignment: QuizBuilderAssignmentDraft;
}

const questionTypes: readonly QuizQuestionType[] = [
  "single_choice",
  "multiple_choice",
  "true_false",
  "short_answer",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asText(value: unknown) {
  return typeof value === "string" ? value : "";
}

function asPositiveNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function asNonNegativeNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

/** A stored importance: a whole number from 1 to 5, anything else unrated. */
function asImportance(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 5
    ? value
    : null;
}

/** A stored category: one of the three, anything else none. */
function asCategory(value: unknown): QuizQuestionCategory | null {
  const parsed = quizQuestionCategorySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function asAnswerLimits(value: unknown): QuizAnswerLimits | null {
  const parsed = quizAnswerLimitsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function browserDraftStorageKey({
  courseId,
  lessonId,
}: {
  courseId?: string;
  lessonId?: string;
}) {
  return `veolms:quiz-builder:draft:${courseId ?? "library"}:${lessonId ?? "standalone"}`;
}

export function parseQuizBuilderBrowserDraft(
  value: string | null,
): QuizBuilderBrowserDraft | null {
  if (!value) return null;

  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) return null;
    const rawQuestions = Array.isArray(parsed.questions)
      ? parsed.questions
      : [];
    const rawAssignment = isRecord(parsed.assignment) ? parsed.assignment : {};
    const feedbackMode = ["after_submit", "after_attempt", "never"].includes(
      rawAssignment.feedbackMode as string,
    )
      ? (rawAssignment.feedbackMode as QuizBuilderAssignmentDraft["feedbackMode"])
      : "after_submit";

    return {
      title: asText(parsed.title),
      description: asText(parsed.description),
      instructions: asText(parsed.instructions),
      questions: rawQuestions.flatMap((rawQuestion, position) => {
        if (!isRecord(rawQuestion)) return [];
        const questionType = questionTypes.includes(
          rawQuestion.questionType as QuizQuestionType,
        )
          ? (rawQuestion.questionType as QuizQuestionType)
          : "single_choice";
        const rawOptions = Array.isArray(rawQuestion.options)
          ? rawQuestion.options
          : [];
        const options = rawOptions.flatMap((rawOption) => {
          if (!isRecord(rawOption)) return [];
          return [
            {
              ...(typeof rawOption.id === "string" ? { id: rawOption.id } : {}),
              text: asText(rawOption.text),
              isCorrect: rawOption.isCorrect === true,
              feedback: asText(rawOption.feedback),
            },
          ];
        });
        return [
          {
            id:
              typeof rawQuestion.id === "string"
                ? rawQuestion.id
                : `temp-q-${Date.now()}-${position}`,
            questionType,
            prompt: asText(rawQuestion.prompt),
            points:
              typeof rawQuestion.points === "number" &&
              Number.isFinite(rawQuestion.points) &&
              rawQuestion.points > 0
                ? rawQuestion.points
                : 1,
            position,
            explanation: asText(rawQuestion.explanation),
            options,
            importance: asImportance(rawQuestion.importance),
            category: asCategory(rawQuestion.category),
            answerLimits: asAnswerLimits(rawQuestion.answerLimits),
          },
        ];
      }),
      assignment: {
        required: rawAssignment.required !== false,
        passPercentage: asNonNegativeNumber(rawAssignment.passPercentage, 70),
        maxAttempts: asPositiveNumber(rawAssignment.maxAttempts, 1),
        timeLimitMinutes:
          typeof rawAssignment.timeLimitMinutes === "number" &&
          Number.isFinite(rawAssignment.timeLimitMinutes) &&
          rawAssignment.timeLimitMinutes >= 0
            ? rawAssignment.timeLimitMinutes
            : 0,
        shuffleQuestions: rawAssignment.shuffleQuestions === true,
        // On unless the draft turned it off.
        shuffleOptions: rawAssignment.shuffleOptions !== false,
        availableFrom: asText(rawAssignment.availableFrom),
        availableUntil: asText(rawAssignment.availableUntil),
        feedbackMode,
      },
    };
  } catch {
    return null;
  }
}

/**
 * The options of a question as they are sent to the server.
 *
 * A short answer is a free response: the learner writes anything and there
 * is no key to match it against, so it is sent with no options. A draft that
 * was a choice question a moment ago may still be holding some.
 */
export function sendableQuizOptions(
  questionType: QuizQuestionType,
  options: readonly QuizBuilderOptionDraft[],
): QuizBuilderOptionDraft[] {
  return questionType === "short_answer" ? [] : [...options];
}

/**
 * What keeps a question from being saved, as an instruction the author can
 * act on; null when nothing does. The server refuses a question with an
 * empty prompt or an empty option, and its own wording for that ("Too small:
 * expected string to have >=1 characters") names neither the question nor
 * the field. A short answer's length limits are checked here too, so a
 * minimum above the maximum is named before the server refuses it.
 */
export function quizQuestionProblem(question: {
  questionType: QuizQuestionType;
  prompt: string;
  options: readonly Pick<QuizBuilderOptionDraft, "text" | "isCorrect">[];
  answerLimits?: QuizAnswerLimits | null;
}): string | null {
  if (!question.prompt.trim()) return "write the question";
  // A short answer has no options; only its limits can still be wrong.
  if (question.questionType === "short_answer") {
    const limits = question.answerLimits;
    if (!limits || quizAnswerLimitsSchema.safeParse(limits).success) {
      return null;
    }
    if (limits.maxLength < 1) {
      return "make the maximum at least 1 character";
    }
    if (limits.minLength > limits.maxLength) {
      return "make the minimum no more than the maximum";
    }
    if (limits.maxLength > QUIZ_TEXT_RESPONSE_MAX_LENGTH) {
      return "keep the maximum at 2000 characters or less";
    }
    // Only reachable with a value the editor's inputs do not produce.
    return "use whole numbers of 0 or more for the limits";
  }
  if (question.options.length === 0) return "add at least one option";
  if (question.options.some((option) => !option.text.trim())) {
    return "fill in or remove the empty option";
  }
  if (!question.options.some((option) => option.isCorrect)) {
    return "mark the correct option";
  }
  return null;
}

export function toCreateQuizQuestionRequest(
  question: QuizBuilderQuestionDraft,
  position: number,
): CreateQuizQuestionRequest {
  return {
    questionType: question.questionType,
    prompt: question.prompt.trim(),
    points: question.points,
    position,
    explanation: question.explanation.trim() || null,
    importance: question.importance ?? null,
    category: question.category ?? null,
    // Limits belong to a short answer only; the API refuses them on a
    // choice question.
    ...(question.questionType === "short_answer"
      ? { answerLimits: question.answerLimits ?? DEFAULT_ANSWER_LIMITS }
      : {}),
    options: sendableQuizOptions(question.questionType, question.options).map(
      (option, optionPosition) => ({
        text: option.text.trim(),
        isCorrect: option.isCorrect,
        feedback: option.feedback.trim() || null,
        position: optionPosition,
      }),
    ),
  };
}
