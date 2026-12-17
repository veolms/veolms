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
} from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { quizKeys } from "../../services/quizzes/quizzes.keys";
import { quizzesService } from "../../services/quizzes/quizzes.service";
import {
  useAddQuizQuestion,
  useAssignQuiz,
  useCreateQuizWithQuestions,
  useDeleteQuiz,
  useDeleteQuizAssignment,
  useDeleteQuizQuestion,
  usePublishQuiz,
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
  useMyCourses,
  useUpdateLesson,
} from "../../services/courses";
import { type ThemedSelectOption } from "../../ThemedSelect";
import { type DescribedSelectOption } from "../../components/lesson-editor/DescribedSelect";
import { selectQuizAssignment } from "../quizAssignmentSelection";
import {
  browserDraftStorageKey,
  parseQuizBuilderBrowserDraft,
  quizQuestionProblem,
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
import { keptQuestionOf, useKeptQuizWork } from "./useKeptQuizWork";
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

export interface QuizAuthoringProps {
  courseId?: string;
  lessonId?: string;
  lessonTitle?: string;
  initialQuizId?: string | null;
  onBack?: () => void;
  onQuizDeleted?: () => void;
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
}

/** Every state, query, mutation, effect and handler of the quiz builder. */
export function useQuizAuthoring({
  courseId,
  lessonId,
  lessonTitle,
  initialQuizId = null,
  onBack,
  onQuizDeleted,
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
}: QuizAuthoringProps) {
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
  // The lesson's own Free Preview switch is a lesson detail.
  const editsLessonPreview = canOnCourse(
    "lesson.details.update",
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
  // The draft, or the newest version when nothing is in draft: the server
  // sends questions for this version only.
  const version = quiz.data?.editableVersion ?? undefined;

  useEffect(() => {
    if (initialQuizId) return;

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
  }, [draftAccountId, initialQuizId, lessonTitle, unscopedDraftStorageKey]);

  useEffect(() => {
    if (!browserDraftHydratedRef.current || quizId || !draftStorageKey) return;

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

  const flushDetailsPersistence = useCallback(
    (overrideTitle?: string, overrideDesc?: string, overrideInstr?: string) => {
      if (!quizId || !editsSettings) return;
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
      if (detailsTimerRef.current !== null) {
        window.clearTimeout(detailsTimerRef.current);
      }
      detailsTimerRef.current = window.setTimeout(() => {
        flushDetailsPersistence(overrideTitle, overrideDesc, overrideInstr);
      }, 750);
    },
    [flushDetailsPersistence],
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
    [editingQuestionId, flushQuestionSave, quizId],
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

  // Hidden (another quiz or part shown): the open question is saved and
  // closed. The same quiz may be edited elsewhere meanwhile; opened again,
  // it shows the saved quiz instead of this copy's older values.
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (active || !wasActive) return;
    const openId = editingQuestionIdRef.current;
    if (!openId) return;
    flushQuestionSaveRef.current();
    // A question still being added stays open: its save waits for the
    // server's id, and goes out only while it is the one being edited.
    if (!openId.startsWith("temp-q-")) setEditingQuestionId(null);
  }, [active]);

  /**
   * Questions AI wrote for this lecture go into the quiz like questions
   * typed by hand: into the unsaved draft before the quiz exists, or added
   * to the quiz (its draft version) after.
   */
  const addAiQuestions = async (result: QuizAiResult) => {
    if (!result.questions.length) return;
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
      return;
    }
    if (editingQuestionId) flushQuestionSave();
    for (const question of result.questions) {
      const updated = await addQuestion.mutateAsync({
        id: quizId,
        payload: { ...question, position: undefined },
      });
      qc.setQueryData(quizKeys.detail(quizId), updated);
    }
  };

  const handleAddNewQuestion = (
    newType: QuizQuestionType = "single_choice",
  ) => {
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

  const flushAssignmentPersistence = useCallback(() => {
    if (!assignment || !editsSettings) return;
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
    assignment,
    editsSettings,
    assignmentPayload,
    assignmentVersionId,
    updateAssignment,
  ]);

  const scheduleAutoSaveAssignment = useCallback(() => {
    if (!assignment) return;
    if (assignmentTimerRef.current !== null) {
      window.clearTimeout(assignmentTimerRef.current);
    }
    assignmentTimerRef.current = window.setTimeout(() => {
      flushAssignmentPersistence();
    }, 750);
  }, [assignment, flushAssignmentPersistence]);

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
    if (
      version.publishedAt &&
      quiz.data &&
      effectiveCourseId &&
      effectiveLessonId
    ) {
      assignPublishedVersion(quiz.data);
    } else {
      publish.mutate(
        { id: quizId, visibility },
        effectiveCourseId && effectiveLessonId
          ? { onSuccess: assignPublishedVersion }
          : undefined,
      );
    }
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
  const editableQuestions: readonly EditableQuestion[] = quizId
    ? (version?.questions ?? [])
    : draftQuestions;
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
  const publishingChanges =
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
    if (editingQuestionId === question.id) {
      setEditingQuestionId(null);
    }
    if (question.id.startsWith("temp-q-")) {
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
    if (quizId) {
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
              // Clears the error shown for it (not while another save is on
              // its way: resetting would cut it loose from its callbacks).
              if (updateQuestion.error && !questionSaveInFlightRef.current)
                updateQuestion.reset();
            }
          },
        },
      );
    }
  };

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
    courseId,
    lessonId,
    lessonTitle,
    initialQuizId,
    onBack,
    onQuizDeleted,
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
    addAiQuestions,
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
