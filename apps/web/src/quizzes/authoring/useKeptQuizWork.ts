import {
  DEFAULT_ANSWER_LIMITS,
  LEGACY_ANSWER_LIMITS,
  type Quiz,
  type QuizAnswerLimits,
  type QuizAssignment,
  type QuizQuestionCategory,
  type QuizQuestionType,
} from "@veolms/contracts";
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  forgetKept,
  NO_LESSON,
  sameValue,
  useEditorDrafts,
  useKeptRecords,
  useKeptValue,
  type KeptRecord,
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

export const isQuestion = (value: unknown): value is KeptQuestion =>
  typeof value === "object" && value !== null;

/**
 * A question as it reads, without ids: the first edit of a published quiz
 * copies every question and option under new ids.
 */
export const wordsOf = (question: KeptQuestion) => ({
  ...question,
  options: (question.options ?? []).map(({ text, isCorrect, feedback }) => ({
    text,
    isCorrect,
    feedback,
  })),
});

/**
 * The saved question a kept one (whose id is gone) was copied into: the only
 * one that reads exactly like what the kept question started from, or said
 * last. None when that is not one question, so deleted and copied are not
 * told apart.
 */
export function copyOf(
  record: KeptRecord,
  questions: readonly EditableQuestion[],
): EditableQuestion | undefined {
  const known = [record.base, record.value].filter(isQuestion).map(wordsOf);
  const same = questions.filter((question) =>
    known.some((words) => sameValue(words, wordsOf(keptQuestionOf(question)))),
  );
  return same.length === 1 ? same[0] : undefined;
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
  /** The quiz is not being fetched: its questions are not a stale cache's. */
  settled: boolean;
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
  enabled?: boolean;
}

/**
 * Keeps the quiz being edited on this computer from the first change until
 * its save is confirmed: its details, its rules, and the open question (see
 * `editing/drafts`). A question with kept work is opened again when the
 * quiz loads.
 */
export function useKeptQuizWork(args: UseKeptQuizWorkArgs) {
  const {
    quizId,
    quiz,
    settled,
    detailsLoaded,
    rulesFrom,
    openQuestionId,
    questions,
    enabled = true,
  } = args;
  const loaded = enabled && Boolean(quizId && quiz && quiz.id === quizId);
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
  const put = useCallback((part: Part) => {
    if (offerOpen.current) heldParts.current.add(part);
    else toSave.current.add(part);
  }, []);
  /**
   * Saves of a question put back that went out of its editor before Keep
   * (Done, another question opened, the part hidden), by question: Keep sends
   * them, Discard drops them. The newest of a question replaces its older.
   * `value` is what the question showed, so opening it again shows it again.
   */
  const deferred = useRef(
    new Map<string, { value: KeptQuestion; send: () => void }>(),
  );
  const answer = drafts?.answer;
  useEffect(() => {
    if (answer === "kept") {
      for (const part of heldParts.current) toSave.current.add(part);
      for (const { send } of deferred.current.values()) send();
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
    enabled: enabled && Boolean(quizId) && args.editsDetails,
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
    enabled: enabled && Boolean(quizId) && args.editsSettings,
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
      enabled &&
      Boolean(quizId && openQuestionId) &&
      !openQuestionId?.startsWith("temp-q-") &&
      args.editsQuestions,
  });

  // A question with kept work opens when the quiz loads. One whose id is
  // gone was deleted, or copied under new ids (the first edit of a published
  // quiz; a reload can come before the page hears of it): it is moved to its
  // copy when exactly one saved question reads exactly like it, and offered
  // there like any kept text (held until Keep or Discard). Otherwise it goes
  // to the "was deleted" line, kept until its owner discards it. Never
  // dropped on a guess.
  const keptQuestions = useKeptRecords(`quiz:${quizId}.question:`);
  const openQuestion = args.openQuestion;
  useEffect(() => {
    if (
      !enabled ||
      !loaded ||
      !quizId ||
      openQuestionId ||
      !args.editsQuestions ||
      !drafts
    )
      return;
    const prefix = `quiz:${quizId}.question:`;
    const unmatched: KeptRecord[] = [];
    for (const record of keptQuestions) {
      const id = record.path.slice(prefix.length);
      const found = questions.find((q) => q.id === id);
      if (found) {
        // Saved since (or left behind by a question closed after its save):
        // nothing to put back.
        if (sameValue(keptQuestionOf(found), record.value)) {
          drafts.forget([record]);
          continue;
        }
        openQuestion(found);
        return;
      }
      // A question not found in a cache that is still being fetched may
      // only be missing from the cache: wait, never set it aside on that.
      if (!settled) continue;
      const copy = copyOf(record, questions);
      // Never onto a question that has kept work of its own.
      if (
        !copy ||
        !isQuestion(record.value) ||
        keptQuestions.some((other) => other.path === `${prefix}${copy.id}`)
      ) {
        unmatched.push(record);
        continue;
      }
      const saved = keptQuestionOf(copy);
      if (sameValue(wordsOf(saved), wordsOf(record.value))) {
        // Already saved there: nothing is put on screen, so nothing is held.
        drafts.forget([record]);
        continue;
      }
      // What was typed goes to the copy's own slot, with the copy's option
      // ids; its editor puts it back and holds it for Keep or Discard.
      const intoCopy = (value: unknown): unknown => {
        if (!isQuestion(value) || !Array.isArray(value.options)) return value;
        return {
          ...value,
          options: value.options.map((option, index) => ({
            ...option,
            id: saved.options[index]?.id,
          })),
        };
      };
      drafts.moveKept(record, {
        path: `${prefix}${copy.id}`,
        label: `Question ${questions.indexOf(copy) + 1}`,
        value: intoCopy(record.value),
        base: intoCopy(record.base),
        trail: (record.trail ?? []).map(intoCopy),
      });
      openQuestion(copy);
      return;
    }
    // Not any saved question: offered as "was deleted", not as a restore.
    if (unmatched.length > 0) drafts.setAside(unmatched);
  }, [
    args.editsQuestions,
    drafts,
    enabled,
    keptQuestions,
    loaded,
    openQuestion,
    openQuestionId,
    questions,
    quizId,
    settled,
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
      // This is the question's save: Keep must not also save whatever is
      // open then, which may show the server's older text (see `deferred`).
      heldParts.current.delete("question");
      deferred.current.set(questionId, {
        value: savers.current.question,
        send,
      });
      return;
    }
    deferred.current.delete(questionId);
    send();
  };

  /** A question deleted: its waiting save must not go out on Keep. */
  const forgetDeletedQuestion = (questionId: string) => {
    deferred.current.delete(questionId);
    forgetQuestion(questionId);
  };

  /**
   * What a question put back showed when it was closed before Keep: opened
   * again, it shows that, not the server's older text.
   */
  const deferredQuestion = (questionId: string): KeptQuestion | undefined =>
    offerOpen.current ? deferred.current.get(questionId)?.value : undefined;

  /**
   * Questions with kept work still not on screen (another question is
   * open): they open one after another as it is closed, and Keep does not
   * put them back. Publishing now would leave their kept text out.
   */
  const questionsWait =
    enabled && Boolean(args.editsQuestions) && keptQuestions.length > 0;

  /** Kept work put back is not answered yet: publishing now would leave it out. */
  const waitsForKeep = () =>
    detailsKept.held ||
    rulesKept.held ||
    questionKept.held ||
    questionsWait ||
    // The ref is emptied in an effect after the answer: read the answer now.
    (offerOpen.current && deferred.current.size > 0);

  return {
    forgetQuestion,
    forgetDeletedQuestion,
    deferredQuestion,
    waitsForKeep,
    /** Kept, and the questions still to open are all that publishing waits for. */
    waitsForQuestions: questionsWait && drafts?.answer !== "open",
    saveQuestionOrWait,
    /** Put back and waiting for Keep: a save of it goes out after Keep. */
    detailsHeld: detailsKept.held,
    rulesHeld: rulesKept.held,
  };
}
