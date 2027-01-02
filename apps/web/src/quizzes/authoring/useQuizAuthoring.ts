import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_ANSWER_LIMITS,
  LEGACY_ANSWER_LIMITS,
  type AssignQuizRequest,
  type Quiz,
  type QuizAnswerLimits,
  type QuizAssignment,
  type QuizQuestionCategory,
  type QuizQuestionType,
  type RestoreQuizRequest,
} from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { sameValue } from "../../editing/drafts";
import { useHistoryValue, usePageHistory } from "../../editing/history";
import {
  EMPTY_NAME_MESSAGE,
  goesWithIt,
  type PendingDelete,
  type SaveOutcome,
  useChangeGroup,
  usePageSave,
  usePendingValue,
  usePendingValueMap,
} from "../../editing/save";
import { getApiError } from "../../lib/api-error";
import { quizKeys } from "../../services/quizzes/quizzes.keys";
import { quizzesService } from "../../services/quizzes/quizzes.service";
import {
  refreshQuizQuestions,
  useAddQuizQuestion,
  useAssignQuiz,
  useCreateQuizWithQuestions,
  useDeleteQuiz,
  useDeleteQuizAssignment,
  useDeleteQuizQuestion,
  usePublishQuiz,
  useRestoreQuiz,
  useRestoreQuizQuestion,
  useSetQuizStatus,
  useUpdateQuizAssignment,
  useUpdateQuiz,
  useUpdateQuizQuestion,
} from "../../services/quizzes/quizzes.mutations";
import {
  useCourseQuizAssignments,
  useMyQuizzes,
  useQuiz,
} from "../../services/quizzes/quizzes.queries";
import {
  useCourseEditor,
  useCourseOverview,
  useGetThingUses,
  useMyCourses,
  useUpdateLesson,
} from "../../services/courses";
import { lessonNotesKeys } from "../../services/lesson-notes";
import { type ThemedSelectOption } from "../../ThemedSelect";
import { type DescribedSelectOption } from "../../components/lesson-editor/DescribedSelect";
import { selectQuizAssignment } from "../quizAssignmentSelection";
import {
  browserDraftStorageKey,
  parseQuizBuilderBrowserDraft,
  quizQuestionProblem,
  rememberStartedQuiz,
  toCreateQuizQuestionRequest,
  type QuizBuilderBrowserDraft,
  type QuizBuilderQuestionDraft,
} from "../quizBuilderDraft";
import {
  accountScopedStorageKey,
  readAccountScopedItem,
} from "../../store/accountScopedStorage";
import { useAuthStore } from "../../store/auth.store";
import { useCapabilities } from "../../services/authorization";
import type { QuizAiResult } from "../../services/question-ai";
import { useQuizAiAvailable } from "../ai/QuizAiTools";
import {
  keptQuestionOf,
  type KeptQuestion,
  type KeptQuizDetails,
  type KeptQuizRules,
  useKeptQuizWork,
} from "./useKeptQuizWork";
import { useKeptQuestionCopies } from "./useKeptQuestionCopies";
import {
  optionsForNewQuestion,
  type OptionDraft,
  type EditableQuestion,
  type QuestionSaveExtra,
  type QuestionSave,
  type SavedQuestion,
  questionSavePayload,
  withEditableQuestions,
  initialOptions,
  quizErrorMessage,
  toDateTimeLocal,
} from "./quizAuthoringModel";
import { askFirst } from "../../shell/askFirst";

export interface QuizAuthoringProps {
  courseId?: string;
  lessonId?: string;
  lessonTitle?: string;
  initialQuizId?: string | null;
  /** Page mode: the builder has just made the lesson's quiz. */
  onQuizStarted?: (quizId: string) => void;
  onBack?: () => void;
  onQuizDeleted?: () => void;
  /** The page opens the quiz picked in "Active quiz" (its address names the
   * quiz); without it the builder changes quiz by itself. */
  onSelectQuiz?: (quizId: string) => void;
  /**
   * A quiz made for a lesson's notes (the notes' builder panel): it stays
   * on no lesson, so the course assignment card is left out.
   */
  forNote?: boolean;
  /**
   * Said in place of the lesson's Free Preview switch when the lesson sets
   * it somewhere else (the Edit lesson page's Content part), so the lesson
   * is not saved from two places at once.
   */
  lessonPreviewElsewhere?: string;
  /** The lesson's details version, sent with the Free Preview switch. */
  lessonDetailsVersion?: number;
  /** The details version the Free Preview switch's save came back with. */
  onLessonDetailsVersion?: (version: number) => void;
  /**
   * "part": the Edit lesson page's look (questions first, settings in a
   * panel). "classic" (the default) is the quiz builder's cards.
   */
  look?: "classic" | "part";
  /**
   * With the part look: under 640px draw the inside for a phone (the Edit
   * lesson page). Left off, the part look keeps its one layout.
   */
  phoneLayout?: boolean;
  /**
   * The part look's settings are drawn into this element (the "Quiz
   * settings" panel); none are drawn while it is null.
   */
  settingsContainer?: HTMLElement | null;
  /**
   * Whether the right-hand "Quiz settings" column is open (default true).
   * When false (closed or absent, as in NoteBuilderPanel), status and the
   * publish button move to the sheet's header instead.
   */
  settingsOpen?: boolean;
  /** The quiz as learners open it ("Preview"); left out when null. */
  previewHref?: string | null;
  /** After the quiz was published or its visibility changed. */
  onPublished?: () => void;
  /**
   * False while the builder is kept mounted but hidden (another quiz or
   * part is shown). On turning false, the open question is saved and
   * closed, so it opens again from the saved quiz, not this copy's values.
   */
  active?: boolean;
  /**
   * "page": Edit lesson page — edits wait for header Save and share pending
   * values across the Quiz part and the note's builder panel.
   * "self" (default): standalone Quiz builder auto-save behavior.
   */
  saveMode?: "page" | "self";
  /**
   * Page mode: a lesson with no quiz shows a blank one, and only makes it on
   * the server once this turns false (the person has touched it), so looking
   * at the Quiz part leaves no empty quiz behind.
   */
  deferNewQuiz?: boolean;
}

function rulesOfAssignment(a: QuizAssignment): KeptQuizRules {
  return {
    passPercentage: a.passPercentage,
    maxAttempts: a.maxAttempts,
    timeLimitMinutes: a.timeLimitSeconds ? a.timeLimitSeconds / 60 : 0,
    shuffleQuestions: a.shuffleQuestions,
    shuffleOptions: a.shuffleOptions,
    availableFrom: toDateTimeLocal(a.availableFrom),
    availableUntil: toDateTimeLocal(a.availableUntil),
    feedbackMode: a.feedbackMode,
    required: a.required,
  };
}

/** Every state, query, mutation, effect and handler of the quiz builder. */
export function useQuizAuthoring({
  courseId,
  lessonId,
  lessonTitle,
  initialQuizId = null,
  onQuizStarted,
  onBack,
  onQuizDeleted,
  onSelectQuiz,
  forNote = false,
  lessonPreviewElsewhere,
  lessonDetailsVersion,
  onLessonDetailsVersion,
  look = "classic",
  settingsContainer = null,
  settingsOpen = true,
  previewHref = null,
  onPublished,
  active = true,
  saveMode = "self",
  deferNewQuiz = false,
}: QuizAuthoringProps) {
  const isPageMode = saveMode === "page";
  const isEmbeddedAuthoring = Boolean(courseId && lessonId);
  const quizzes = useMyQuizzes();
  const myCourses = useMyCourses({
    enabled: !isEmbeddedAuthoring && !forNote,
  });
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [selectedLessonId, setSelectedLessonId] = useState<string>("");

  const effectiveCourseId = courseId || selectedCourseId || null;
  const effectiveLessonId = lessonId || selectedLessonId || null;

  const courseEditor = useCourseEditor(effectiveCourseId);
  const courseOverview = useCourseOverview(effectiveCourseId, {
    enabled: Boolean(effectiveCourseId && !courseEditor.data),
  });
  const updateLessonMutation = useUpdateLesson();
  const currentLesson = useMemo(() => {
    if (!effectiveLessonId || !courseEditor.data?.sections) return null;
    for (const section of courseEditor.data.sections) {
      const found = section.lessons?.find((l) => l.id === effectiveLessonId);
      if (found) return found;
    }
    return null;
  }, [courseEditor.data, effectiveLessonId]);
  const assignments = useCourseQuizAssignments(effectiveCourseId);
  const [quizId, setQuizId] = useState<string | null>(initialQuizId);
  const lastLoadedQuizIdRef = useRef<string | null>(null);
  const [quizTitle, setQuizTitle] = useState(lessonTitle ?? "");
  const startingTitleRef = useRef(lessonTitle ?? "");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [draftQuestions, setDraftQuestions] = useState<
    QuizBuilderQuestionDraft[]
  >([]);
  // The unsaved quiz is kept in this browser under the author's account. It
  // used to be one entry for the whole browser, so the next account to open
  // the builder on a shared browser was handed the previous one's quiz.
  const draftAccountId = useAuthStore((state) => state.user?.id) ?? null;
  const unscopedDraftStorageKey = useMemo(
    () => browserDraftStorageKey({ courseId, lessonId }),
    [courseId, lessonId],
  );
  const draftStorageKey = useMemo(
    () =>
      draftAccountId
        ? accountScopedStorageKey(draftAccountId, unscopedDraftStorageKey)
        : null,
    [draftAccountId, unscopedDraftStorageKey],
  );
  const browserDraftHydratedRef = useRef(Boolean(initialQuizId));
  const [prompt, setPrompt] = useState("");
  const [questionType, setQuestionType] =
    useState<QuizQuestionType>("single_choice");
  const [points, setPoints] = useState(1);
  const [pointsInput, setPointsInput] = useState("1");
  const [importance, setImportance] = useState<number | null>(null);
  const [category, setCategory] = useState<QuizQuestionCategory | null>(null);
  // A short answer's limits. An old question with none opens showing the
  // legacy 0/2000 (see editQuestion), which are stored as they are the next
  // time it is saved.
  const [answerLimits, setAnswerLimits] = useState<QuizAnswerLimits>(
    DEFAULT_ANSWER_LIMITS,
  );
  // The two limit fields as typed, so a field can be empty for a moment.
  const [answerLimitsInput, setAnswerLimitsInput] = useState({
    minLength: String(DEFAULT_ANSWER_LIMITS.minLength),
    maxLength: String(DEFAULT_ANSWER_LIMITS.maxLength),
  });
  const [options, setOptions] = useState<OptionDraft[]>(initialOptions);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(
    null,
  );
  const editingQuestionIdRef = useRef(editingQuestionId);
  editingQuestionIdRef.current = editingQuestionId;
  // Edits typed onto an optimistic `temp-q-*` question before its server POST
  // settles, so `addQuestion.onSuccess` promotes them onto the real id.
  const tempQuestionEditsRef = useRef<Map<string, KeptQuestion>>(new Map());
  // Those edits once the question has its real id, waiting for the render
  // that knows it (the page's store takes a value only for a question it
  // has seen). Option ids are the server's.
  const arrivedQuestionEditsRef = useRef<Map<string, KeptQuestion>>(new Map());
  // Kept stable across ID swaps (temp-q-* -> real id, or published -> cloned
  // draft id on first edit) so the open question stays mounted with its cursor.
  const [editingStableKey, setEditingStableKey] = useState<string | null>(null);
  const [explanation, setExplanation] = useState("");
  const [passPercentage, setPassPercentage] = useState(70);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(0);
  // A new quiz starts with the questions shuffled too.
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  // A lesson with no quiz yet starts with the options shuffled.
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [availableFrom, setAvailableFrom] = useState("");
  const [availableUntil, setAvailableUntil] = useState("");
  const [assignmentVersionId, setAssignmentVersionId] = useState<string | null>(
    null,
  );
  const [feedbackMode, setFeedbackMode] = useState<
    "after_submit" | "after_attempt" | "never"
  >("after_submit");
  const [required, setRequired] = useState(true);
  // The quiz's details and rules are in the fields (for kept work).
  const [detailsLoadedFor, setDetailsLoadedFor] = useState<string | null>(null);
  const [rulesLoadedFrom, setRulesLoadedFrom] = useState<QuizAssignment | null>(
    null,
  );

  // Auto-save states
  const [detailsSaveStatus, setDetailsSaveStatus] = useState<
    "saving" | "saved" | "failed" | null
  >(null);
  const detailsTimerRef = useRef<number | null>(null);
  const lastSavedDetailsRef = useRef<{
    title: string;
    description: string;
    instructions: string;
  }>({ title: "", description: "", instructions: "" });

  const [assignmentSaveStatus, setAssignmentSaveStatus] = useState<
    "saving" | "saved" | "failed" | null
  >(null);
  const assignmentTimerRef = useRef<number | null>(null);

  const [createSaveStatus, setCreateSaveStatus] = useState<
    "saving" | "saved" | "failed" | null
  >(null);

  const [questionSaveStatus, setQuestionSaveStatus] = useState<
    "saving" | "saved" | "failed" | null
  >(null);
  // Why Save changes / Publish changes did nothing: a question's save failed,
  // or someone else changed whether the quiz is shown.
  const [publishNotice, setPublishNotice] = useState<
    "failed-save" | "status-changed" | "question-gone" | null
  >(null);
  const publishingNowRef = useRef(false);
  // The same, for the buttons: busy while the quiz's status is being asked for.
  const [asksStatus, setAsksStatus] = useState(false);
  /** What the quiz showed when the author pressed Save/Publish changes: the choice they made. */
  const statusAtClickRef = useRef<{
    quizId: string;
    status: string | undefined;
  } | null>(null);
  const questionDebounceRef = useRef<number | null>(null);
  const pendingSaveAfterCreateRef = useRef(false);
  // "Publish changes" in two steps, so that what is published is what is on
  // screen: first the question being edited is saved, then the quiz is
  // published. Null when no publish is under way.
  const [publishStep, setPublishStep] = useState<"save" | "publish" | null>(
    null,
  );
  // Why a save or publish was held back before it reached the server: the
  // number of the unfinished question and what it still needs.
  const [unfinishedQuestion, setUnfinishedQuestion] = useState<{
    number: number;
    problem: string;
  } | null>(null);
  // A publish or assignment write was held back because kept work put back
  // still waits for Keep or Discard.
  const [keptWaits, setKeptWaits] = useState(false);

  const create = useCreateQuizWithQuestions();
  const addQuestion = useAddQuizQuestion();
  const updateQuestion = useUpdateQuizQuestion();
  // Question saves go out one at a time. One made while another is on its
  // way waits here, the newest per question, and goes out when that one
  // settles. It used to be dropped, and the earlier save then said "Saved"
  // while the server still held the older value.
  const questionSaveInFlightRef = useRef(false);
  const queuedQuestionSavesRef = useRef(new Map<string, QuestionSave>());
  // The open question's values as it was opened, then as last sent: a save
  // with these same values is not sent again.
  const sentQuestionRef = useRef<{ questionId: string; key: string } | null>(
    null,
  );
  // Counts each time the saves run out, so the publish steps below look again.
  const [questionSavesSettled, setQuestionSavesSettled] = useState(0);
  const sendQuestionSaveRef = useRef<(save: QuestionSave) => void>(() => {});
  /**
   * The saves that failed, one per question, so "Retry saving" resends each
   * even when another question is open by then, and Publish waits for all of
   * them. Only the open quiz's entries count (see `hasFailedSave`).
   */
  const failedQuestionSavesRef = useRef(new Map<string, QuestionSave>());
  const hasFailedSave = (forQuizId: string | null) =>
    [...failedQuestionSavesRef.current.values()].some(
      (failed) => failed.quizId === forQuizId,
    );
  /** Resent saves: their answers must not clear what the author kept since. */
  const resentQuestionSavesRef = useRef(new Set<QuestionSave>());
  const currentQuizIdRef = useRef(quizId);
  currentQuizIdRef.current = quizId;
  /** Questions deleted here: a save of theirs answering late is ignored. */
  const deletedQuestionIdsRef = useRef<Set<string>>(new Set());
  /** Set below, where the kept work is wired (it needs the open question). */
  const keptWorkRef = useRef<ReturnType<typeof useKeptQuizWork> | null>(null);
  sendQuestionSaveRef.current = (save) => {
    questionSaveInFlightRef.current = true;
    if (updateQuestion.error) {
      updateQuestion.reset();
    }
    const prevQuestions =
      qc.getQueryData<Quiz>(quizKeys.detail(save.quizId))?.editableVersion
        ?.questions ?? [];
    const prevIndex = prevQuestions.findIndex((q) => q.id === save.questionId);
    setQuestionSaveStatus("saving");
    updateQuestion.mutate(save, {
      onSuccess: (updatedQuiz) => {
        failedQuestionSavesRef.current.delete(save.questionId);
        // Closed before its save answered: its kept copy is saved now.
        if (
          editingQuestionIdRef.current !== save.questionId &&
          !queuedQuestionSavesRef.current.has(save.questionId) &&
          !resentQuestionSavesRef.current.has(save)
        )
          keptWorkRef.current?.forgetQuestion(save.questionId);
        // When the first edit on a published quiz clones it into a draft,
        // the server gives every question a new id. Remap the open id to
        // its clone so the question stays open in edit mode.
        const nextQuestions = updatedQuiz.editableVersion?.questions ?? [];
        if (
          prevIndex >= 0 &&
          !nextQuestions.some((q) => q.id === save.questionId)
        ) {
          const cloned = nextQuestions[prevIndex];
          if (cloned) {
            if (editingQuestionIdRef.current === save.questionId) {
              editingQuestionIdRef.current = cloned.id;
              setEditingQuestionId(cloned.id);
              // Its kept work follows to the copy's own key; the old one
              // would be left behind with an id that is gone.
              keptWorkRef.current?.forgetQuestion(save.questionId);
            }
            if (sentQuestionRef.current?.questionId === save.questionId) {
              sentQuestionRef.current = {
                questionId: cloned.id,
                key: sentQuestionRef.current.key,
              };
            }
            const queued = queuedQuestionSavesRef.current.get(save.questionId);
            if (queued) {
              queuedQuestionSavesRef.current.delete(save.questionId);
              queuedQuestionSavesRef.current.set(cloned.id, {
                ...queued,
                questionId: cloned.id,
              });
            }
          }
        }
        // (A failed save keeps the id it was sent with: the server finds
        // the copy of a question it cloned from that id, by itself.)
        if (queuedQuestionSavesRef.current.size > 0) return;
        if (hasFailedSave(save.quizId)) {
          setQuestionSaveStatus("failed");
          return;
        }
        setQuestionSaveStatus("saved");
        setTimeout(() => {
          setQuestionSaveStatus((curr) => (curr === "saved" ? null : curr));
        }, 1500);
      },
      onError: (error) => {
        // A save of another quiz answering late: nothing of it belongs here.
        if (save.quizId !== currentQuizIdRef.current) return;
        if (deletedQuestionIdsRef.current.has(save.questionId)) {
          // Nothing of it is left to show or to hold up Save changes, unless
          // another question's save is still failed: that one stays
          // retryable and keeps blocking Save changes.
          const otherFailed = hasFailedSave(save.quizId);
          if (!otherFailed) updateQuestion.reset();
          setQuestionSaveStatus((curr) =>
            curr === "saving" ? (otherFailed ? "failed" : null) : curr,
          );
          return;
        }
        if ((error as { code?: unknown }).code === "QUESTION_NOT_FOUND") {
          // Someone else deleted the question: there is nothing to retry, and
          // its failed save must not hold up Save changes.
          deletedQuestionIdsRef.current.add(save.questionId);
          queuedQuestionSavesRef.current.delete(save.questionId);
          failedQuestionSavesRef.current.delete(save.questionId);
          // (Another question's failed save still blocks Save changes by its
          // own entry, so the error shown for this one can go.)
          updateQuestion.reset();
          setQuestionSaveStatus(hasFailedSave(save.quizId) ? "failed" : null);
          setPublishNotice("question-gone");
          void qc.invalidateQueries({ queryKey: quizKeys.detail(save.quizId) });
          return;
        }
        failedQuestionSavesRef.current.set(save.questionId, save);
        setQuestionSaveStatus("failed");
        // Not saved: the same values may be sent again.
        if (sentQuestionRef.current?.questionId === save.questionId)
          sentQuestionRef.current = null;
      },
      onSettled: () => {
        questionSaveInFlightRef.current = false;
        resentQuestionSavesRef.current.delete(save);
        const next = queuedQuestionSavesRef.current.values().next().value;
        if (next) {
          queuedQuestionSavesRef.current.delete(next.questionId);
          sendQuestionSaveRef.current(next);
          return;
        }
        setQuestionSavesSettled((count) => count + 1);
      },
    });
  };
  const deleteQuestion = useDeleteQuizQuestion();
  const publish = usePublishQuiz();
  const setQuizStatus = useSetQuizStatus();
  const assign = useAssignQuiz();
  const updateAssignment = useUpdateQuizAssignment();
  const updateQuiz = useUpdateQuiz();
  const qc = useQueryClient();
  const aiAvailable = useQuizAiAvailable();
  // Several part-look quizzes stay mounted at once on the Edit lesson
  // page: their dialogs' ids are made their own.
  const modalInstanceId = useId();
  const modalIdSuffix = look === "part" ? `-${modalInstanceId}` : "";
  /** Bumped when AI rewrites the open question: its text fields reload. */
  const [aiRevision, setAiRevision] = useState(0);
  const hasExplicitlyDeletedOrDetachedRef = useRef(false);
  const deleteQuizMutation = useDeleteQuiz();
  const deleteAssignmentMutation = useDeleteQuizAssignment();
  const restoreQuizMutation = useRestoreQuiz();
  const restoreQuestionMutation = useRestoreQuizQuestion();
  const getThingUses = useGetThingUses(effectiveCourseId ?? "");
  const {
    askDelete,
    queueDelete,
    cancelDelete,
    save: savePage,
    queueRename,
    queuedDeletes,
  } = usePageSave();
  const { pushAdd, pushPendingDelete, finalize } = usePageHistory();
  const [queuedDeletedQuestionIdsHere, setQueuedDeletedQuestionIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const queuedDeletedRef = useRef<Set<string>>(new Set());
  const questionIdRemapRef = useRef<Map<string, string>>(new Map());
  const [queuedQuizDeleteHere, setQueuedQuizDelete] = useState(false);
  const [queuedDetachHere, setQueuedDetach] = useState(false);
  const creatingNewQuizRef = useRef(false);
  // "New quiz" could not make its quiz: said, so typing never goes nowhere.
  const [newQuizError, setNewQuizError] = useState<unknown>(null);
  const assignmentsSnapshotRef = useRef<unknown>(undefined);
  const [showDeleteConfirm, setShowDeleteConfirmState] = useState(false);
  const [showDetachConfirm, setShowDetachConfirmState] = useState(false);
  // An old refusal must not show when a dialog opens again.
  const setShowDeleteConfirm = (open: boolean) => {
    if (open) {
      deleteQuizMutation.reset();
      // The count is fetched fresh, and again if the first try failed.
      if (quizId)
        void qc.invalidateQueries({ queryKey: quizKeys.detail(quizId) });
    }
    setShowDeleteConfirmState(open);
  };
  const setShowDetachConfirm = (open: boolean) => {
    if (open) {
      deleteAssignmentMutation.reset();
      if (quizId)
        void qc.invalidateQueries({ queryKey: quizKeys.detail(quizId) });
    }
    setShowDetachConfirmState(open);
  };
  const quiz = useQuiz(quizId);
  // Null until the quiz has said how many learners took it (still loading,
  // or the request failed): the dialogs must not read that as "nobody".
  const learnerAttemptCount: number | null = quizId
    ? (quiz.data?.learnerAttemptCount ?? null)
    : 0;
  // Shown after a take-off, in the staff's own toast.
  const [takenOffNotice, setTakenOffNotice] = useState(false);
  // Each action shows only to whoever may take it. The quiz routes take
  // these through any role (the services keep authors to their own); a
  // draft's questions and details go out with it when it is created.
  const { can, canOnCourse } = useCapabilities();
  const createsQuizzes = can("quiz.create");
  const editsSettings = can("quiz.settings.update");
  const publishesQuizzes = can("quiz.publish");
  const deletesQuizzes = can("quiz.delete");
  const editsQuestions = quizId ? can("quiz.questions.manage") : createsQuizzes;
  const editsDetails = quizId ? editsSettings : createsQuizzes;
  // The lesson's own Free Preview switch is publishing: everyone may watch.
  const editsLessonPreview = canOnCourse(
    "lesson.publish",
    courseEditor.data?.course,
  );
  const assignment = useMemo(() => {
    return selectQuizAssignment({
      assignments: [
        ...(assignments.data ?? []),
        ...(quiz.data?.assignments ?? []),
      ],
      activeQuizId: quizId,
      targetCourseId: effectiveCourseId,
      targetLessonId: effectiveLessonId,
      allowEmbeddedInitialResolution:
        Boolean(courseId && lessonId) &&
        !hasExplicitlyDeletedOrDetachedRef.current,
    });
  }, [
    assignments.data,
    effectiveLessonId,
    effectiveCourseId,
    quiz.data?.assignments,
    quizId,
    courseId,
    lessonId,
  ]);
  // Deletes waiting for Save, from this editor or another of the same quiz
  // (the Quiz part and a note's panel): the page's list is the one truth.
  const queuedQuizDelete =
    queuedQuizDeleteHere ||
    (quizId !== null && queuedDeletes.has(`quiz:${quizId}`));
  const queuedDetach =
    queuedDetachHere ||
    (assignment !== null &&
      assignment !== undefined &&
      queuedDeletes.has(`quiz-detach:${assignment.id}`));
  const queuedDeletedQuestionIds = useMemo<ReadonlySet<string>>(() => {
    const prefix = `quiz-question:${quizId ?? ""}:`;
    const ids = new Set(queuedDeletedQuestionIdsHere);
    for (const key of queuedDeletes) {
      if (quizId && key.startsWith(prefix)) ids.add(key.slice(prefix.length));
    }
    return ids;
  }, [queuedDeletedQuestionIdsHere, queuedDeletes, quizId]);
  const queuedQuestionIdsRef = useRef(queuedDeletedQuestionIds);
  queuedQuestionIdsRef.current = queuedDeletedQuestionIds;
  /** Waiting for deletion, by its id now or the id it had before a copy. */
  const isQuestionQueued = useCallback((id: string) => {
    if (queuedDeletedRef.current.has(id)) return true;
    for (const [before, after] of questionIdRemapRef.current) {
      if (after === id && queuedQuestionIdsRef.current.has(before)) return true;
    }
    return queuedQuestionIdsRef.current.has(id);
  }, []);

  // The draft, or the newest version when nothing is in draft: the server
  // sends questions for this version only.
  const version = quiz.data?.editableVersion ?? undefined;

  useEffect(() => {
    if (isPageMode || initialQuizId) return;

    browserDraftHydratedRef.current = true;
    let savedDraft: QuizBuilderBrowserDraft | null = null;
    try {
      // A draft saved before drafts were per account is taken over by the
      // first account to open this builder (see readAccountScopedItem).
      savedDraft = draftAccountId
        ? parseQuizBuilderBrowserDraft(
            readAccountScopedItem(
              window.localStorage,
              draftAccountId,
              unscopedDraftStorageKey,
            ),
          )
        : null;
    } catch {
      // The in-memory editor remains usable when browser storage is unavailable.
    }
    if (!savedDraft) return;

    setQuizTitle(savedDraft.title || lessonTitle || "");
    setDescription(savedDraft.description);
    setInstructions(savedDraft.instructions);
    setDraftQuestions(savedDraft.questions);
    setRequired(savedDraft.assignment.required);
    setPassPercentage(savedDraft.assignment.passPercentage);
    setMaxAttempts(savedDraft.assignment.maxAttempts);
    setTimeLimitMinutes(savedDraft.assignment.timeLimitMinutes);
    setShuffleQuestions(savedDraft.assignment.shuffleQuestions);
    setShuffleOptions(savedDraft.assignment.shuffleOptions);
    setAvailableFrom(savedDraft.assignment.availableFrom);
    setAvailableUntil(savedDraft.assignment.availableUntil);
    setFeedbackMode(savedDraft.assignment.feedbackMode);
  }, [
    draftAccountId,
    initialQuizId,
    isPageMode,
    lessonTitle,
    unscopedDraftStorageKey,
  ]);

  useEffect(() => {
    if (
      isPageMode ||
      !browserDraftHydratedRef.current ||
      quizId ||
      !draftStorageKey
    )
      return;

    const draft: QuizBuilderBrowserDraft = {
      title: quizTitle,
      description,
      instructions,
      questions: draftQuestions,
      assignment: {
        required,
        passPercentage,
        maxAttempts,
        timeLimitMinutes,
        shuffleQuestions,
        shuffleOptions,
        availableFrom,
        availableUntil,
        feedbackMode,
      },
    };
    // Nothing written yet: no draft is kept (and a kept one, emptied by the
    // author, goes), so a lesson only looked at leaves nothing behind.
    const untouched =
      !draftQuestions.length &&
      !description &&
      !instructions &&
      quizTitle === startingTitleRef.current &&
      required &&
      passPercentage === 70 &&
      maxAttempts === 1 &&
      timeLimitMinutes === 0 &&
      shuffleQuestions &&
      shuffleOptions &&
      !availableFrom &&
      !availableUntil &&
      feedbackMode === "after_submit";
    try {
      if (untouched) window.localStorage.removeItem(draftStorageKey);
      else window.localStorage.setItem(draftStorageKey, JSON.stringify(draft));
    } catch {
      // The in-memory editor remains the source of truth for this session.
    }
  }, [
    isPageMode,
    description,
    draftQuestions,
    draftStorageKey,
    feedbackMode,
    instructions,
    maxAttempts,
    passPercentage,
    required,
    shuffleOptions,
    shuffleQuestions,
    timeLimitMinutes,
    availableFrom,
    availableUntil,
    quizId,
    quizTitle,
  ]);

  // "New quiz" in page mode creates an empty draft quiz on the server at once
  // so every edit lives under a real quiz id (undo removes the added quiz).
  useEffect(() => {
    if (
      !isPageMode ||
      !active ||
      initialQuizId ||
      quizId ||
      !courseId ||
      !lessonId ||
      hasExplicitlyDeletedOrDetachedRef.current ||
      assignments.isPending ||
      creatingNewQuizRef.current
    ) {
      return;
    }
    const existing = (assignments.data ?? []).find(
      (item) => item.lessonId === lessonId && item.courseId === courseId,
    );
    if (existing) {
      setQuizId(existing.quizId);
      return;
    }
    if (deferNewQuiz) return;
    creatingNewQuizRef.current = true;
    setNewQuizError(null);
    const title = lessonTitle?.trim() || "Untitled quiz";
    void quizzesService
      .create({ title })
      .then((created) => {
        if (draftAccountId)
          rememberStartedQuiz(draftAccountId, created.id, lessonId);
        qc.setQueryData(quizKeys.detail(created.id), created);
        void qc.invalidateQueries({ queryKey: quizKeys.mine() });
        lastLoadedQuizIdRef.current = created.id;
        setQuizId(created.id);
        onQuizStarted?.(created.id);
        setQuizTitle(created.title);
        setDetailsLoadedFor(created.id);
        lastSavedDetailsRef.current = {
          title: created.title,
          description: "",
          instructions: "",
        };
        pushAdd({
          label: `Quiz '${created.title}'`,
          part: "quiz",
          thing: `quiz:${created.id}`,
          // Undo still works after this editor is gone (another lesson).
          action: { kind: "quiz.add", ids: { quizId: created.id } },
          remove: async () => {
            try {
              await quizzesService.deleteQuiz(created.id);
              hasExplicitlyDeletedOrDetachedRef.current = true;
              setQuizId(null);
              qc.removeQueries({ queryKey: quizKeys.detail(created.id) });
              onQuizDeleted?.();
              return { ok: true };
            } catch (error) {
              return {
                ok: false,
                reason: quizErrorMessage(error) ?? "Couldn't remove the quiz.",
              };
            }
          },
          restore: async () => {
            try {
              await quizzesService.restoreQuiz(created.id, { assignments: [] });
              hasExplicitlyDeletedOrDetachedRef.current = false;
              setQuizId(created.id);
              await qc.invalidateQueries({
                queryKey: quizKeys.detail(created.id),
              });
              return { ok: true };
            } catch (error) {
              return {
                ok: false,
                reason:
                  quizErrorMessage(error) ?? "Couldn't bring back the quiz.",
              };
            }
          },
        });
      })
      .catch((error: unknown) => {
        setNewQuizError(error);
      })
      .finally(() => {
        creatingNewQuizRef.current = false;
      });
  }, [
    active,
    assignments.data,
    assignments.isPending,
    courseId,
    deferNewQuiz,
    draftAccountId,
    initialQuizId,
    isPageMode,
    lessonId,
    lessonTitle,
    onQuizDeleted,
    onQuizStarted,
    pushAdd,
    qc,
    quizId,
  ]);

  useEffect(() => {
    if (!assignment || hasExplicitlyDeletedOrDetachedRef.current) return;

    // Only the embedded course-editor flow is allowed to discover a quiz from
    // an assignment. In standalone authoring, changing the target course is
    // not a request to switch the quiz currently being edited.
    if (!quizId) {
      if (
        courseId &&
        lessonId &&
        assignment.courseId === courseId &&
        assignment.lessonId === lessonId
      ) {
        setQuizId(assignment.quizId);
      }
      return;
    }
    if (assignment.quizId !== quizId) return;

    setAssignmentVersionId(assignment.quizVersionId);
    setRequired(assignment.required);
    setPassPercentage(assignment.passPercentage);
    setMaxAttempts(assignment.maxAttempts);
    setTimeLimitMinutes(
      assignment.timeLimitSeconds ? assignment.timeLimitSeconds / 60 : 0,
    );
    setShuffleQuestions(assignment.shuffleQuestions);
    setShuffleOptions(assignment.shuffleOptions);
    setAvailableFrom(toDateTimeLocal(assignment.availableFrom));
    setAvailableUntil(toDateTimeLocal(assignment.availableUntil));
    setFeedbackMode(assignment.feedbackMode);
    setRulesLoadedFrom(assignment);
  }, [assignment, courseId, lessonId, quizId]);

  useEffect(() => {
    if (!quiz.data || quiz.data.id !== quizId) return;

    if (lastLoadedQuizIdRef.current !== quizId) {
      lastLoadedQuizIdRef.current = quizId;
      setQuizTitle(quiz.data.title);
      setDescription(quiz.data.description ?? "");
      const instr = quiz.data.editableVersion?.instructions ?? "";
      setInstructions(instr);
      lastSavedDetailsRef.current = {
        title: quiz.data.title,
        description: quiz.data.description ?? "",
        instructions: instr,
      };
      setDetailsLoadedFor(quizId);

      if (
        !courseId &&
        quiz.data.assignments &&
        quiz.data.assignments.length > 0
      ) {
        const primaryAssignment = quiz.data.assignments[0];
        if (primaryAssignment) {
          setSelectedCourseId((prev) => prev || primaryAssignment.courseId);
          setSelectedLessonId((prev) => prev || primaryAssignment.lessonId);
        }
      }
    }
  }, [quiz.data, quizId, courseId]);

  const resetEditor = () => {
    setPrompt("");
    setQuestionType("single_choice");
    setPoints(1);
    setImportance(null);
    setCategory(null);
    setAnswerLimits(DEFAULT_ANSWER_LIMITS);
    setAnswerLimitsInput({
      minLength: String(DEFAULT_ANSWER_LIMITS.minLength),
      maxLength: String(DEFAULT_ANSWER_LIMITS.maxLength),
    });
    setExplanation("");
    setOptions(initialOptions());
    setEditingQuestionId(null);
  };

  const handleResetAfterDelete = useCallback(() => {
    hasExplicitlyDeletedOrDetachedRef.current = true;
    if (detailsTimerRef.current) {
      window.clearTimeout(detailsTimerRef.current);
      detailsTimerRef.current = null;
    }
    if (assignmentTimerRef.current) {
      window.clearTimeout(assignmentTimerRef.current);
      assignmentTimerRef.current = null;
    }
    resetEditor();
    setDraftQuestions([]);
    try {
      if (draftStorageKey) {
        window.localStorage.removeItem(draftStorageKey);
      }
    } catch {
      // Nothing to clear when browser storage is unavailable.
    }
    lastLoadedQuizIdRef.current = null;
    setQuizId(null);
    setQuizTitle(lessonTitle ?? "");
    setDescription("");
    setInstructions("");
    setAssignmentVersionId(null);
    setDetailsSaveStatus(null);
    setCreateSaveStatus(null);
    setAssignmentSaveStatus(null);
    setShowDeleteConfirmState(false);
    setShowDetachConfirmState(false);
    lastSavedDetailsRef.current = {
      title: lessonTitle ?? "",
      description: "",
      instructions: "",
    };
    if (courseId) {
      qc.setQueryData(quizKeys.courseAssignments(courseId), (old: unknown) => {
        if (!old) return old;
        if (Array.isArray(old)) {
          return old.filter(
            (a: { lessonId?: string }) => a.lessonId !== lessonId,
          );
        }
        if (
          typeof old === "object" &&
          old !== null &&
          "assignments" in old &&
          Array.isArray((old as { assignments: unknown[] }).assignments)
        ) {
          return {
            ...(old as object),
            assignments: (
              old as { assignments: { lessonId?: string }[] }
            ).assignments.filter((a) => a.lessonId !== lessonId),
          };
        }
        return old;
      });
    }
    onQuizDeleted?.();
    onBack?.();
  }, [
    draftStorageKey,
    lessonTitle,
    onBack,
    onQuizDeleted,
    courseId,
    lessonId,
    qc,
  ]);

  const handleDeleteQuiz = () => {
    if (!quizId || deleteQuizMutation.isPending) return;
    deleteQuizMutation.mutate(quizId, {
      onSuccess: () => {
        handleResetAfterDelete();
      },
    });
  };

  const handleDetachAssignment = () => {
    if (!assignment || deleteAssignmentMutation.isPending) return;
    deleteAssignmentMutation.mutate(assignment.id, {
      onSuccess: () => {
        setShowDetachConfirmState(false);
        setTakenOffNotice(true);
        setAssignmentVersionId(null);
        if (courseId && lessonId) {
          handleResetAfterDelete();
        }
      },
    });
  };
  const assignmentPayload = useCallback(
    (): Omit<AssignQuizRequest, "quizVersionId"> => ({
      required,
      passPercentage,
      maxAttempts,
      timeLimitSeconds:
        timeLimitMinutes > 0 ? Math.round(timeLimitMinutes * 60) : null,
      shuffleQuestions,
      shuffleOptions,
      feedbackMode,
      availableFrom: availableFrom ? new Date(availableFrom) : null,
      availableUntil: availableUntil ? new Date(availableUntil) : null,
    }),
    [
      required,
      passPercentage,
      maxAttempts,
      timeLimitMinutes,
      shuffleQuestions,
      shuffleOptions,
      feedbackMode,
      availableFrom,
      availableUntil,
    ],
  );

  // `editQuestion` is declared further down; the save path reaches it
  // through this ref to open the question that is holding a save back.
  const openQuestionForEditingRef = useRef<
    ((question: EditableQuestion) => void) | null
  >(null);

  const persistBrowserDraft = useCallback(
    (onSaved?: (newQuiz: NonNullable<typeof quiz.data>) => void) => {
      if (quizId || create.isPending) return;

      const title = quizTitle.trim() || lessonTitle?.trim();
      if (!title) return;

      const questions = draftQuestions.map((question) =>
        question.id === editingQuestionId
          ? {
              ...question,
              questionType,
              prompt,
              points,
              explanation,
              options,
              importance,
              category,
              answerLimits,
            }
          : question,
      );
      setDraftQuestions(questions);

      // An unfinished question is not sent. The server would refuse the
      // whole quiz for it, in words that name neither question nor field.
      const unfinishedAt = questions.findIndex((question) =>
        quizQuestionProblem(question),
      );
      if (unfinishedAt >= 0) {
        const unfinished = questions[unfinishedAt]!;
        setUnfinishedQuestion({
          number: unfinishedAt + 1,
          problem: quizQuestionProblem(unfinished)!,
        });
        if (unfinished.id !== editingQuestionId) {
          openQuestionForEditingRef.current?.(unfinished);
        }
        return;
      }
      setUnfinishedQuestion(null);
      setCreateSaveStatus("saving");

      create.mutate(
        {
          title,
          description: description.trim() || null,
          instructions: instructions.trim() || null,
          questions: questions.map((question, position) =>
            toCreateQuizQuestionRequest(question, position),
          ),
        },
        {
          onSuccess: (next) => {
            setCreateSaveStatus("saved");
            setDetailsSaveStatus("saved");
            try {
              if (draftStorageKey) {
                window.localStorage.removeItem(draftStorageKey);
              }
            } catch {
              // Nothing to clear when browser storage is unavailable.
            }
            setDraftQuestions([]);
            lastLoadedQuizIdRef.current = next.id;
            setQuizId(next.id);
            lastSavedDetailsRef.current = {
              title,
              description: description.trim(),
              instructions: instructions.trim(),
            };
            setTimeout(() => {
              setCreateSaveStatus((curr) => (curr === "saved" ? null : curr));
              setDetailsSaveStatus((curr) => (curr === "saved" ? null : curr));
            }, 2000);
            onSaved?.(next);
          },
          onError: () => {
            setCreateSaveStatus("failed");
          },
        },
      );
    },
    [
      answerLimits,
      create,
      description,
      draftQuestions,
      draftStorageKey,
      editingQuestionId,
      explanation,
      importance,
      category,
      instructions,
      lessonTitle,
      options,
      points,
      prompt,
      questionType,
      quizId,
      quizTitle,
      quiz,
    ],
  );

  // Pending shared values and tab-wide history (page mode only).
  const thingKey =
    isPageMode && quizId ? (`quiz:${quizId}` as const) : undefined;
  const loadedDetailsServer = useMemo<KeptQuizDetails | undefined>(
    () =>
      isPageMode && quizId && detailsLoadedFor === quizId && quiz.data
        ? {
            title: quiz.data.title,
            description: quiz.data.description ?? "",
            instructions: quiz.data.editableVersion?.instructions ?? "",
          }
        : undefined,
    [detailsLoadedFor, isPageMode, quiz.data, quizId],
  );
  const detailsPending = usePendingValue<KeptQuizDetails>(
    `quiz:${quizId ?? "none"}.details`,
    { label: "Quiz details", server: loadedDetailsServer, lessonId },
  );

  const loadedRulesServer = useMemo<KeptQuizRules | undefined>(
    () =>
      isPageMode &&
      quizId &&
      rulesLoadedFrom &&
      rulesLoadedFrom.quizId === quizId
        ? rulesOfAssignment(rulesLoadedFrom)
        : undefined,
    [isPageMode, quizId, rulesLoadedFrom],
  );
  const rulesPending = usePendingValue<KeptQuizRules>(
    `quiz:${quizId ?? "none"}.rules`,
    { label: "Quiz rules", server: loadedRulesServer, lessonId },
  );

  const serverQuestionItems = useMemo(
    () =>
      (version?.questions ?? []).map((q, index) => ({
        id: q.id,
        path: `quiz:${quizId ?? "none"}.question:${q.id}`,
        label: `Question ${index + 1}`,
        server: keptQuestionOf(q),
      })),
    [quizId, version?.questions],
  );
  const pendingQuestions = usePendingValueMap<KeptQuestion>(
    serverQuestionItems,
    {
      lessonId,
      enabled: isPageMode && Boolean(quizId) && !queuedQuizDelete,
    },
  );

  // Sync local details state with shared pending value (page mode).
  const lastDetailsSyncRef = useRef<KeptQuizDetails | null>(null);
  const currentDetails = useMemo<KeptQuizDetails>(
    () => ({ title: quizTitle, description, instructions }),
    [description, instructions, quizTitle],
  );
  useEffect(() => {
    if (!isPageMode || !loadedDetailsServer || queuedQuizDelete) return;
    const prevSync = lastDetailsSyncRef.current;
    if (!prevSync) {
      lastDetailsSyncRef.current = currentDetails;
      if (
        detailsPending.value &&
        !sameValue(detailsPending.value, currentDetails)
      ) {
        lastDetailsSyncRef.current = detailsPending.value;
        setQuizTitle(detailsPending.value.title);
        setDescription(detailsPending.value.description);
        setInstructions(detailsPending.value.instructions);
      }
      return;
    }
    if (!sameValue(currentDetails, prevSync)) {
      lastDetailsSyncRef.current = currentDetails;
      detailsPending.set(currentDetails);
    } else if (
      detailsPending.value &&
      !sameValue(detailsPending.value, currentDetails)
    ) {
      lastDetailsSyncRef.current = detailsPending.value;
      setQuizTitle(detailsPending.value.title);
      setDescription(detailsPending.value.description);
      setInstructions(detailsPending.value.instructions);
    }
  }, [
    currentDetails,
    detailsPending,
    isPageMode,
    loadedDetailsServer,
    queuedQuizDelete,
  ]);
  useEffect(() => {
    lastDetailsSyncRef.current = null;
  }, [quizId]);

  // Sync local rules state with shared pending value (page mode).
  const lastRulesSyncRef = useRef<KeptQuizRules | null>(null);
  const currentRules = useMemo<KeptQuizRules>(
    () => ({
      passPercentage,
      maxAttempts,
      timeLimitMinutes,
      shuffleQuestions,
      shuffleOptions,
      availableFrom,
      availableUntil,
      feedbackMode,
      required,
    }),
    [
      availableFrom,
      availableUntil,
      feedbackMode,
      maxAttempts,
      passPercentage,
      required,
      shuffleOptions,
      shuffleQuestions,
      timeLimitMinutes,
    ],
  );
  useEffect(() => {
    if (!isPageMode || !loadedRulesServer || queuedQuizDelete || queuedDetach)
      return;
    const prevSync = lastRulesSyncRef.current;
    const applyRulesState = (next: KeptQuizRules) => {
      setPassPercentage(next.passPercentage);
      setMaxAttempts(next.maxAttempts);
      setTimeLimitMinutes(next.timeLimitMinutes);
      setShuffleQuestions(next.shuffleQuestions);
      setShuffleOptions(next.shuffleOptions);
      setAvailableFrom(next.availableFrom);
      setAvailableUntil(next.availableUntil);
      setFeedbackMode(next.feedbackMode as typeof feedbackMode);
      setRequired(next.required);
    };
    if (!prevSync) {
      lastRulesSyncRef.current = currentRules;
      if (rulesPending.value && !sameValue(rulesPending.value, currentRules)) {
        lastRulesSyncRef.current = rulesPending.value;
        applyRulesState(rulesPending.value);
      }
      return;
    }
    if (!sameValue(currentRules, prevSync)) {
      lastRulesSyncRef.current = currentRules;
      rulesPending.set(currentRules);
    } else if (
      rulesPending.value &&
      !sameValue(rulesPending.value, currentRules)
    ) {
      lastRulesSyncRef.current = rulesPending.value;
      applyRulesState(rulesPending.value);
    }
  }, [
    currentRules,
    isPageMode,
    loadedRulesServer,
    queuedDetach,
    queuedQuizDelete,
    rulesPending,
  ]);
  useEffect(() => {
    lastRulesSyncRef.current = null;
  }, [quizId, assignment?.id]);

  // Sync currently open question with shared pending value (page mode).
  const lastOpenQuestionSyncRef = useRef<{
    id: string;
    value: KeptQuestion;
  } | null>(null);
  const currentOpenQuestion = useMemo<KeptQuestion>(
    () => ({
      questionType,
      prompt,
      points,
      explanation,
      category,
      answerLimits,
      options,
    }),
    [
      answerLimits,
      category,
      explanation,
      options,
      points,
      prompt,
      questionType,
    ],
  );
  const currentOpenQuestionRef = useRef(currentOpenQuestion);
  currentOpenQuestionRef.current = currentOpenQuestion;
  useEffect(() => {
    if (
      !isPageMode ||
      !quizId ||
      !editingQuestionId ||
      editingQuestionId.startsWith("temp-q-") ||
      queuedQuizDelete
    ) {
      lastOpenQuestionSyncRef.current = null;
      return;
    }
    const qPath = `quiz:${quizId}.question:${editingQuestionId}`;
    const shared = pendingQuestions.get(editingQuestionId);
    const applyOpen = (next: KeptQuestion) => {
      setQuestionType(next.questionType);
      setPrompt(next.prompt);
      setPoints(next.points);
      setPointsInput(String(next.points));
      setExplanation(next.explanation);
      setCategory(next.category);
      setAnswerLimits(next.answerLimits);
      setAnswerLimitsInput({
        minLength: String(next.answerLimits.minLength),
        maxLength: String(next.answerLimits.maxLength),
      });
      setOptions(next.options);
    };
    const prev = lastOpenQuestionSyncRef.current;
    const arrived = arrivedQuestionEditsRef.current.get(editingQuestionId);
    if (arrived && (!prev || prev.id !== editingQuestionId)) {
      // Typed while the new question was on its way: kept, as unsaved.
      arrivedQuestionEditsRef.current.delete(editingQuestionId);
      lastOpenQuestionSyncRef.current = {
        id: editingQuestionId,
        value: arrived,
      };
      pendingQuestions.set(qPath, arrived);
      if (!sameValue(arrived, currentOpenQuestion)) applyOpen(arrived);
      return;
    }
    if (!prev || prev.id !== editingQuestionId) {
      lastOpenQuestionSyncRef.current = {
        id: editingQuestionId,
        value: currentOpenQuestion,
      };
      if (shared && !sameValue(shared, currentOpenQuestion)) {
        lastOpenQuestionSyncRef.current = {
          id: editingQuestionId,
          value: shared,
        };
        applyOpen(shared);
      }
      return;
    }
    if (!sameValue(currentOpenQuestion, prev.value)) {
      lastOpenQuestionSyncRef.current = {
        id: editingQuestionId,
        value: currentOpenQuestion,
      };
      pendingQuestions.set(qPath, currentOpenQuestion);
    } else if (shared && !sameValue(shared, currentOpenQuestion)) {
      lastOpenQuestionSyncRef.current = {
        id: editingQuestionId,
        value: shared,
      };
      applyOpen(shared);
    }
  }, [
    currentOpenQuestion,
    editingQuestionId,
    isPageMode,
    pendingQuestions,
    queuedQuizDelete,
    quizId,
  ]);

  // A new question closed before it arrived: what was typed on it waits in
  // the page's store like any other unsaved question.
  useEffect(() => {
    if (!isPageMode || !quizId) return;
    for (const [id, edits] of [...arrivedQuestionEditsRef.current]) {
      if (id === editingQuestionId) continue;
      if (!serverQuestionItems.some((item) => item.id === id)) continue;
      arrivedQuestionEditsRef.current.delete(id);
      pendingQuestions.set(`quiz:${quizId}.question:${id}`, edits);
    }
  }, [
    editingQuestionId,
    isPageMode,
    pendingQuestions,
    quizId,
    serverQuestionItems,
  ]);

  // Tab-wide undo/redo history for quiz details, rules, and open question (Task 12).
  const detailsHistoryReady =
    isPageMode &&
    Boolean(quizId) &&
    detailsLoadedFor === quizId &&
    !queuedQuizDelete;
  const rulesHistoryReady =
    isPageMode &&
    Boolean(quizId && rulesLoadedFrom && rulesLoadedFrom.quizId === quizId) &&
    !queuedQuizDelete &&
    !queuedDetach;
  const openQuestionIndex = (version?.questions ?? []).findIndex(
    (q) => q.id === editingQuestionId,
  );
  const openQuestionNumber = openQuestionIndex >= 0 ? openQuestionIndex + 1 : 1;
  const questionHistoryReady =
    isPageMode &&
    Boolean(
      quizId && editingQuestionId && !editingQuestionId.startsWith("temp-q-"),
    ) &&
    !queuedQuizDelete;
  const qHistPrefix = `quiz:${quizId ?? "none"}.question:${editingQuestionId ?? "none"}`;

  // The title is never empty for long and never sent empty (page mode): it
  // goes back to the saved name, with a line saying why.
  const savedQuizTitle = loadedDetailsServer?.title;
  const savedQuizTitleRef = useRef(savedQuizTitle);
  savedQuizTitleRef.current = savedQuizTitle;
  const quizTitleRef = useRef(quizTitle);
  quizTitleRef.current = quizTitle;
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  // The name put back with the line: the line stays until the title changes
  // from it (typing), not just because it is no longer empty.
  const putBackQuizTitleRef = useRef<string | null>(null);
  const putBackSavedQuizTitle = useCallback((say: boolean) => {
    const saved = savedQuizTitleRef.current;
    if (saved === undefined) return;
    if (quizTitleRef.current !== saved) setQuizTitle(saved);
    if (say) {
      putBackQuizTitleRef.current = saved;
      setNameNotice(EMPTY_NAME_MESSAGE);
    }
  }, []);
  const quizTitlePath = `quiz:${quizId ?? "none"}.title`;
  useEffect(() => {
    if (!isPageMode || savedQuizTitle === undefined) return;
    if (quizTitle.trim()) {
      if (quizTitle !== putBackQuizTitleRef.current) setNameNotice(null);
      return;
    }
    // Being typed: leaving the box puts the name back.
    const active = document.activeElement;
    if (active?.closest(`[data-edit-path="${quizTitlePath}"]`)) return;
    putBackSavedQuizTitle(true);
  }, [
    isPageMode,
    putBackSavedQuizTitle,
    quizTitle,
    quizTitlePath,
    savedQuizTitle,
  ]);
  const finishQuizTitle = useCallback(() => {
    if (isPageMode && !quizTitleRef.current.trim()) putBackSavedQuizTitle(true);
  }, [isPageMode, putBackSavedQuizTitle]);
  const escapeQuizTitle = useCallback(() => {
    if (isPageMode) putBackSavedQuizTitle(false);
  }, [isPageMode, putBackSavedQuizTitle]);

  // A quiz named in notes or other lessons: Save asks before renaming it.
  // One on no lesson yet (made here) that this course does not show
  // either is shown nowhere: the uses route does not know it (404).
  const quizOnNoLesson = !assignment;
  // This lesson is one of the lessons using it, so it is not "another".
  const quizHeldHere = Boolean(
    assignment && assignment.lessonId === effectiveLessonId,
  );
  useEffect(() => {
    if (!isPageMode || !quizId || savedQuizTitle === undefined) return;
    const renamedQuizId = quizId;
    const rename = {
      id: `quiz:${renamedQuizId}`,
      label: "Quiz",
      from: savedQuizTitle,
      to: quizTitle.trim() || savedQuizTitle,
      shownIn: async () => {
        try {
          const uses = await getThingUses("quiz", renamedQuizId);
          return {
            notes: uses.notes,
            otherLessons: Math.max(0, uses.lessons - (quizHeldHere ? 1 : 0)),
          };
        } catch (error) {
          if (quizOnNoLesson && getApiError(error).status === 404) return {};
          throw error;
        }
      },
    };
    queueRename(rename);
    // No clean-up when this editor goes: another editor of the same thing
    // may still send it, and Save asks only about renames it sends.
  }, [
    getThingUses,
    isPageMode,
    queueRename,
    quizHeldHere,
    quizId,
    quizOnNoLesson,
    quizTitle,
    savedQuizTitle,
  ]);

  const titleHistory = useHistoryValue({
    path: quizTitlePath,
    label: "Quiz title",
    part: "quiz",
    thing: thingKey,
    value: quizTitle,
    server: loadedDetailsServer?.title,
    // An undo to an empty title puts the saved name back instead.
    apply: (title) =>
      title.trim() ? setQuizTitle(title) : putBackSavedQuizTitle(true),
    kind: "text",
    ready: detailsHistoryReady,
  });
  const descriptionHistory = useHistoryValue({
    path: `quiz:${quizId ?? "none"}.description`,
    label: "Quiz description",
    part: "quiz",
    thing: thingKey,
    value: description,
    server: loadedDetailsServer?.description,
    apply: setDescription,
    kind: "text",
    ready: detailsHistoryReady,
  });
  const instructionsHistory = useHistoryValue({
    path: `quiz:${quizId ?? "none"}.instructions`,
    label: "Quiz instructions",
    part: "quiz",
    thing: thingKey,
    value: instructions,
    server: loadedDetailsServer?.instructions,
    apply: setInstructions,
    kind: "text",
    ready: detailsHistoryReady,
  });
  // A save sends the texts trimmed: the boxes take that without a step.
  const detailsRebaseRef = useRef({
    title: titleHistory.rebase,
    description: descriptionHistory.rebase,
    instructions: instructionsHistory.rebase,
  });
  detailsRebaseRef.current = {
    title: titleHistory.rebase,
    description: descriptionHistory.rebase,
    instructions: instructionsHistory.rebase,
  };

  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.required`,
    label: "Quiz required",
    part: "quiz",
    thing: thingKey,
    value: required,
    server: loadedRulesServer?.required,
    apply: setRequired,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.passPercentage`,
    label: "Pass percentage",
    part: "quiz",
    thing: thingKey,
    value: passPercentage,
    server: loadedRulesServer?.passPercentage,
    apply: setPassPercentage,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.maxAttempts`,
    label: "Maximum attempts",
    part: "quiz",
    thing: thingKey,
    value: maxAttempts,
    server: loadedRulesServer?.maxAttempts,
    apply: setMaxAttempts,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.timeLimitMinutes`,
    label: "Time limit",
    part: "quiz",
    thing: thingKey,
    value: timeLimitMinutes,
    server: loadedRulesServer?.timeLimitMinutes,
    apply: setTimeLimitMinutes,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.shuffleQuestions`,
    label: "Shuffle questions",
    part: "quiz",
    thing: thingKey,
    value: shuffleQuestions,
    server: loadedRulesServer?.shuffleQuestions,
    apply: setShuffleQuestions,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.shuffleOptions`,
    label: "Shuffle options",
    part: "quiz",
    thing: thingKey,
    value: shuffleOptions,
    server: loadedRulesServer?.shuffleOptions,
    apply: setShuffleOptions,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.availableFrom`,
    label: "Available from",
    part: "quiz",
    thing: thingKey,
    value: availableFrom,
    server: loadedRulesServer?.availableFrom,
    apply: setAvailableFrom,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.availableUntil`,
    label: "Available until",
    part: "quiz",
    thing: thingKey,
    value: availableUntil,
    server: loadedRulesServer?.availableUntil,
    apply: setAvailableUntil,
    kind: "step",
    ready: rulesHistoryReady,
  });
  useHistoryValue({
    path: `quiz:${quizId ?? "none"}.feedbackMode`,
    label: "Feedback mode",
    part: "quiz",
    thing: thingKey,
    value: feedbackMode,
    server: loadedRulesServer?.feedbackMode as typeof feedbackMode | undefined,
    apply: (v) => setFeedbackMode(v),
    kind: "step",
    ready: rulesHistoryReady,
  });

  useHistoryValue({
    path: `${qHistPrefix}.prompt`,
    label: `Question ${openQuestionNumber} prompt`,
    part: "quiz",
    thing: thingKey,
    value: prompt,
    apply: setPrompt,
    kind: "text",
    ready: questionHistoryReady,
  });
  useHistoryValue({
    path: `${qHistPrefix}.questionType`,
    label: `Question ${openQuestionNumber} type`,
    part: "quiz",
    thing: thingKey,
    value: questionType,
    apply: setQuestionType,
    kind: "step",
    ready: questionHistoryReady,
  });
  useHistoryValue({
    path: `${qHistPrefix}.points`,
    label: `Question ${openQuestionNumber} points`,
    part: "quiz",
    thing: thingKey,
    value: points,
    apply: (next) => {
      setPoints(next);
      setPointsInput(String(next));
    },
    kind: "step",
    ready: questionHistoryReady,
  });
  useHistoryValue({
    path: `${qHistPrefix}.explanation`,
    label: `Question ${openQuestionNumber} explanation`,
    part: "quiz",
    thing: thingKey,
    value: explanation,
    apply: setExplanation,
    kind: "text",
    ready: questionHistoryReady,
  });
  useHistoryValue({
    path: `${qHistPrefix}.category`,
    label: `Question ${openQuestionNumber} category`,
    part: "quiz",
    thing: thingKey,
    value: category,
    apply: setCategory,
    kind: "step",
    ready: questionHistoryReady,
  });
  useHistoryValue({
    path: `${qHistPrefix}.answerLimits`,
    label: `Question ${openQuestionNumber} answer length`,
    part: "quiz",
    thing: thingKey,
    value: answerLimits,
    apply: (next) => {
      setAnswerLimits(next);
      setAnswerLimitsInput({
        minLength: String(next.minLength),
        maxLength: String(next.maxLength),
      });
    },
    kind: "step",
    ready: questionHistoryReady,
  });
  useHistoryValue({
    path: `${qHistPrefix}.options`,
    label: `Question ${openQuestionNumber} options`,
    part: "quiz",
    thing: thingKey,
    value: options,
    apply: setOptions,
    kind: "text",
    ready: questionHistoryReady,
  });

  const remapAfterClone = useCallback(
    (
      oldQuestions: readonly SavedQuestion[],
      newQuestions: readonly SavedQuestion[],
      /** What a save just sent for one question: its copy reads like this. */
      sent?: { id: string; prompt: string; questionType: string },
    ) => {
      if (!quizId) return;
      // The copy is read by place, which is only safe when the list kept its
      // shape: a question deleted meanwhile moves the places. The edit then
      // stays with its old id, and shows as "was deleted" until discarded.
      if (oldQuestions.length !== newQuestions.length) return;
      for (let i = 0; i < oldQuestions.length; i += 1) {
        const oldQ = oldQuestions[i];
        const newQ = newQuestions[i];
        if (!oldQ || !newQ || oldQ.id === newQ.id) continue;
        const expected = sent && sent.id === oldQ.id ? sent : oldQ;
        if (
          expected.prompt !== newQ.prompt ||
          expected.questionType !== newQ.questionType
        )
          continue;
        questionIdRemapRef.current.set(oldQ.id, newQ.id);
        pendingQuestions.move(
          `quiz:${quizId}.question:${oldQ.id}`,
          `quiz:${quizId}.question:${newQ.id}`,
          `Question ${i + 1}`,
          keptQuestionOf(newQ),
        );
        if (queuedDeletedRef.current.has(oldQ.id)) {
          queuedDeletedRef.current.delete(oldQ.id);
          queuedDeletedRef.current.add(newQ.id);
          setQueuedDeletedQuestionIds(new Set(queuedDeletedRef.current));
        }
        if (editingQuestionIdRef.current === oldQ.id) {
          editingQuestionIdRef.current = newQ.id;
          setEditingQuestionId(newQ.id);
        }
      }
    },
    [pendingQuestions, quizId],
  );

  const flushDetailsPersistence = useCallback(
    (overrideTitle?: string, overrideDesc?: string, overrideInstr?: string) => {
      if (isPageMode || !quizId || !editsSettings) return;
      // Put back and waiting for Keep: sent after it (see `useKeptQuizWork`).
      if (keptWorkRef.current?.detailsHeld) return;
      const t = (
        overrideTitle !== undefined ? overrideTitle : quizTitle
      ).trim();
      const d = (
        overrideDesc !== undefined ? overrideDesc : description
      ).trim();
      const i = (
        overrideInstr !== undefined ? overrideInstr : instructions
      ).trim();

      if (!t) return;
      const last = lastSavedDetailsRef.current;
      if (
        t === last.title &&
        d === last.description &&
        i === last.instructions
      ) {
        return;
      }

      if (detailsTimerRef.current !== null) {
        window.clearTimeout(detailsTimerRef.current);
        detailsTimerRef.current = null;
      }

      const prevQuestions =
        qc.getQueryData<Quiz>(quizKeys.detail(quizId))?.editableVersion
          ?.questions ?? [];
      const openId = editingQuestionIdRef.current;
      const openIndex = openId
        ? prevQuestions.findIndex((q) => q.id === openId)
        : -1;
      setDetailsSaveStatus("saving");
      updateQuiz.mutate(
        {
          id: quizId,
          payload: {
            title: t,
            description: d || null,
            instructions: i || null,
          },
        },
        {
          onSuccess: (updatedQuiz) => {
            const nextQuestions = updatedQuiz.editableVersion?.questions ?? [];
            if (
              openId &&
              openIndex >= 0 &&
              !nextQuestions.some((q) => q.id === openId)
            ) {
              const cloned = nextQuestions[openIndex];
              if (cloned) {
                if (editingQuestionIdRef.current === openId) {
                  editingQuestionIdRef.current = cloned.id;
                  setEditingQuestionId(cloned.id);
                  keptWorkRef.current?.forgetQuestion(openId);
                }
                if (sentQuestionRef.current?.questionId === openId) {
                  sentQuestionRef.current = {
                    questionId: cloned.id,
                    key: sentQuestionRef.current.key,
                  };
                }
              }
            }
            lastSavedDetailsRef.current = {
              title: t,
              description: d,
              instructions: i,
            };
            setDetailsSaveStatus("saved");
            window.setTimeout(() => {
              setDetailsSaveStatus((curr) => (curr === "saved" ? null : curr));
            }, 2500);
          },
          onError: () => {
            setDetailsSaveStatus("failed");
          },
        },
      );
    },
    [
      isPageMode,
      quizId,
      editsSettings,
      quizTitle,
      description,
      instructions,
      updateQuiz,
      qc,
    ],
  );

  const scheduleAutoSaveDetails = useCallback(
    (overrideTitle?: string, overrideDesc?: string, overrideInstr?: string) => {
      if (isPageMode) {
        if (!quizId) return;
        const next: KeptQuizDetails = {
          title: overrideTitle !== undefined ? overrideTitle : quizTitle,
          description: overrideDesc !== undefined ? overrideDesc : description,
          instructions:
            overrideInstr !== undefined ? overrideInstr : instructions,
        };
        lastDetailsSyncRef.current = next;
        detailsPending.set(next);
        return;
      }
      if (detailsTimerRef.current !== null) {
        window.clearTimeout(detailsTimerRef.current);
      }
      detailsTimerRef.current = window.setTimeout(() => {
        flushDetailsPersistence(overrideTitle, overrideDesc, overrideInstr);
      }, 750);
    },
    [
      description,
      detailsPending,
      flushDetailsPersistence,
      instructions,
      isPageMode,
      quizId,
      quizTitle,
    ],
  );

  const flushQuestionSave = useCallback(
    (
      overrideType?: QuizQuestionType,
      overrideOptions?: OptionDraft[],
      overridePrompt?: string,
      overridePoints?: number,
      overrideExpl?: string,
      overrideQuestionId?: string,
      extra?: QuestionSaveExtra,
    ) => {
      if (isPageMode) return;
      if (questionDebounceRef.current !== null) {
        window.clearTimeout(questionDebounceRef.current);
        questionDebounceRef.current = null;
      }
      const targetQuestionId = overrideQuestionId ?? editingQuestionId;
      if (!targetQuestionId) return;
      const qType = overrideType ?? questionType;
      const editedOptions = overrideOptions ?? options;
      const qPromptValue =
        overridePrompt !== undefined ? overridePrompt : prompt;
      const rawPoints = overridePoints !== undefined ? overridePoints : points;
      const qPoints =
        Number.isFinite(rawPoints) && rawPoints > 0 ? rawPoints : 1;
      const qExplValue =
        overrideExpl !== undefined ? overrideExpl : explanation;
      const qImportance =
        extra?.importance !== undefined ? extra.importance : importance;
      const qCategory =
        extra?.category !== undefined ? extra.category : category;
      const qAnswerLimits = extra?.answerLimits ?? answerLimits;

      if (targetQuestionId.startsWith("temp-q-")) {
        if (!quizId) {
          setDraftQuestions((current) =>
            current.map((question) =>
              question.id === targetQuestionId
                ? {
                    ...question,
                    questionType: qType,
                    prompt: qPromptValue,
                    points: qPoints,
                    explanation: qExplValue,
                    // The draft keeps every row as typed, empty ones too.
                    options: editedOptions,
                    importance: qImportance,
                    category: qCategory,
                    answerLimits: qAnswerLimits,
                  }
                : question,
            ),
          );
          setQuestionSaveStatus("saved");
        } else {
          pendingSaveAfterCreateRef.current = true;
        }
        return;
      }

      if (
        !quizId ||
        quizQuestionProblem({
          questionType: qType,
          prompt: qPromptValue,
          options: editedOptions,
          answerLimits: qAnswerLimits,
        })
      )
        return;
      const payload = questionSavePayload({
        questionType: qType,
        prompt: qPromptValue,
        points: qPoints,
        explanation: qExplValue,
        importance: qImportance,
        category: qCategory,
        answerLimits: qAnswerLimits,
        options: editedOptions,
      });
      // Nothing changed since the question was opened (or last sent): sent
      // as is, it would write this copy's values over a newer edit made
      // elsewhere (the same quiz open in the notes, say).
      const payloadKey = JSON.stringify(payload);
      const sent = sentQuestionRef.current;
      if (sent?.questionId === targetQuestionId && sent.key === payloadKey)
        return;
      const save: QuestionSave = {
        quizId,
        questionId: targetQuestionId,
        payload,
      };
      const send = () => {
        sentQuestionRef.current = {
          questionId: targetQuestionId,
          key: payloadKey,
        };
        if (questionSaveInFlightRef.current) {
          // Sent once the save on its way settles; a newer one replaces it.
          queuedQuestionSavesRef.current.delete(targetQuestionId);
          queuedQuestionSavesRef.current.set(targetQuestionId, save);
          setQuestionSaveStatus("saving");
          return;
        }
        sendQuestionSaveRef.current(save);
      };
      // Every way a question is saved ends here: one put back waits for Keep.
      if (keptWorkRef.current) {
        keptWorkRef.current.saveQuestionOrWait(targetQuestionId, send);
      } else send();
    },
    [
      isPageMode,
      quizId,
      editingQuestionId,
      prompt,
      options,
      questionType,
      points,
      explanation,
      importance,
      category,
      answerLimits,
    ],
  );
  // The newest save function and editing question, for a callback that
  // outlives the render it was made in (the save after Add question).
  const retryQuestionSave = () => {
    const failedSaves = [...failedQuestionSavesRef.current.values()].filter(
      (failed) => failed.quizId === quizId,
    );
    let resendOpenQuestion = failedSaves.length === 0;
    for (const failed of failedSaves) {
      // The open question may have newer edits than the one that failed.
      if (failed.questionId === editingQuestionId) {
        resendOpenQuestion = true;
        continue;
      }
      failedQuestionSavesRef.current.delete(failed.questionId);
      // A newer save of it is already waiting: that one goes out instead.
      if (queuedQuestionSavesRef.current.has(failed.questionId)) continue;
      resentQuestionSavesRef.current.add(failed);
      queuedQuestionSavesRef.current.set(failed.questionId, failed);
    }
    const next = questionSaveInFlightRef.current
      ? undefined
      : queuedQuestionSavesRef.current.values().next().value;
    if (next) {
      queuedQuestionSavesRef.current.delete(next.questionId);
      sendQuestionSaveRef.current(next);
    }
    if (queuedQuestionSavesRef.current.size > 0)
      setQuestionSaveStatus("saving");
    if (resendOpenQuestion) flushQuestionSave();
  };

  // A failed save belongs to its quiz: after a quiz change or Take quiz off
  // this lesson, "Retry saving" must never write to the quiz that was left.
  useEffect(() => {
    for (const [questionId, failed] of failedQuestionSavesRef.current)
      if (failed.quizId !== quizId)
        failedQuestionSavesRef.current.delete(questionId);
    // A retry that was waiting its turn goes with it.
    for (const [questionId, queued] of queuedQuestionSavesRef.current)
      if (
        queued.quizId !== quizId &&
        resentQuestionSavesRef.current.has(queued)
      ) {
        queuedQuestionSavesRef.current.delete(questionId);
        resentQuestionSavesRef.current.delete(queued);
      }
    setQuestionSaveStatus((curr) => (curr === "failed" ? null : curr));
    setPublishNotice(null);
    // A publish waiting for its saves belongs to the quiz it was pressed on.
    setPublishStep(null);
  }, [quizId]);

  const flushQuestionSaveRef = useRef(flushQuestionSave);
  flushQuestionSaveRef.current = flushQuestionSave;

  const scheduleAutoSaveQuestion = useCallback(
    (
      overrideType?: QuizQuestionType,
      overrideOptions?: OptionDraft[],
      overridePrompt?: string,
      overridePoints?: number,
      overrideExpl?: string,
      extra?: QuestionSaveExtra,
    ) => {
      if (!editingQuestionId) return;
      if (isPageMode) {
        if (!quizId) return;
        const rawPoints =
          overridePoints !== undefined ? overridePoints : points;
        const qPoints =
          Number.isFinite(rawPoints) && rawPoints > 0 ? rawPoints : 1;
        const next: KeptQuestion = {
          questionType: overrideType ?? questionType,
          prompt: overridePrompt !== undefined ? overridePrompt : prompt,
          points: qPoints,
          explanation: overrideExpl !== undefined ? overrideExpl : explanation,
          category: extra?.category !== undefined ? extra.category : category,
          answerLimits: extra?.answerLimits ?? answerLimits,
          options: overrideOptions ?? options,
        };
        if (editingQuestionId.startsWith("temp-q-")) {
          tempQuestionEditsRef.current.set(editingQuestionId, next);
          return;
        }
        lastOpenQuestionSyncRef.current = {
          id: editingQuestionId,
          value: next,
        };
        pendingQuestions.set(
          `quiz:${quizId}.question:${editingQuestionId}`,
          next,
        );
        return;
      }
      if (!quizId && editingQuestionId.startsWith("temp-q-")) {
        flushQuestionSave(
          overrideType,
          overrideOptions,
          overridePrompt,
          overridePoints,
          overrideExpl,
          undefined,
          extra,
        );
        return;
      }
      if (questionDebounceRef.current) {
        window.clearTimeout(questionDebounceRef.current);
      }
      questionDebounceRef.current = window.setTimeout(() => {
        flushQuestionSave(
          overrideType,
          overrideOptions,
          overridePrompt,
          overridePoints,
          overrideExpl,
          undefined,
          extra,
        );
      }, 700);
    },
    [
      answerLimits,
      category,
      editingQuestionId,
      explanation,
      flushQuestionSave,
      isPageMode,
      options,
      pendingQuestions,
      points,
      prompt,
      questionType,
      quizId,
    ],
  );

  const selectType = (nextType: QuizQuestionType) => {
    setQuestionType(nextType);
    let nextOptions = options;
    if (nextType === "true_false") {
      nextOptions = [
        { text: "True", isCorrect: true, feedback: "" },
        { text: "False", isCorrect: false, feedback: "" },
      ];
      setOptions(nextOptions);
    } else if (nextType === "short_answer") {
      // A free response has no options.
      nextOptions = [];
      setOptions(nextOptions);
    } else if (
      options.length < 2 ||
      questionType === "short_answer" ||
      questionType === "true_false"
    ) {
      nextOptions = initialOptions();
      setOptions(nextOptions);
    }
    scheduleAutoSaveQuestion(nextType, nextOptions);
  };

  /**
   * A length field as typed. A whole number of 0 or more is taken and saved;
   * a minimum above the maximum, a maximum of 0 or a maximum over 2000 is
   * held back by quizQuestionProblem and named under the question.
   */
  const changeAnswerLimit = (field: keyof QuizAnswerLimits, raw: string) => {
    setAnswerLimitsInput((current) => ({ ...current, [field]: raw }));
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isInteger(parsed) || parsed < 0) return;
    const next = { ...answerLimits, [field]: parsed };
    setAnswerLimits(next);
    scheduleAutoSaveQuestion(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { answerLimits: next },
    );
  };

  const setCorrect = (index: number, checked: boolean) => {
    if (questionType === "short_answer") return;
    const nextOptions = options.map((option, optionIndex) => ({
      ...option,
      isCorrect:
        questionType === "multiple_choice"
          ? optionIndex === index
            ? checked
            : option.isCorrect
          : optionIndex === index
            ? checked
            : false,
    }));
    setOptions(nextOptions);
    scheduleAutoSaveQuestion(undefined, nextOptions);
  };

  const editQuestion = useCallback(
    (saved: EditableQuestion) => {
      // A put-back question closed before Keep opens with the text it showed
      // (its save still waits for Keep), not the server's older text.
      const question = {
        ...saved,
        ...keptWorkRef.current?.deferredQuestion(saved.id),
      };
      if (updateQuestion.error) {
        updateQuestion.reset();
      }
      // Reopened, it shows what is stored, so an edit of it that did not save
      // is let go: it is not left to hold up Save changes unseen.
      if (failedQuestionSavesRef.current.delete(question.id)) {
        if (!hasFailedSave(currentQuizIdRef.current))
          setQuestionSaveStatus((curr) => (curr === "failed" ? null : curr));
      }
      setEditingQuestionId(question.id);
      setEditingStableKey(question.id);
      setPrompt(question.prompt);
      setQuestionType(question.questionType);
      setPoints(question.points);
      setPointsInput(String(question.points));
      setImportance(question.importance ?? null);
      setCategory(question.category ?? null);
      // An old short answer with no limits of its own shows the rules it
      // has always had (no minimum, 2000 maximum), so fixing a typo in it
      // does not quietly start scoring short answers 0. The author changes
      // them on purpose. A choice question gets the defaults, ready for a
      // switch to a written answer.
      const limits =
        question.answerLimits ??
        (question.questionType === "short_answer"
          ? LEGACY_ANSWER_LIMITS
          : DEFAULT_ANSWER_LIMITS);
      setAnswerLimits(limits);
      setAnswerLimitsInput({
        minLength: String(limits.minLength),
        maxLength: String(limits.maxLength),
      });
      setExplanation(question.explanation ?? "");
      const openedOptions = question.options.map((option) => ({
        id: option.id,
        text: option.text,
        isCorrect: option.isCorrect,
        feedback: option.feedback ?? "",
      }));
      setOptions(openedOptions);
      // The values as opened: closing the question unchanged sends nothing.
      // Taken from the saved question, not from what is shown: text put back
      // and closed before Keep has not reached the server, and typing it
      // again after Discard must still be sent.
      sentQuestionRef.current = {
        questionId: question.id,
        key: JSON.stringify(
          questionSavePayload({
            ...keptQuestionOf(saved),
            importance: saved.importance ?? null,
          }),
        ),
      };
    },
    [updateQuestion],
  );
  openQuestionForEditingRef.current = editQuestion;

  // A question typed before its quiz was copied follows it into the copy.
  useKeptQuestionCopies({
    quizId,
    // A question waiting to be deleted is hidden: no one can close it again.
    questions: (version?.questions ?? []).filter(
      (question) => !queuedDeletedQuestionIds.has(question.id),
    ),
    settled: !quiz.isFetching,
    openQuestionId: editingQuestionId,
    enabled: isPageMode && !queuedQuizDelete && !queuedDetach && editsQuestions,
    resolveAgain: pendingQuestions.resolveAgain,
    openQuestion: editQuestion,
  });

  const handleToggleExpandQuestion = (question: EditableQuestion) => {
    if (!editsQuestions) return;
    if (editingQuestionId === question.id) {
      flushQuestionSave();
      setEditingQuestionId(null);
      setEditingStableKey(null);
    } else {
      if (editingQuestionId) {
        flushQuestionSave();
      }
      editQuestion(question);
    }
  };

  const leaveQuestionEdit = () => {
    if (!editingQuestionId) return;
    flushQuestionSave();
    setEditingQuestionId(null);
    setEditingStableKey(null);
  };

  const questionStableKey = (id: string) =>
    id === editingQuestionId && editingStableKey ? editingStableKey : id;

  // Hidden (another quiz or part shown): in self mode, the open question is saved and
  // closed so the saved quiz reloads cleanly. In page mode, pendingValues shares everything.
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (isPageMode || active || !wasActive) return;
    const openId = editingQuestionIdRef.current;
    if (!openId) return;
    flushQuestionSaveRef.current();
    // A question still being added stays open: its save waits for the
    // server's id, and goes out only while it is the one being edited.
    if (!openId.startsWith("temp-q-")) setEditingQuestionId(null);
  }, [active, isPageMode]);

  // Declared further down; `addAiQuestions` reaches it through this ref.
  const putNewQuizOnLessonRef = useRef<(quizId: string) => Promise<boolean>>(
    async () => false,
  );
  /**
   * Questions AI wrote for this lecture go into the quiz like questions
   * typed by hand: into the unsaved draft before the quiz exists, or added
   * to the quiz (its draft version) after. A lesson's new quiz is then put
   * on the lesson as a draft, hidden from learners, so that a reload shows
   * them again (owner, 25 Dec 2026). Resolves true when they are kept.
   */
  const addAiQuestions = async (result: QuizAiResult): Promise<boolean> => {
    if (!result.questions.length) return false;
    if (!quizId) {
      const start = draftQuestions.length;
      const stamp = Date.now();
      setDraftQuestions((current) => [
        ...current,
        ...result.questions.map((question, index) => ({
          id: `temp-q-${stamp}-${index}`,
          questionType: question.questionType,
          prompt: question.prompt,
          points: question.points,
          position: start + index,
          explanation: question.explanation ?? "",
          options: question.options.map((option) => ({
            text: option.text,
            isCorrect: option.isCorrect,
            feedback: "",
          })),
          // The stars and category the AI suggested; the author can change
          // them.
          importance: question.importance ?? null,
          category: question.category ?? null,
          answerLimits: null,
        })),
      ]);
      return false;
    }
    if (editingQuestionId) flushQuestionSave();
    for (const question of result.questions) {
      const updated = await addQuestion.mutateAsync({
        id: quizId,
        payload: { ...question, position: undefined },
      });
      qc.setQueryData(quizKeys.detail(quizId), updated);
    }
    return putNewQuizOnLessonRef.current(quizId);
  };
  // The AI takes a while: its answer goes to the quiz as it is by then, not
  // as it was at the press.
  const addAiQuestionsRef = useRef(addAiQuestions);
  addAiQuestionsRef.current = addAiQuestions;

  const handleAddNewQuestion = (
    newType: QuizQuestionType = "single_choice",
  ) => {
    if (!quizId && isPageMode) {
      addWhenReadyRef.current = newType;
      return;
    }
    if (!quizId) {
      const nextIdx = draftQuestions.length + 1;
      const newQuestion: QuizBuilderQuestionDraft = {
        id: `temp-q-${Date.now()}`,
        questionType: newType,
        prompt: `Question ${nextIdx}`,
        points: 1,
        position: draftQuestions.length,
        explanation: "",
        options: optionsForNewQuestion(newType),
        importance: null,
        category: null,
        // A new short answer shows the limits the server gives it.
        answerLimits: newType === "short_answer" ? DEFAULT_ANSWER_LIMITS : null,
      };
      setDraftQuestions((current) => [...current, newQuestion]);
      editQuestion(newQuestion);
      return;
    }

    if (editingQuestionId) {
      flushQuestionSave();
    }
    const nextIdx = (version?.questions.length ?? 0) + 1;
    const tempQuestionId = `temp-q-${Date.now()}`;
    const initialOpts = optionsForNewQuestion(newType).map((opt, position) => ({
      id: `temp-opt-${position}-${Date.now()}`,
      text: opt.text,
      isCorrect: opt.isCorrect,
      feedback: null,
    }));
    const optimisticQuestion: SavedQuestion = {
      id: tempQuestionId,
      questionType: newType,
      prompt: `Question ${nextIdx}`,
      points: 1,
      explanation: null,
      options: initialOpts,
      importance: null,
      category: null,
      // A new short answer shows the limits the server gives it.
      answerLimits: newType === "short_answer" ? DEFAULT_ANSWER_LIMITS : null,
    };

    // Optimistically update query cache immediately (0ms latency, zero fluctuation)
    qc.setQueryData<Quiz>(quizKeys.detail(quizId), (prev) =>
      withEditableQuestions(prev, (questions) => [
        ...questions,
        optimisticQuestion,
      ]),
    );

    // Immediately expand and enter edit mode for the optimistic question
    editQuestion(optimisticQuestion);

    addQuestion.mutate(
      {
        id: quizId,
        payload: {
          questionType: newType,
          prompt: `Question ${nextIdx}`,
          points: 1,
          explanation: null,
          options: initialOpts.map((opt, position) => ({
            text: opt.text,
            isCorrect: opt.isCorrect,
            position,
          })),
        },
      },
      {
        onSuccess: (updatedQuiz) => {
          qc.setQueryData(quizKeys.detail(quizId), updatedQuiz);
          const realQ = updatedQuiz.editableVersion?.questions.at(-1);
          if (realQ) {
            setEditingQuestionId((currentId) =>
              currentId === tempQuestionId ? realQ.id : currentId,
            );
            const draftedTemp =
              tempQuestionEditsRef.current.get(tempQuestionId);
            tempQuestionEditsRef.current.delete(tempQuestionId);
            if (isPageMode) {
              const inFlight =
                editingQuestionIdRef.current === tempQuestionId
                  ? currentOpenQuestionRef.current
                  : draftedTemp;
              // The optimistic options' ids become the server's, by place.
              const typed = inFlight
                ? {
                    ...inFlight,
                    options: inFlight.options.map((option, index) => {
                      const real = realQ.options[index];
                      return real && option.id?.startsWith("temp-opt-")
                        ? { ...option, id: real.id }
                        : option;
                    }),
                  }
                : undefined;
              // Only what was typed: a question added and not touched is
              // not a change.
              if (typed && !sameValue(typed, keptQuestionOf(realQ))) {
                arrivedQuestionEditsRef.current.set(realQ.id, typed);
              }
              pushAdd({
                label: "Add question",
                part: "quiz",
                thing: `quiz:${quizId}`,
                action: {
                  kind: "quizQuestion.add",
                  ids: { quizId, questionId: realQ.id },
                },
                remove: async () => {
                  try {
                    await quizzesService.deleteQuestion(quizId, realQ.id);
                    await refreshQuizQuestions(qc, quizId);
                    return { ok: true };
                  } catch (error) {
                    return {
                      ok: false,
                      reason:
                        quizErrorMessage(error) ??
                        "Couldn't remove the question.",
                    };
                  }
                },
                restore: async () => {
                  try {
                    await quizzesService.restoreQuestion(quizId, realQ.id);
                    await refreshQuizQuestions(qc, quizId);
                    return { ok: true };
                  } catch (error) {
                    return {
                      ok: false,
                      reason:
                        quizErrorMessage(error) ??
                        "Couldn't bring back the question.",
                    };
                  }
                },
              });
            }
            if (pendingSaveAfterCreateRef.current) {
              pendingSaveAfterCreateRef.current = false;
              // Through the ref: the `flushQuestionSave` of the click that
              // added the question still holds the editor values from
              // before it opened, which would be written onto it. Only
              // while the new question is still the one being edited.
              if (editingQuestionIdRef.current === tempQuestionId) {
                flushQuestionSaveRef.current(
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  realQ.id,
                );
              }
            }
          }
        },
        onError: () => {
          tempQuestionEditsRef.current.delete(tempQuestionId);
          qc.setQueryData<Quiz>(quizKeys.detail(quizId), (prev) =>
            withEditableQuestions(prev, (questions) =>
              questions.filter((q) => q.id !== tempQuestionId),
            ),
          );
          setEditingQuestionId((currentId) =>
            currentId === tempQuestionId ? null : currentId,
          );
        },
      },
    );
  };

  // A question asked for before the lesson's quiz exists (the first touch of
  // the Quiz part makes it): added as soon as it does, not lost with the
  // local draft the quiz then replaces.
  const addWhenReadyRef = useRef<QuizQuestionType | null>(null);
  useEffect(() => {
    if (!quizId || !version || !addWhenReadyRef.current) return;
    const wanted = addWhenReadyRef.current;
    addWhenReadyRef.current = null;
    handleAddNewQuestion(wanted);
  });

  const flushAssignmentPersistence = useCallback(() => {
    if (isPageMode || !assignment || !editsSettings) return;
    if (keptWorkRef.current?.rulesHeld) return;
    if (assignmentTimerRef.current !== null) {
      window.clearTimeout(assignmentTimerRef.current);
      assignmentTimerRef.current = null;
    }
    setAssignmentSaveStatus("saving");
    updateAssignment.mutate(
      {
        id: assignment.id,
        payload: {
          ...assignmentPayload(),
          ...(assignmentVersionId
            ? { quizVersionId: assignmentVersionId }
            : {}),
        },
      },
      {
        onSuccess: () => {
          setAssignmentSaveStatus("saved");
          window.setTimeout(() => {
            setAssignmentSaveStatus((curr) => (curr === "saved" ? null : curr));
          }, 2500);
        },
        onError: () => {
          setAssignmentSaveStatus("failed");
        },
      },
    );
  }, [
    isPageMode,
    assignment,
    editsSettings,
    assignmentPayload,
    assignmentVersionId,
    updateAssignment,
  ]);

  const scheduleAutoSaveAssignment = useCallback(() => {
    if (isPageMode || !assignment) return;
    if (assignmentTimerRef.current !== null) {
      window.clearTimeout(assignmentTimerRef.current);
    }
    assignmentTimerRef.current = window.setTimeout(() => {
      flushAssignmentPersistence();
    }, 750);
  }, [assignment, flushAssignmentPersistence, isPageMode]);

  const assignPublishedVersion = (
    publishedQuiz: NonNullable<typeof quiz.data>,
  ) => {
    if (!effectiveCourseId || !effectiveLessonId) return;
    if (heldByKeptWork(true)) return;
    const published = publishedQuiz.versions
      .filter((item) => item.publishedAt)
      .at(-1);
    if (!published) return;
    assign.mutate(
      {
        courseId: effectiveCourseId,
        lessonId: effectiveLessonId,
        payload: { quizVersionId: published.id, ...assignmentPayload() },
      },
      {
        onSuccess: (assignedData) => {
          setSelectedCourseId(assignedData.courseId);
          setSelectedLessonId(assignedData.lessonId);
          setAssignmentSaveStatus("saved");
        },
      },
    );
  };

  /**
   * True when the question open in the editor is unfinished, having told the
   * author so. An unfinished question is not saved, so publishing now would
   * publish the quiz without the change the author is in the middle of.
   */
  const heldByUnfinishedQuestion = () => {
    const editingAt = (version?.questions ?? []).findIndex(
      (question) => question.id === editingQuestionId,
    );
    const problem =
      editingAt >= 0
        ? quizQuestionProblem({ questionType, prompt, options, answerLimits })
        : null;
    setUnfinishedQuestion(problem ? { number: editingAt + 1, problem } : null);
    return Boolean(problem);
  };

  const heldByUnfinishedQuestionRef = useRef(heldByUnfinishedQuestion);
  heldByUnfinishedQuestionRef.current = heldByUnfinishedQuestion;

  /**
   * True when kept work put back still waits for Keep or Discard, having told
   * the author so: a publish would leave it out, and an assignment write
   * (`rulesOnly`) would send the rules before they were kept.
   */
  function heldByKeptWork(rulesOnly = false) {
    const kept = keptWorkRef.current;
    const held = rulesOnly ? kept?.rulesHeld : kept?.waitsForKeep();
    setKeptWaits(Boolean(held));
    return Boolean(held);
  }

  /** Points the lesson at a published version of this quiz. */
  const moveLessonToVersion = (versionId: string) => {
    if (!assignment || !editsSettings) return;
    if (heldByKeptWork(true)) return;
    setAssignmentVersionId(versionId);
    setAssignmentSaveStatus("saving");
    updateAssignment.mutate(
      {
        id: assignment.id,
        payload: { ...assignmentPayload(), quizVersionId: versionId },
      },
      {
        onSuccess: () => setAssignmentSaveStatus("saved"),
        onError: () => setAssignmentSaveStatus("failed"),
      },
    );
  };

  const finalizeQuizHistory = useCallback(() => {
    if (isPageMode && quizId) {
      finalize(`quiz:${quizId}`);
    }
  }, [finalize, isPageMode, quizId]);

  const detailsDirty =
    isPageMode &&
    Boolean(
      quizId && loadedDetailsServer && !queuedQuizDelete && !queuedDetach,
    ) &&
    !sameValue(currentDetails, loadedDetailsServer);
  const rulesDirty =
    isPageMode &&
    Boolean(
      quizId && loadedRulesServer && !queuedQuizDelete && !queuedDetach,
    ) &&
    !sameValue(currentRules, loadedRulesServer);
  const dirtyQuestionIds = useMemo(
    () =>
      isPageMode && !queuedQuizDelete && !queuedDetach
        ? pendingQuestions.dirtyIds.filter(
            (id) => !queuedDeletedQuestionIds.has(id),
          )
        : [],
    [
      isPageMode,
      pendingQuestions.dirtyIds,
      queuedDeletedQuestionIds,
      queuedDetach,
      queuedQuizDelete,
    ],
  );
  const unsavedQuizPaths = useMemo(() => {
    if (!isPageMode || !quizId || queuedQuizDelete || queuedDetach) return [];
    return [
      ...(detailsDirty ? [`quiz:${quizId}.details`] : []),
      ...(rulesDirty ? [`quiz:${quizId}.rules`] : []),
      ...dirtyQuestionIds.map((id) => `quiz:${quizId}.question:${id}`),
    ];
  }, [
    detailsDirty,
    dirtyQuestionIds,
    isPageMode,
    queuedDetach,
    queuedQuizDelete,
    quizId,
    rulesDirty,
  ]);
  const hasUnsavedPageChanges = unsavedQuizPaths.length > 0;

  const saveQuizGroup = useCallback(async (): Promise<SaveOutcome> => {
    if (!quizId) return { ok: true };
    let latestDetails = detailsPending.value ?? currentDetails;
    if (!latestDetails.title.trim() && loadedDetailsServer) {
      // Saved while the box was empty: the saved name stays.
      latestDetails = { ...latestDetails, title: loadedDetailsServer.title };
      putBackSavedQuizTitle(true);
    }
    const latestRules = rulesPending.value ?? currentRules;
    const prevQuestions =
      qc.getQueryData<Quiz>(quizKeys.detail(quizId))?.editableVersion
        ?.questions ?? [];

    for (let i = 0; i < prevQuestions.length; i += 1) {
      const q = prevQuestions[i]!;
      if (isQuestionQueued(q.id)) continue;
      const pendingQ = pendingQuestions.get(q.id);
      if (!pendingQ) continue;
      const isDirtyQ = pendingQuestions.dirtyIds.includes(q.id);
      if (!isDirtyQ) continue;
      const problem = quizQuestionProblem({
        questionType: pendingQ.questionType,
        prompt: pendingQ.prompt,
        options: pendingQ.options,
        answerLimits: pendingQ.answerLimits,
      });
      if (problem) {
        setUnfinishedQuestion({ number: i + 1, problem });
        return {
          ok: false,
          reason: `Question ${i + 1} is not finished: ${problem}.`,
        };
      }
    }
    setUnfinishedQuestion(null);

    const dirtyOrigIds = [...dirtyQuestionIds];

    try {
      if (detailsDirty && editsSettings) {
        const beforeQuestions =
          qc.getQueryData<Quiz>(quizKeys.detail(quizId))?.editableVersion
            ?.questions ?? [];
        const updatedQuiz = await quizzesService.update(quizId, {
          title: latestDetails.title.trim(),
          description: latestDetails.description.trim() || null,
          instructions: latestDetails.instructions.trim() || null,
        });
        const nextQuestions = updatedQuiz.editableVersion?.questions ?? [];
        remapAfterClone(beforeQuestions, nextQuestions);
        qc.setQueryData(quizKeys.detail(quizId), updatedQuiz);
        lastSavedDetailsRef.current = {
          title: latestDetails.title.trim(),
          description: latestDetails.description.trim(),
          instructions: latestDetails.instructions.trim(),
        };
        // Forgotten only while it is still what was sent: typing during
        // the save stays unsaved.
        const nowDetails = detailsPending.peek();
        if (nowDetails === undefined || sameValue(nowDetails, latestDetails)) {
          // The boxes take the trimmed texts in the same render as their
          // history bases: no step for what the person did not type.
          const trimmed = lastSavedDetailsRef.current;
          if (!sameValue(trimmed, latestDetails)) {
            for (const key of ["title", "description", "instructions"] as const)
              if (latestDetails[key] !== trimmed[key])
                detailsRebaseRef.current[key](trimmed[key]);
            lastDetailsSyncRef.current = trimmed;
            setQuizTitle(trimmed.title);
            setDescription(trimmed.description);
            setInstructions(trimmed.instructions);
          }
          detailsPending.set(undefined);
        }
      }

      if (rulesDirty && assignment && editsSettings) {
        await quizzesService.updateAssignment(assignment.id, {
          required: latestRules.required,
          passPercentage: latestRules.passPercentage,
          maxAttempts: latestRules.maxAttempts,
          timeLimitSeconds:
            latestRules.timeLimitMinutes > 0
              ? Math.round(latestRules.timeLimitMinutes * 60)
              : null,
          shuffleQuestions: latestRules.shuffleQuestions,
          shuffleOptions: latestRules.shuffleOptions,
          feedbackMode: latestRules.feedbackMode as typeof feedbackMode,
          availableFrom: latestRules.availableFrom
            ? new Date(latestRules.availableFrom)
            : null,
          availableUntil: latestRules.availableUntil
            ? new Date(latestRules.availableUntil)
            : null,
          ...(assignmentVersionId
            ? { quizVersionId: assignmentVersionId }
            : {}),
        });
        void qc.invalidateQueries({ queryKey: quizKeys.assignments() });
        const nowRules = rulesPending.peek();
        if (nowRules === undefined || sameValue(nowRules, latestRules))
          rulesPending.set(undefined);
      }

      for (const origId of dirtyOrigIds) {
        // A copy of a published quiz gives its questions new ids: the
        // question is read from the page's store at its id now, not from
        // this render's list.
        const currentId = questionIdRemapRef.current.get(origId) ?? origId;
        if (isQuestionQueued(currentId)) continue;
        const currentPath = `quiz:${quizId}.question:${currentId}`;
        if (!pendingQuestions.isUnsaved(currentPath)) continue;
        const pendingQ = pendingQuestions.read(currentPath);
        if (!pendingQ) continue;
        const beforeQuestions =
          qc.getQueryData<Quiz>(quizKeys.detail(quizId))?.editableVersion
            ?.questions ?? [];
        const updatedQuiz = await quizzesService.updateQuestion(
          quizId,
          currentId,
          {
            ...questionSavePayload({
              questionType: pendingQ.questionType,
              prompt: pendingQ.prompt,
              points:
                Number.isFinite(pendingQ.points) && pendingQ.points > 0
                  ? pendingQ.points
                  : 1,
              explanation: pendingQ.explanation,
              importance: null,
              category: pendingQ.category,
              answerLimits: pendingQ.answerLimits,
              options: pendingQ.options,
            }),
            // The page edits no stars: left out, the question keeps its own.
            importance: undefined,
          },
        );
        const nextQuestions = updatedQuiz.editableVersion?.questions ?? [];
        remapAfterClone(beforeQuestions, nextQuestions, {
          id: currentId,
          prompt: pendingQ.prompt.trim(),
          questionType: pendingQ.questionType,
        });
        qc.setQueryData(quizKeys.detail(quizId), updatedQuiz);
        const finalId = questionIdRemapRef.current.get(currentId) ?? currentId;
        const finalPath = `quiz:${quizId}.question:${finalId}`;
        // Typed on during the save: it stays unsaved, to be sent next time.
        if (sameValue(pendingQuestions.read(finalPath), pendingQ))
          pendingQuestions.clear(finalPath);
      }

      // The quiz carries its own copy of its assignments, and the page reads
      // that one over the list's: new rules need it read again, or the boxes
      // go back to the old rules. Last, so a question save's answer can't
      // be overwritten by an older read.
      if (rulesDirty && assignment && editsSettings)
        void qc.invalidateQueries({ queryKey: quizKeys.detail(quizId) });

      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        reason: quizErrorMessage(error) ?? "Couldn't save the quiz.",
      };
    }
  }, [
    assignment,
    assignmentVersionId,
    currentDetails,
    currentRules,
    detailsDirty,
    detailsPending,
    dirtyQuestionIds,
    editsSettings,
    isQuestionQueued,
    loadedDetailsServer,
    pendingQuestions,
    putBackSavedQuizTitle,
    qc,
    quizId,
    remapAfterClone,
    rulesDirty,
    rulesPending,
  ]);

  // The quiz Save at the top went through for: its work is kept.
  const [savedQuizId, setSavedQuizId] = useState<string | null>(null);
  useChangeGroup(
    isPageMode && quizId
      ? {
          id: `quiz:${quizId}`,
          label: quizTitle.trim() || "Quiz",
          part: "quiz",
          order: 30,
          unsaved: unsavedQuizPaths,
          problem: null,
          save: async () => {
            const outcome = await saveQuizGroup();
            if (outcome.ok) setSavedQuizId(quizId);
            return outcome;
          },
        }
      : null,
  );

  const saveQuizForPublish = useCallback(async (): Promise<boolean> => {
    if (!isPageMode || !quizId) return true;
    // Every question delete of this quiz waiting on the page, whichever
    // editor queued it.
    const prefix = `quiz-question:${quizId}:`;
    const deleteKeys = [
      ...new Set([
        ...[...queuedDeletedRef.current].map((qId) => `${prefix}${qId}`),
        ...[...queuedDeletes].filter((key) => key.startsWith(prefix)),
      ]),
    ];
    return await savePage({
      groups: [`quiz:${quizId}`],
      deletes: deleteKeys,
    });
  }, [isPageMode, queuedDeletes, quizId, savePage]);

  // Publishing waits for Save first: a second click meanwhile is the same
  // publish, not another one.
  const savingToPublishRef = useRef(false);
  const [savingToPublish, setSavingToPublish] = useState(false);
  const saveThenPublish = (go: () => void) => {
    if (savingToPublishRef.current) return;
    savingToPublishRef.current = true;
    setSavingToPublish(true);
    void saveQuizForPublish()
      .then((ok) => {
        if (ok) go();
      })
      .finally(() => {
        savingToPublishRef.current = false;
        setSavingToPublish(false);
      });
  };

  /**
   * Makes the edits to an assigned quiz reach its learners: publishes the
   * draft the edits were saved into, then points the lesson at it. Editing a
   * published quiz never changes what learners are taking; until this runs
   * they keep getting the version that was published before.
   */
  const publishChangesNow = async () => {
    if (!quizId) return;
    publishingNowRef.current = true;
    setAsksStatus(true);
    try {
      // A draft stays hidden from learners while its edits are saved.
      // (A note's quiz must be published to sit in the note, so its Publish
      // button still publishes.) Whether it is a draft is asked of the
      // server now. If someone else changed that since this copy loaded, the
      // author's choice (save, or publish) no longer fits: nothing is
      // written, the quiz is refreshed, and they choose again.
      // The clicked quiz's own status: another quiz opened since is not it.
      const clicked =
        statusAtClickRef.current?.quizId === quizId
          ? statusAtClickRef.current
          : null;
      if (!clicked && !forNote) return;
      if (!forNote) {
        let status: string | undefined;
        try {
          status = (await quizzesService.get(quizId)).status;
        } catch {
          // Out of reach: the publish below fails too, or goes as it was.
        }
        // Edits made while the status was being asked for: back to the
        // first step, which waits for them and then comes here again.
        if (currentQuizIdRef.current !== quizId) return;
        if (
          questionSaveInFlightRef.current ||
          queuedQuestionSavesRef.current.size > 0 ||
          questionDebounceRef.current !== null
        ) {
          setPublishStep("save");
          return;
        }
        if (hasFailedSave(quizId)) {
          setPublishNotice("failed-save");
          return;
        }
        // Something typed meanwhile may not be fit to save: say so, as at
        // the click, rather than publish without it.
        if (heldByUnfinishedQuestionRef.current()) return;
        if (status && status !== clicked?.status) {
          setPublishNotice("status-changed");
          void qc.invalidateQueries({ queryKey: quizKeys.detail(quizId) });
          return;
        }
      }
      const shown = clicked?.status;
      const keepHidden = !forNote && Boolean(shown) && shown !== "published";
      publish.mutate(
        keepHidden ? { id: quizId, visibility: "draft" } : quizId,
        {
          onSuccess: (publishedQuiz) => {
            const published = publishedQuiz.versions
              .filter((item) => item.publishedAt)
              .at(-1);
            if (published) moveLessonToVersion(published.id);
            finalizeQuizHistory();
            onPublished?.();
          },
        },
      );
    } finally {
      publishingNowRef.current = false;
      setAsksStatus(false);
    }
  };

  const publishChanges = () => {
    if (!quizId || publish.isPending || updateAssignment.isPending) return;
    if (publishingNowRef.current) return;
    if (heldByKeptWork()) return;
    if (heldByUnfinishedQuestion()) return;
    // A question's edit did not go through: publishing would leave it out.
    if (hasFailedSave(quizId)) {
      setPublishNotice("failed-save");
      return;
    }
    setPublishNotice(null);
    statusAtClickRef.current = { quizId, status: quiz.data?.status };
    if (isPageMode) {
      saveThenPublish(publishChangesNow);
      return;
    }
    // Carried on by the effect below.
    setPublishStep("save");
  };

  /**
   * Freezes the questions and attaches the quiz to the lecture. "draft"
   * keeps it hidden from learners until it is published (owner, 23 Nov
   * 2026); by default it is shown at once, as before.
   */
  const publishAndAssign = (
    visibility: "draft" | "published" = "published",
  ) => {
    if (!quizId) {
      if (create.isPending || !draftQuestions.length) return;
      persistBrowserDraft((createdQuiz) => {
        publish.mutate(
          { id: createdQuiz.id, visibility },
          effectiveCourseId && effectiveLessonId
            ? { onSuccess: assignPublishedVersion }
            : undefined,
        );
      });
      return;
    }
    if (!version) return;
    if (heldByKeptWork()) return;
    if (heldByUnfinishedQuestion()) return;
    const runPublishAndAttach = () => {
      if (
        version.publishedAt &&
        quiz.data &&
        effectiveCourseId &&
        effectiveLessonId
      ) {
        assignPublishedVersion(quiz.data);
        finalizeQuizHistory();
      } else {
        publish.mutate(
          { id: quizId, visibility },
          effectiveCourseId && effectiveLessonId
            ? {
                onSuccess: (publishedQuiz) => {
                  assignPublishedVersion(publishedQuiz);
                  finalizeQuizHistory();
                },
              }
            : { onSuccess: () => finalizeQuizHistory() },
        );
      }
    };
    if (isPageMode) {
      saveThenPublish(runPublishAndAttach);
      return;
    }
    runPublishAndAttach();
  };

  useEffect(() => {
    // Each step waits for every question save still on its way or waiting
    // its turn; `questionSavesSettled` brings it back when they run out.
    if (
      publishStep === null ||
      updateQuestion.isPending ||
      questionSaveInFlightRef.current ||
      queuedQuestionSavesRef.current.size > 0
    )
      return;
    if (publishStep === "save") {
      // Edits are saved on a short delay. Sent now, with nothing in flight,
      // the question is stored exactly as it stands.
      flushQuestionSave();
      setPublishStep("publish");
      return;
    }
    setPublishStep(null);
    // An edit did not go through: publishing would leave it out.
    if (hasFailedSave(quizId)) {
      setPublishNotice("failed-save");
      return;
    }
    void publishChangesNow();
    // Driven by the step and by the save settling; the functions it calls
    // are not reasons to run again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishStep, updateQuestion.isPending, questionSavesSettled]);

  const courseOptions: readonly ThemedSelectOption<string>[] = useMemo(() => {
    const courses = myCourses.data?.courses ?? [];
    const sorted = [...courses].sort((a, b) => {
      const dateA = a.updatedAt
        ? Date.parse(a.updatedAt)
        : a.createdAt
          ? Date.parse(a.createdAt)
          : 0;
      const dateB = b.updatedAt
        ? Date.parse(b.updatedAt)
        : b.createdAt
          ? Date.parse(b.createdAt)
          : 0;
      return dateB - dateA;
    });
    const titleCounts = new Map<string, number>();
    sorted.forEach((course) => {
      titleCounts.set(course.title, (titleCounts.get(course.title) ?? 0) + 1);
    });
    const list = sorted.map(
      (course) =>
        [
          course.id,
          titleCounts.get(course.title)! > 1
            ? `${course.title} · ${course.slug}`
            : course.title,
        ] as const,
    );
    return [["", "Select a course..."] as const, ...list];
  }, [myCourses.data?.courses]);

  const courseSections =
    courseEditor.data?.sections ?? courseOverview.data?.sections;
  const isLessonsLoading = Boolean(
    effectiveCourseId &&
    !courseSections &&
    (courseEditor.isLoading ||
      (courseOverview.isLoading && !courseEditor.isError)),
  );
  const isLessonsError = Boolean(
    effectiveCourseId &&
    !courseSections &&
    courseEditor.isError &&
    (courseOverview.isError || !courseOverview.data),
  );

  const lessonOptions: readonly ThemedSelectOption<string>[] = useMemo(() => {
    if (!effectiveCourseId) {
      return [["", "Select a course first"] as const];
    }
    if (isLessonsLoading) {
      if (selectedLessonId) {
        return [
          [selectedLessonId, "Attached lesson..."] as const,
          ["", "Select a lesson"] as const,
        ];
      }
      return [["", "Select a lesson"] as const];
    }
    if (isLessonsError) {
      return [["", "Failed to load lessons (click to retry)"] as const];
    }
    if (!courseSections || courseSections.length === 0) {
      return [["", "No sections in this course"] as const];
    }
    const options: ThemedSelectOption<string>[] = [
      ["", "Select a lesson..."] as const,
    ];
    let totalLessons = 0;
    courseSections.forEach((sec, secIdx) => {
      (sec.lessons ?? []).forEach((les, lesIdx) => {
        totalLessons++;
        const typeBadge =
          les.contentType === "quiz"
            ? "Quiz"
            : les.contentType === "video"
              ? "Video"
              : "Doc";
        options.push([
          les.id,
          `S${secIdx + 1}:L${lesIdx + 1} - ${les.title} (${typeBadge})`,
        ]);
      });
    });
    if (totalLessons === 0) {
      return [["", "No lessons in this course"] as const];
    }
    return options;
  }, [
    courseSections,
    effectiveCourseId,
    isLessonsError,
    isLessonsLoading,
    selectedLessonId,
  ]);

  const quizOptions: readonly ThemedSelectOption[] = useMemo(() => {
    const list: ThemedSelectOption[] = [];
    if (!quizId) {
      list.push(["", "-- Select active quiz --"]);
    }
    for (const item of quizzes.data ?? []) {
      list.push([item.id, item.title]);
    }
    return list;
  }, [quizzes.data, quizId]);

  const versionOptions: DescribedSelectOption<string>[] = useMemo(() => {
    return (quiz.data?.versions ?? [])
      .filter((item) => item.publishedAt)
      .map((item) => {
        const isLive = item.id === assignmentVersionId;
        return {
          value: item.id,
          label: `Version ${item.versionNumber}`,
          description: isLive ? "What learners get now" : "Saved earlier",
          tone: isLive ? "live" : "draft",
        } as const;
      });
  }, [quiz.data?.versions, assignmentVersionId]);

  const anyError =
    newQuizError ||
    create.error ||
    addQuestion.error ||
    updateQuestion.error ||
    deleteQuestion.error ||
    deleteQuizMutation.error ||
    deleteAssignmentMutation.error ||
    publish.error ||
    assign.error ||
    updateAssignment.error ||
    updateQuiz.error ||
    updateLessonMutation.error ||
    quiz.error;
  // The server gives every question a new id when it first clones a published
  // quiz into a draft (from any save). A failed save follows its question to
  // the copy, so a later Retry writes where the question is now. Mapped by
  // position, and only while the list is as long as before and the question
  // at that position is the same in everything but its ids: anything else (a
  // question deleted, added or changed by someone else) drops the save and
  // says so, rather than send it to a stranger.
  const editableNow = (version?.questions ?? []).map((q) => ({
    id: q.id,
    content: JSON.stringify({
      ...q,
      id: undefined,
      options: q.options.map((option) => ({ ...option, id: undefined })),
    }),
  }));
  const editableKey = `${quizId}|${editableNow.map((q) => q.id).join(",")}`;
  const editableThenRef = useRef<{
    quizId: string | null;
    questions: typeof editableNow;
  }>({ quizId, questions: editableNow });
  useEffect(() => {
    const then = editableThenRef.current;
    editableThenRef.current = { quizId, questions: editableNow };
    if (then.quizId !== quizId) return;
    const nowIds = new Set(editableNow.map((q) => q.id));
    let dropped = false;
    for (const [id, failed] of [...failedQuestionSavesRef.current]) {
      if (failed.quizId !== quizId || nowIds.has(id)) continue;
      failedQuestionSavesRef.current.delete(id);
      const at = then.questions.findIndex((q) => q.id === id);
      const copy =
        at >= 0 && then.questions.length === editableNow.length
          ? editableNow[at]
          : undefined;
      if (copy && copy.content === then.questions[at]?.content)
        failedQuestionSavesRef.current.set(copy.id, {
          ...failed,
          questionId: copy.id,
        });
      else dropped = true;
    }
    if (dropped) {
      setQuestionSaveStatus((curr) =>
        curr === "failed" && !hasFailedSave(quizId) ? null : curr,
      );
      setPublishNotice("question-gone");
    }
    // Driven by the list of ids; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editableKey]);

  /** The banner's X: the question save on its way keeps its callbacks. */
  const dismissErrors = () => {
    // Only what holds an error: resetting a request still on its way would
    // cut it loose from the callbacks that finish its work.
    if (create.error) create.reset();
    if (addQuestion.error) addQuestion.reset();
    if (updateQuestion.error && !questionSaveInFlightRef.current)
      updateQuestion.reset();
    if (deleteQuestion.error) deleteQuestion.reset();
    if (deleteQuizMutation.error) deleteQuizMutation.reset();
    if (deleteAssignmentMutation.error) deleteAssignmentMutation.reset();
    if (publish.error) publish.reset();
    if (assign.error) assign.reset();
    if (updateAssignment.error) updateAssignment.reset();
    if (updateQuiz.error) updateQuiz.reset();
    setNewQuizError(null);
    setPublishNotice(null);
  };
  // The failed-save notice goes once none is left (retried, or its question
  // deleted); each of those changes the status or the delete's pending state.
  useEffect(() => {
    if (publishNotice === "failed-save" && !hasFailedSave(quizId))
      setPublishNotice(null);
  }, [publishNotice, questionSaveStatus, quizId, deleteQuestion.isPending]);
  const errorMessage =
    quizErrorMessage(anyError) ??
    (publishNotice === "failed-save"
      ? "A question's edit did not save. Retry saving it, or reopen the question to see what is stored, then try again."
      : publishNotice === "question-gone"
        ? "A question was changed or deleted by someone else, so its unsaved edit was dropped."
        : publishNotice === "status-changed"
          ? "Someone else changed whether this quiz is shown to learners, so nothing was published. The quiz is refreshed; check it, then try again."
          : null);
  const editableQuestions: readonly EditableQuestion[] = useMemo(() => {
    const baseQuestions: readonly EditableQuestion[] = quizId
      ? (version?.questions ?? [])
      : draftQuestions;
    return baseQuestions
      .filter((q) => !queuedDeletedQuestionIds.has(q.id))
      .map((q) => {
        if (!isPageMode) return q;
        const edited = pendingQuestions.get(q.id);
        if (!edited) return q;
        return {
          ...q,
          questionType: edited.questionType,
          prompt: edited.prompt,
          points: edited.points,
          explanation: edited.explanation || null,
          category: edited.category,
          answerLimits: edited.answerLimits,
          options: edited.options.map((opt, idx) => ({
            id: opt.id ?? `${q.id}-opt-${idx}`,
            text: opt.text,
            isCorrect: opt.isCorrect,
            feedback: opt.feedback || null,
          })),
        };
      });
  }, [
    draftQuestions,
    isPageMode,
    pendingQuestions,
    queuedDeletedQuestionIds,
    quizId,
    version?.questions,
  ]);
  const canPersistBrowserDraft = Boolean(
    quizTitle.trim() || lessonTitle?.trim(),
  );
  // Where an assigned quiz stands against what its learners are getting.
  const latestPublishedVersion = (quiz.data?.versions ?? [])
    .filter((item) => item.publishedAt)
    .at(-1);
  const assignedToThisLesson = Boolean(
    assignment && assignment.quizId === quizId,
  );
  // Edits to a published quiz are saved into a draft. Learners do not get
  // them until that draft is published and the lesson pointed at it.
  const hasUnpublishedChanges =
    assignedToThisLesson && Boolean(version && !version.publishedAt);
  // Published, but the lesson is still on an earlier version.
  const lessonOnOlderVersion =
    assignedToThisLesson &&
    !hasUnpublishedChanges &&
    Boolean(
      latestPublishedVersion &&
      assignment?.quizVersionId !== latestPublishedVersion.id,
    );
  // On no lesson yet and Save not pressed: only this browser finds it again.
  const quizNotKept =
    isPageMode &&
    !forNote &&
    Boolean(effectiveCourseId && effectiveLessonId) &&
    !assignments.isPending &&
    !assignment &&
    !queuedQuizDelete &&
    !queuedDetach &&
    !latestPublishedVersion &&
    (!quizId || savedQuizId !== quizId) &&
    editableQuestions.length > 0;
  useChangeGroup(
    quizNotKept
      ? {
          id: `quiz-not-kept:${quizId ?? "new"}`,
          label: quizTitle.trim() || "Quiz",
          part: "quiz",
          order: 30,
          unsaved: [],
          problem: null,
          notKept: true,
          save: async () => ({ ok: true }),
        }
      : null,
  );
  const publishingChanges =
    savingToPublish ||
    publishStep !== null ||
    asksStatus ||
    publish.isPending ||
    updateAssignment.isPending;
  // The buttons below, offered only with every permission their steps take:
  // creating the quiz, publishing it, pointing the lesson at it.
  const assignsToLesson = Boolean(effectiveCourseId && effectiveLessonId);
  const mayPublishAndAssign =
    (quizId ? true : createsQuizzes) &&
    (quizId && version?.publishedAt && assignsToLesson
      ? true
      : publishesQuizzes) &&
    (!assignsToLesson || editsSettings);
  // What the AI writes stays by itself: the quiz is on the lesson (or in the
  // note), or `addAiQuestions` puts it there.
  const keepsAiQuestions =
    Boolean(assignment) ||
    Boolean(forNote) ||
    (isPageMode &&
      assignsToLesson &&
      mayPublishAndAssign &&
      !latestPublishedVersion);
  /** "Save as draft" without the click; true once the quiz is on the lesson. */
  const putNewQuizOnLesson = async (newQuizId: string): Promise<boolean> => {
    if (assignment || forNote) return true;
    if (
      !keepsAiQuestions ||
      !effectiveCourseId ||
      !effectiveLessonId ||
      publish.isPending ||
      assign.isPending
    )
      return false;
    const frozen = await publish.mutateAsync({
      id: newQuizId,
      visibility: "draft",
    });
    const frozenVersion = frozen.versions
      .filter((item) => item.publishedAt)
      .at(-1);
    if (!frozenVersion) return false;
    await assign.mutateAsync({
      courseId: effectiveCourseId,
      lessonId: effectiveLessonId,
      payload: { quizVersionId: frozenVersion.id, ...assignmentPayload() },
    });
    finalizeQuizHistory();
    return true;
  };
  putNewQuizOnLessonRef.current = putNewQuizOnLesson;
  const mayUpdateLessonVersion = hasUnpublishedChanges
    ? publishesQuizzes && editsSettings
    : editsSettings;
  // A note's quiz is on no lesson: learners get its latest published
  // version, so publishing its draft is all its edits need.
  const noteQuizDraft = forNote && Boolean(version && !version.publishedAt);
  const noteQuizHasUnpublishedChanges =
    noteQuizDraft && Boolean(latestPublishedVersion);

  // The question open in the editor, as it stands right now.
  const editingProblem = editingQuestionId
    ? quizQuestionProblem({ questionType, prompt, options, answerLimits })
    : null;
  // Shown after a save or publish was held back, and gone as soon as the
  // question it points at is finished.
  const unfinishedNotice = (() => {
    if (!unfinishedQuestion) return null;
    const flagged = editableQuestions[unfinishedQuestion.number - 1];
    if (!flagged) return null;
    const problem =
      flagged.id === editingQuestionId
        ? editingProblem
        : quizQuestionProblem(flagged);
    return problem
      ? `Question ${unfinishedQuestion.number} is not finished: ${problem}.`
      : null;
  })();

  /** Takes a question out: a draft's at once, a saved one on the server. */
  const removeQuestion = (question: EditableQuestion) => {
    if (question.id.startsWith("temp-q-")) {
      if (editingQuestionId === question.id) {
        setEditingQuestionId(null);
      }
      if (!quizId) {
        setDraftQuestions((current) =>
          current.filter((q) => q.id !== question.id),
        );
      } else {
        qc.setQueryData<Quiz>(quizKeys.detail(quizId), (prev) =>
          withEditableQuestions(prev, (questions) =>
            questions.filter((q) => q.id !== question.id),
          ),
        );
      }
      return;
    }
    if (!isPageMode) {
      if (!quizId) return;
      askFirst(
        {
          title: "Delete this question?",
          description:
            "It is taken out of the quiz and cannot be brought back.",
          confirmLabel: "Delete",
        },
        () => {
          if (editingQuestionId === question.id) {
            setEditingQuestionId(null);
          }
          deleteQuestion.mutate(
            { quizId, questionId: question.id },
            // Its kept work is of a question that is gone now.
            {
              onSuccess: () => {
                keptWorkRef.current?.forgetDeletedQuestion(question.id);
                deletedQuestionIdsRef.current.add(question.id);
                queuedQuestionSavesRef.current.delete(question.id);
                // Only its own failed save goes; another question's stays.
                failedQuestionSavesRef.current.delete(question.id);
                if (!hasFailedSave(quizId)) {
                  setQuestionSaveStatus((curr) =>
                    curr === "failed" ? null : curr,
                  );
                  // Clears the error shown for it (not while another save is
                  // on its way: resetting would cut it loose from its
                  // callbacks).
                  if (updateQuestion.error && !questionSaveInFlightRef.current)
                    updateQuestion.reset();
                }
              },
            },
          );
        },
      );
      return;
    }
    if (!quizId) return;
    const qIndex = (version?.questions ?? []).findIndex(
      (q) => q.id === question.id,
    );
    const questionLabel = `Question ${qIndex >= 0 ? qIndex + 1 : editableQuestions.length}`;
    const targetQuizId = quizId;
    const origQuestionId = question.id;
    const deleteKey = `quiz-question:${targetQuizId}:${origQuestionId}`;

    const resolveQId = () =>
      questionIdRemapRef.current.get(origQuestionId) ?? origQuestionId;

    const stageHide = () => {
      const currId = resolveQId();
      queuedDeletedRef.current.add(currId);
      setQueuedDeletedQuestionIds(new Set(queuedDeletedRef.current));
      if (editingQuestionIdRef.current === currId) {
        setEditingQuestionId(null);
        setEditingStableKey(null);
      }
      const pending: PendingDelete = {
        key: deleteKey,
        label: questionLabel,
        part: "quiz",
        thing: `quiz:${targetQuizId}`,
        send: async () => {
          const finalQId = resolveQId();
          try {
            await quizzesService.deleteQuestion(targetQuizId, finalQId);
            queuedDeletedRef.current.delete(finalQId);
            setQueuedDeletedQuestionIds(new Set(queuedDeletedRef.current));
            pendingQuestions.clear(`quiz:${targetQuizId}.question:${finalQId}`);
            await refreshQuizQuestions(qc, targetQuizId);
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              reason:
                quizErrorMessage(error) ?? "Couldn't delete the question.",
            };
          }
        },
        bringBack: () => {
          const curr = resolveQId();
          queuedDeletedRef.current.delete(origQuestionId);
          queuedDeletedRef.current.delete(curr);
          setQueuedDeletedQuestionIds(new Set(queuedDeletedRef.current));
        },
        restoreSaved: async () => {
          const finalQId = resolveQId();
          try {
            await restoreQuestionMutation.mutateAsync({
              quizId: targetQuizId,
              questionId: finalQId,
            });
            await qc.invalidateQueries({
              queryKey: quizKeys.detail(targetQuizId),
            });
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              reason:
                quizErrorMessage(error) ?? "Couldn't bring back the question.",
            };
          }
        },
        serverAction: () => ({
          kind: "quizQuestion.delete",
          ids: { quizId: targetQuizId, questionId: resolveQId() },
        }),
      };
      queueDelete(pending);
    };

    // Learners' answers point at the published question (a draft's copy
    // leads back to it): ask with that id, not a fresh copy's.
    const publishedQuestionId =
      [...questionIdRemapRef.current].find(
        ([, copy]) => copy === origQuestionId,
      )?.[0] ?? origQuestionId;
    const countsUses =
      Boolean(effectiveCourseId) && !publishedQuestionId.startsWith("temp-");
    void askDelete({
      kind: "question",
      name: questionLabel,
      uses: countsUses
        ? () => getThingUses("question", publishedQuestionId)
        : undefined,
    }).then((yes) => {
      if (!yes) return;
      stageHide();
      pushPendingDelete({
        deleteKey,
        label: questionLabel,
        part: "quiz",
        thing: `quiz:${targetQuizId}`,
        cancel: () => cancelDelete(deleteKey),
        requeue: () => stageHide(),
      });
    });
  };

  /** The waiting details and every question's kept work of a quiz let go. */
  const dropQuizDrafts = (targetQuizId: string) => {
    detailsPending.set(undefined);
    // The questions' map is switched off while a removal waits, so it lists
    // none: read them from the cache and from the copies made on the way.
    const questionIds = new Set([
      ...(
        qc.getQueryData<Quiz>(quizKeys.detail(targetQuizId))?.editableVersion
          ?.questions ?? []
      ).map((q) => q.id),
      ...questionIdRemapRef.current.keys(),
      ...questionIdRemapRef.current.values(),
    ]);
    for (const qId of questionIds) {
      pendingQuestions.forget(`quiz:${targetQuizId}.question:${qId}`);
    }
  };

  const openDeleteConfirm = useCallback(() => {
    if (!isPageMode) {
      setShowDeleteConfirm(true);
      return;
    }
    if (!quizId) return;
    const targetQuizId = quizId;
    const labelTitle = quizTitle.trim() || "Untitled quiz";
    const qCount = editableQuestions.length;
    const rawAssignments = quiz.data?.assignments?.length
      ? quiz.data.assignments
      : assignment
        ? [assignment]
        : [];
    const assignmentsForRestore: RestoreQuizRequest["assignments"] =
      rawAssignments.map((a) => ({
        lessonId: a.lessonId,
        quizVersionId: a.quizVersionId,
        required: a.required,
        passPercentage: a.passPercentage,
        maxAttempts: a.maxAttempts,
        timeLimitSeconds: a.timeLimitSeconds,
        shuffleQuestions: a.shuffleQuestions,
        shuffleOptions: a.shuffleOptions,
        feedbackMode: a.feedbackMode,
        availableFrom: a.availableFrom ? new Date(a.availableFrom) : null,
        availableUntil: a.availableUntil ? new Date(a.availableUntil) : null,
      }));
    const deleteKey = `quiz:${targetQuizId}`;
    const deleteLabel = `Quiz '${labelTitle}'`;

    const filterAssignmentsOut = () => {
      if (!effectiveCourseId) return;
      assignmentsSnapshotRef.current = qc.getQueryData(
        quizKeys.courseAssignments(effectiveCourseId),
      );
      qc.setQueryData(
        quizKeys.courseAssignments(effectiveCourseId),
        (old: unknown) => {
          if (!old) return old;
          if (Array.isArray(old)) {
            return old.filter(
              (a: { quizId?: string }) => a.quizId !== targetQuizId,
            );
          }
          if (
            typeof old === "object" &&
            old !== null &&
            "assignments" in old &&
            Array.isArray((old as { assignments: unknown[] }).assignments)
          ) {
            return {
              ...(old as object),
              assignments: (
                old as { assignments: { quizId?: string }[] }
              ).assignments.filter((a) => a.quizId !== targetQuizId),
            };
          }
          return old;
        },
      );
    };

    const stageQuizDelete = () => {
      hasExplicitlyDeletedOrDetachedRef.current = true;
      setQueuedQuizDelete(true);
      filterAssignmentsOut();
      const pending: PendingDelete = {
        key: deleteKey,
        label: deleteLabel,
        detail: qCount > 0 ? goesWithIt(qCount, "question") : undefined,
        part: "quiz",
        thing: `quiz:${targetQuizId}`,
        send: async () => {
          try {
            await quizzesService.deleteQuiz(targetQuizId);
            rulesPending.set(undefined);
            // Every question's kept work goes with the quiz.
            dropQuizDrafts(targetQuizId);
            qc.removeQueries({ queryKey: quizKeys.detail(targetQuizId) });
            void qc.invalidateQueries({ queryKey: quizKeys.all });
            void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              reason: quizErrorMessage(error) ?? "Couldn't delete the quiz.",
            };
          }
        },
        bringBack: () => {
          hasExplicitlyDeletedOrDetachedRef.current = false;
          setQueuedQuizDelete(false);
          if (
            effectiveCourseId &&
            assignmentsSnapshotRef.current !== undefined
          ) {
            qc.setQueryData(
              quizKeys.courseAssignments(effectiveCourseId),
              assignmentsSnapshotRef.current,
            );
          }
          // The snapshot is from before the removal: read the list again so
          // a quiz another lesson got meanwhile is not lost from it.
          if (effectiveCourseId) {
            void qc.invalidateQueries({
              queryKey: quizKeys.courseAssignments(effectiveCourseId),
            });
          }
          void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
        },
        restoreSaved: async () => {
          try {
            await restoreQuizMutation.mutateAsync({
              id: targetQuizId,
              payload: { assignments: assignmentsForRestore },
            });
            hasExplicitlyDeletedOrDetachedRef.current = false;
            setQueuedQuizDelete(false);
            await qc.invalidateQueries({ queryKey: quizKeys.all });
            void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              reason:
                quizErrorMessage(error) ?? "Couldn't bring back the quiz.",
            };
          }
        },
        serverAction: () => ({
          kind: "quiz.delete",
          ids: {
            quizId: targetQuizId,
            ...(effectiveCourseId ? { courseId: effectiveCourseId } : {}),
            ...(effectiveLessonId ? { lessonId: effectiveLessonId } : {}),
          },
          body: { assignments: assignmentsForRestore },
        }),
      };
      queueDelete(pending);
      onQuizDeleted?.();
    };

    void askDelete({
      kind: "quiz",
      name: labelTitle,
      detail: qCount > 0 ? goesWithIt(qCount, "question") : undefined,
      uses: effectiveCourseId
        ? () => getThingUses("quiz", targetQuizId)
        : undefined,
    }).then((yes) => {
      if (!yes) return;
      stageQuizDelete();
      pushPendingDelete({
        deleteKey,
        label: deleteLabel,
        part: "quiz",
        thing: `quiz:${targetQuizId}`,
        cancel: () => cancelDelete(deleteKey),
        requeue: () => stageQuizDelete(),
      });
    });
  }, [
    askDelete,
    assignment,
    cancelDelete,
    detailsPending,
    editableQuestions.length,
    effectiveCourseId,
    effectiveLessonId,
    getThingUses,
    isPageMode,
    onQuizDeleted,
    pendingQuestions,
    pushPendingDelete,
    qc,
    queueDelete,
    quiz.data,
    quizId,
    quizTitle,
    restoreQuizMutation,
    rulesPending,
  ]);

  const openDetachConfirm = useCallback(() => {
    if (!isPageMode) {
      setShowDetachConfirm(true);
      return;
    }
    if (!assignment || !quizId || !effectiveCourseId || !effectiveLessonId) {
      return;
    }
    let currentAssignmentId = assignment.id;
    const targetQuizId = quizId;
    const targetCourseId = effectiveCourseId;
    const targetLessonId = effectiveLessonId;
    const labelTitle = quizTitle.trim() || "Untitled quiz";
    const detachKey = `quiz-detach:${assignment.id}`;
    const detachLabel = `Link to '${labelTitle}'`;
    // The rules as saved, not the editor's unsaved ones: an Undo after Save
    // puts back the link that was there.
    const assignPayloadSnapshot: AssignQuizRequest = {
      quizVersionId: assignment.quizVersionId,
      required: assignment.required,
      passPercentage: assignment.passPercentage,
      maxAttempts: assignment.maxAttempts,
      timeLimitSeconds: assignment.timeLimitSeconds ?? null,
      shuffleQuestions: assignment.shuffleQuestions,
      shuffleOptions: assignment.shuffleOptions,
      feedbackMode: assignment.feedbackMode,
      availableFrom: assignment.availableFrom
        ? new Date(assignment.availableFrom)
        : null,
      availableUntil: assignment.availableUntil
        ? new Date(assignment.availableUntil)
        : null,
    };

    const filterThisAssignmentOut = () => {
      assignmentsSnapshotRef.current = qc.getQueryData(
        quizKeys.courseAssignments(targetCourseId),
      );
      qc.setQueryData(
        quizKeys.courseAssignments(targetCourseId),
        (old: unknown) => {
          if (!old) return old;
          if (Array.isArray(old)) {
            return old.filter(
              (a: { id?: string; lessonId?: string }) =>
                a.id !== currentAssignmentId && a.lessonId !== targetLessonId,
            );
          }
          if (
            typeof old === "object" &&
            old !== null &&
            "assignments" in old &&
            Array.isArray((old as { assignments: unknown[] }).assignments)
          ) {
            return {
              ...(old as object),
              assignments: (
                old as { assignments: { id?: string; lessonId?: string }[] }
              ).assignments.filter(
                (a) =>
                  a.id !== currentAssignmentId && a.lessonId !== targetLessonId,
              ),
            };
          }
          return old;
        },
      );
    };

    const stageDetach = () => {
      hasExplicitlyDeletedOrDetachedRef.current = true;
      setQueuedDetach(true);
      filterThisAssignmentOut();
      const pending: PendingDelete = {
        key: detachKey,
        label: detachLabel,
        part: "quiz",
        thing: `quiz:${targetQuizId}`,
        send: async () => {
          try {
            await quizzesService.deleteAssignment(currentAssignmentId);
            rulesPending.set(undefined);
            // The warning said unsaved changes to the quiz are lost.
            dropQuizDrafts(targetQuizId);
            void qc.invalidateQueries({ queryKey: quizKeys.all });
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              reason: quizErrorMessage(error) ?? "Couldn't detach the quiz.",
            };
          }
        },
        bringBack: () => {
          hasExplicitlyDeletedOrDetachedRef.current = false;
          setQueuedDetach(false);
          if (assignmentsSnapshotRef.current !== undefined) {
            qc.setQueryData(
              quizKeys.courseAssignments(targetCourseId),
              assignmentsSnapshotRef.current,
            );
          }
          void qc.invalidateQueries({
            queryKey: quizKeys.courseAssignments(targetCourseId),
          });
        },
        restoreSaved: async () => {
          try {
            const restored = await quizzesService.assign(
              targetCourseId,
              targetLessonId,
              assignPayloadSnapshot,
            );
            currentAssignmentId = restored.id;
            hasExplicitlyDeletedOrDetachedRef.current = false;
            setQueuedDetach(false);
            await qc.invalidateQueries({ queryKey: quizKeys.all });
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              reason:
                quizErrorMessage(error) ??
                "Couldn't re-attach the quiz to the lesson.",
            };
          }
        },
        serverAction: () => ({
          kind: "quiz.detach",
          ids: {
            quizId: targetQuizId,
            courseId: targetCourseId,
            lessonId: targetLessonId,
            assignmentId: currentAssignmentId,
          },
          body: { payload: assignPayloadSnapshot },
        }),
      };
      queueDelete(pending);
      onQuizDeleted?.();
    };

    void askDelete({
      kind: "quiz from this lesson",
      name: labelTitle,
      // The panel is rebuilt when the quiz leaves the lesson, which takes its
      // unsent changes with it.
      detail: `The quiz will remain safely in your quiz library and can be re-attached later.${
        hasUnsavedPageChanges
          ? " Unsaved changes to this quiz will be lost."
          : ""
      }`,
      uses: effectiveCourseId
        ? () => getThingUses("quiz", targetQuizId)
        : undefined,
    }).then((yes) => {
      if (!yes) return;
      stageDetach();
      pushPendingDelete({
        deleteKey: detachKey,
        label: detachLabel,
        part: "quiz",
        thing: `quiz:${targetQuizId}`,
        cancel: () => cancelDelete(detachKey),
        requeue: () => stageDetach(),
      });
    });
  }, [
    askDelete,
    assignment,
    cancelDelete,
    effectiveCourseId,
    effectiveLessonId,
    getThingUses,
    hasUnsavedPageChanges,
    isPageMode,
    onQuizDeleted,
    pushPendingDelete,
    qc,
    queueDelete,
    quizId,
    quizTitle,
    rulesPending,
  ]);

  /** The lesson's own Free Preview switch. */
  const setLessonPreview = (checked: boolean) => {
    if (effectiveCourseId && effectiveLessonId) {
      // Sent with the version the lesson's card holds,
      // and the new one handed back, so the card's next
      // save is not refused as a change made elsewhere.
      updateLessonMutation.mutate(
        {
          courseId: effectiveCourseId,
          lessonId: effectiveLessonId,
          payload: {
            isPreview: checked,
            ...(lessonDetailsVersion !== undefined
              ? {
                  expectedDetailsVersion: lessonDetailsVersion,
                }
              : {}),
          },
        },
        {
          onSuccess: (result) =>
            onLessonDetailsVersion?.(result.detailsVersion),
        },
      );
    }
  };

  // What is typed is kept on this computer until its save is confirmed.
  const keptWork = useKeptQuizWork({
    quizId,
    quiz: quiz.data,
    settled: !quiz.isFetching,
    detailsLoaded: detailsLoadedFor === quizId,
    rulesFrom: rulesLoadedFrom,
    details: { title: quizTitle, description, instructions },
    applyDetails: (details) => {
      setQuizTitle(details.title);
      setDescription(details.description);
      setInstructions(details.instructions);
    },
    saveDetails: () => scheduleAutoSaveDetails(),
    rules: {
      passPercentage,
      maxAttempts,
      timeLimitMinutes,
      shuffleQuestions,
      shuffleOptions,
      availableFrom,
      availableUntil,
      feedbackMode,
      required,
    },
    applyRules: (rules) => {
      setPassPercentage(rules.passPercentage);
      setMaxAttempts(rules.maxAttempts);
      setTimeLimitMinutes(rules.timeLimitMinutes);
      setShuffleQuestions(rules.shuffleQuestions);
      setShuffleOptions(rules.shuffleOptions);
      setAvailableFrom(rules.availableFrom);
      setAvailableUntil(rules.availableUntil);
      setFeedbackMode(rules.feedbackMode as typeof feedbackMode);
      setRequired(rules.required);
    },
    saveRules: () => scheduleAutoSaveAssignment(),
    openQuestionId: editingQuestionId,
    question: {
      questionType,
      prompt,
      points,
      explanation,
      category,
      answerLimits,
      options,
    },
    applyQuestion: (question) => {
      setQuestionType(question.questionType);
      setPrompt(question.prompt);
      setPoints(question.points);
      setPointsInput(String(question.points));
      setExplanation(question.explanation);
      setCategory(question.category);
      setAnswerLimits(question.answerLimits);
      setAnswerLimitsInput({
        minLength: String(question.answerLimits.minLength),
        maxLength: String(question.answerLimits.maxLength),
      });
      setOptions(question.options);
    },
    saveQuestion: () => scheduleAutoSaveQuestion(),
    openQuestion: editQuestion,
    questions: version?.questions ?? [],
    editsDetails,
    editsSettings,
    editsQuestions,
    enabled: !isPageMode,
  });
  keptWorkRef.current = keptWork;
  // Gone as soon as the kept work is answered.
  const keptNotice =
    keptWaits && keptWork.waitsForKeep()
      ? keptWork.waitsForQuestions
        ? "Kept changes to another question are not on screen yet. Finish the open question with Done, then try again."
        : "Your kept changes wait for Keep or Discard at the top of the page. Answer that first, then try again."
      : null;

  return {
    saveMode,
    hasUnsavedPageChanges,
    openDeleteConfirm,
    openDetachConfirm,
    saveQuizForPublish,
    finalizeQuizHistory,
    courseId,
    lessonId,
    lessonTitle,
    initialQuizId,
    onBack,
    onQuizDeleted,
    onSelectQuiz,
    forNote,
    lessonPreviewElsewhere,
    lessonDetailsVersion,
    onLessonDetailsVersion,
    look,
    settingsContainer,
    settingsOpen,
    previewHref,
    onPublished,
    active,
    isEmbeddedAuthoring,
    quizzes,
    myCourses,
    selectedCourseId,
    setSelectedCourseId,
    selectedLessonId,
    setSelectedLessonId,
    effectiveCourseId,
    effectiveLessonId,
    courseEditor,
    courseOverview,
    updateLessonMutation,
    currentLesson,
    assignments,
    quizId,
    setQuizId,
    lastLoadedQuizIdRef,
    quizTitle,
    setQuizTitle,
    /** "A name can't be empty." after an emptied title went back. */
    nameNotice,
    finishQuizTitle,
    escapeQuizTitle,
    description,
    setDescription,
    instructions,
    setInstructions,
    draftQuestions,
    setDraftQuestions,
    draftAccountId,
    unscopedDraftStorageKey,
    draftStorageKey,
    browserDraftHydratedRef,
    prompt,
    setPrompt,
    questionType,
    setQuestionType,
    points,
    setPoints,
    pointsInput,
    setPointsInput,
    importance,
    setImportance,
    category,
    setCategory,
    answerLimits,
    setAnswerLimits,
    answerLimitsInput,
    setAnswerLimitsInput,
    options,
    setOptions,
    editingQuestionId,
    setEditingQuestionId,
    editingStableKey,
    questionStableKey,
    leaveQuestionEdit,
    explanation,
    setExplanation,
    passPercentage,
    setPassPercentage,
    maxAttempts,
    setMaxAttempts,
    timeLimitMinutes,
    setTimeLimitMinutes,
    shuffleQuestions,
    setShuffleQuestions,
    shuffleOptions,
    setShuffleOptions,
    availableFrom,
    setAvailableFrom,
    availableUntil,
    setAvailableUntil,
    assignmentVersionId,
    setAssignmentVersionId,
    feedbackMode,
    setFeedbackMode,
    required,
    setRequired,
    detailsSaveStatus,
    setDetailsSaveStatus,
    detailsTimerRef,
    lastSavedDetailsRef,
    assignmentSaveStatus,
    setAssignmentSaveStatus,
    assignmentTimerRef,
    createSaveStatus,
    setCreateSaveStatus,
    questionSaveStatus,
    setQuestionSaveStatus,
    questionDebounceRef,
    pendingSaveAfterCreateRef,
    publishStep,
    setPublishStep,
    unfinishedQuestion,
    setUnfinishedQuestion: (value: typeof unfinishedQuestion) => {
      setUnfinishedQuestion(value);
      setKeptWaits(false);
    },
    create,
    addQuestion,
    updateQuestion,
    questionSaveInFlightRef,
    queuedQuestionSavesRef,
    sentQuestionRef,
    questionSavesSettled,
    setQuestionSavesSettled,
    sendQuestionSaveRef,
    deleteQuestion,
    publish,
    setQuizStatus,
    assign,
    updateAssignment,
    updateQuiz,
    qc,
    aiAvailable,
    modalInstanceId,
    modalIdSuffix,
    aiRevision,
    setAiRevision,
    hasExplicitlyDeletedOrDetachedRef,
    deleteQuizMutation,
    deleteAssignmentMutation,
    learnerAttemptCount,
    takenOffNotice,
    setTakenOffNotice,
    showDeleteConfirm,
    setShowDeleteConfirm,
    showDetachConfirm,
    setShowDetachConfirm,
    quiz,
    can,
    canOnCourse,
    createsQuizzes,
    editsSettings,
    publishesQuizzes,
    deletesQuizzes,
    editsQuestions,
    editsDetails,
    editsLessonPreview,
    assignment,
    version,
    resetEditor,
    handleResetAfterDelete,
    handleDeleteQuiz,
    handleDetachAssignment,
    assignmentPayload,
    openQuestionForEditingRef,
    persistBrowserDraft,
    flushDetailsPersistence,
    scheduleAutoSaveDetails,
    flushQuestionSave,
    retryQuestionSave,
    dismissErrors,
    flushQuestionSaveRef,
    editingQuestionIdRef,
    scheduleAutoSaveQuestion,
    selectType,
    changeAnswerLimit,
    setCorrect,
    editQuestion,
    handleToggleExpandQuestion,
    wasActiveRef,
    addAiQuestions: (result: QuizAiResult) => addAiQuestionsRef.current(result),
    keepsAiQuestions,
    handleAddNewQuestion,
    flushAssignmentPersistence,
    scheduleAutoSaveAssignment,
    assignPublishedVersion,
    heldByUnfinishedQuestion,
    moveLessonToVersion,
    publishChangesNow,
    publishChanges,
    publishAndAssign,
    courseOptions,
    courseSections,
    isLessonsLoading,
    isLessonsError,
    lessonOptions,
    quizOptions,
    versionOptions,
    anyError,
    errorMessage,
    editableQuestions,
    canPersistBrowserDraft,
    latestPublishedVersion,
    assignedToThisLesson,
    hasUnpublishedChanges,
    lessonOnOlderVersion,
    publishingChanges,
    savingToPublish,
    assignsToLesson,
    mayPublishAndAssign,
    mayUpdateLessonVersion,
    noteQuizDraft,
    noteQuizHasUnpublishedChanges,
    editingProblem,
    unfinishedNotice: keptNotice ?? unfinishedNotice,
    removeQuestion,
    setLessonPreview,
  };
}

export type QuizAuthoring = ReturnType<typeof useQuizAuthoring>;
