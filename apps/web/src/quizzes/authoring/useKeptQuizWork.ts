import {
  DEFAULT_ANSWER_LIMITS,
  LEGACY_ANSWER_LIMITS,
  type Quiz,
  type QuizAnswerLimits,
  type QuizAssignment,
  type QuizQuestionCategory,
  type QuizQuestionType,
} from "@veolms/contracts";
import { useEffect, useMemo, useRef } from "react";
import {
  forgetKept,
  NO_LESSON,
  sameValue,
  useEditorDrafts,
  useKeptRecords,
  useKeptValue,
} from "../../editing/drafts";
import {
  toDateTimeLocal,
  type EditableQuestion,
  type OptionDraft,
} from "./quizAuthoringModel";

export interface KeptQuizDetails {
  title: string;
  description: string;
  instructions: string;
}

export interface KeptQuizRules {
  passPercentage: number;
  maxAttempts: number;
  timeLimitMinutes: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  availableFrom: string;
  availableUntil: string;
  feedbackMode: string;
  required: boolean;
}

export interface KeptQuestion {
  questionType: QuizQuestionType;
  prompt: string;
  points: number;
  explanation: string;
  category: QuizQuestionCategory | null;
  answerLimits: QuizAnswerLimits;
  options: OptionDraft[];
}

/** A question as the editor opens it (the same rules as `editQuestion`). */
export function keptQuestionOf(question: EditableQuestion): KeptQuestion {
  return {
    questionType: question.questionType,
    prompt: question.prompt,
    points: question.points,
    explanation: question.explanation ?? "",
    category: question.category ?? null,
    answerLimits:
      question.answerLimits ??
      (question.questionType === "short_answer"
        ? LEGACY_ANSWER_LIMITS
        : DEFAULT_ANSWER_LIMITS),
    options: question.options.map((option) => ({
      id: option.id,
      text: option.text,
      isCorrect: option.isCorrect,
      feedback: option.feedback ?? "",
    })),
  };
}

const rulesOf = (assignment: QuizAssignment): KeptQuizRules => ({
  passPercentage: assignment.passPercentage,
  maxAttempts: assignment.maxAttempts,
  timeLimitMinutes: assignment.timeLimitSeconds
    ? assignment.timeLimitSeconds / 60
    : 0,
  shuffleQuestions: assignment.shuffleQuestions,
  shuffleOptions: assignment.shuffleOptions,
  availableFrom: toDateTimeLocal(assignment.availableFrom),
  availableUntil: toDateTimeLocal(assignment.availableUntil),
  feedbackMode: assignment.feedbackMode,
  required: assignment.required,
});

export interface UseKeptQuizWorkArgs {
  quizId: string | null;
  quiz: Quiz | undefined;
  /** The quiz's details were put in the editor from the server. */
  detailsLoaded: boolean;
  /** The lesson's assignment of this quiz, once its rules are in the editor. */
  rulesFrom: QuizAssignment | null;
  details: KeptQuizDetails;
  applyDetails: (details: KeptQuizDetails) => void;
  /** Saves the details as they are on screen (the latest render's). */
  saveDetails: () => void;
  rules: KeptQuizRules;
  applyRules: (rules: KeptQuizRules) => void;
  saveRules: () => void;
  /** The question open for editing (a saved one), and its values. */
  openQuestionId: string | null;
  question: KeptQuestion;
  applyQuestion: (question: KeptQuestion) => void;
  saveQuestion: () => void;
  /** Opens a question for editing. */
  openQuestion: (question: EditableQuestion) => void;
  questions: readonly EditableQuestion[];
  editsDetails: boolean;
  editsSettings: boolean;
  editsQuestions: boolean;
}

/**
 * Keeps the quiz being edited on this computer from the first change until
 * its save is confirmed: its details, its rules, and the open question (see
 * `editing/drafts`). A question with kept work is opened again when the
 * quiz loads.
 */
export function useKeptQuizWork(args: UseKeptQuizWorkArgs) {
  const { quizId, quiz, detailsLoaded, rulesFrom, openQuestionId, questions } =
    args;
  const loaded = Boolean(quizId && quiz && quiz.id === quizId);
  const drafts = useEditorDrafts();
  // Put back while the restore offer is open: not saved until Keep.
  const offerOpen = useRef(false);
  offerOpen.current = drafts?.answer === "open";

  // Values put back go out as if just typed: once the offer is kept, or at
  // once when it already was. Sent after the render that shows them, so
  // the save reads them.
  type Part = "details" | "rules" | "question";
  const toSave = useRef(new Set<Part>());
  const heldParts = useRef(new Set<Part>());
  const put = (part: Part) => {
    if (offerOpen.current) heldParts.current.add(part);
    else toSave.current.add(part);
  };
  /**
   * Saves of a question put back that went out of its editor before Keep
   * (Done, another question opened, the part hidden), by question: Keep sends
   * them, Discard drops them. The newest of a question replaces its older.
   */
  const deferred = useRef(new Map<string, () => void>());
  const answer = drafts?.answer;
  useEffect(() => {
    if (answer === "kept") {
      for (const part of heldParts.current) toSave.current.add(part);
      for (const send of deferred.current.values()) send();
    }
    if (answer !== "open") {
      heldParts.current.clear();
      deferred.current.clear();
    }
  }, [answer]);
  const savers = useRef(args);
  savers.current = args;
  useEffect(() => {
    if (toSave.current.size === 0) return;
    const parts = [...toSave.current];
    toSave.current.clear();
    for (const part of parts) {
      if (part === "details") savers.current.saveDetails();
      else if (part === "rules") savers.current.saveRules();
      else savers.current.saveQuestion();
    }
  });

  const serverDetails = useMemo<KeptQuizDetails | undefined>(
    () =>
      loaded && detailsLoaded && quiz
        ? {
            title: quiz.title,
            description: quiz.description ?? "",
            instructions: quiz.editableVersion?.instructions ?? "",
          }
        : undefined,
    [detailsLoaded, loaded, quiz],
  );
  const detailsKept = useKeptValue<KeptQuizDetails>({
    path: `quiz:${quizId}.details`,
    label: "Quiz details",
    value: args.details,
    server: serverDetails,
    apply: (value) => {
      args.applyDetails(value);
      put("details");
    },
    enabled: Boolean(quizId) && args.editsDetails,
  });

  const serverRules = useMemo(
    () =>
      loaded && rulesFrom && rulesFrom.quizId === quizId
        ? rulesOf(rulesFrom)
        : undefined,
    [loaded, quizId, rulesFrom],
  );
  const rulesKept = useKeptValue<KeptQuizRules>({
    path: `quiz:${quizId}.rules`,
    label: "Quiz rules",
    value: args.rules,
    server: serverRules,
    apply: (value) => {
      args.applyRules(value);
      put("rules");
    },
    enabled: Boolean(quizId) && args.editsSettings,
  });

  const openIndex = questions.findIndex((q) => q.id === openQuestionId);
  const openSaved = openIndex >= 0 ? questions[openIndex] : undefined;
  const serverQuestion = useMemo(
    () => (openSaved ? keptQuestionOf(openSaved) : undefined),
    [openSaved],
  );
  const questionKept = useKeptValue<KeptQuestion>({
    path: `quiz:${quizId}.question:${openQuestionId}`,
    label: `Question ${openIndex + 1}`,
    value: args.question,
    server: serverQuestion,
    apply: (value) => {
      args.applyQuestion(value);
      put("question");
    },
    enabled:
      Boolean(quizId && openQuestionId) &&
      !openQuestionId?.startsWith("temp-q-") &&
      args.editsQuestions,
  });

  // A question with kept work opens when the quiz loads. One whose
  // question is gone (deleted since) cannot be put back.
  const keptQuestions = useKeptRecords(`quiz:${quizId}.question:`);
  const openQuestion = args.openQuestion;
  useEffect(() => {
    if (!loaded || !quizId || openQuestionId || !args.editsQuestions) return;
    for (const record of keptQuestions) {
      const id = record.path.slice(`quiz:${quizId}.question:`.length);
      const found = questions.find((q) => q.id === id);
      // Saved since (or left behind by a question closed after its save):
      // nothing to put back.
      if (found && !sameValue(keptQuestionOf(found), record.value)) {
        openQuestion(found);
        return;
      }
      drafts?.forget([record]);
    }
  }, [
    args.editsQuestions,
    drafts,
    keptQuestions,
    loaded,
    openQuestion,
    openQuestionId,
    questions,
    quizId,
  ]);

  /**
   * A question's save answered after it was closed: what it kept is on
   * the server now, and nothing on screen will clear it.
   */
  const forgetQuestion = (questionId: string) => {
    if (!drafts || !quizId) return;
    forgetKept(
      drafts.keyOf(
        drafts.lessonId ?? NO_LESSON,
        `quiz:${quizId}.question:${questionId}`,
      ),
    );
  };

  /**
   * Runs a question's save now, or after Keep when that question was put
   * back and still waits (Done, blur, another question opened and the
   * rest all save through here). Put off by question, so the save stays
   * its own when another is opened; a newer save of it replaces the older.
   */
  const saveQuestionOrWait = (questionId: string, send: () => void) => {
    if (questionKept.held && questionId === openQuestionId) {
      deferred.current.set(questionId, send);
      return;
    }
    deferred.current.delete(questionId);
    send();
  };

  return {
    forgetQuestion,
    saveQuestionOrWait,
    /** Put back and waiting for Keep: a save of it goes out after Keep. */
    detailsHeld: detailsKept.held,
    rulesHeld: rulesKept.held,
  };
}
