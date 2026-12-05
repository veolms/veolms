import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_ANSWER_LIMITS,
  LEGACY_ANSWER_LIMITS,
  QUIZ_TEXT_RESPONSE_MAX_LENGTH,
  type AssignQuizRequest,
  type Quiz,
  type QuizAnswerLimits,
  type QuizQuestionCategory,
  type QuizQuestionType,
} from "@veolms/contracts";
import { Button } from "../components/Button";
import {
  CenteredLoadingSpinner,
  LoadingSpinnerIcon,
} from "../components/LoadingSpinner";
import { ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { BookOpen } from "@phosphor-icons/react/BookOpen";
import { CaretDown } from "@phosphor-icons/react/CaretDown";
import { Check } from "@phosphor-icons/react/Check";
import { CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DotsSixVertical } from "@phosphor-icons/react/DotsSixVertical";
import { FileText } from "@phosphor-icons/react/FileText";
import { Info } from "@phosphor-icons/react/Info";
import { ListBullets } from "@phosphor-icons/react/ListBullets";
import { PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { Plus } from "@phosphor-icons/react/Plus";
import { Question } from "@phosphor-icons/react/Question";
import { Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { X } from "@phosphor-icons/react/X";
import { useQueryClient } from "@tanstack/react-query";
import { quizKeys } from "../services/quizzes/quizzes.keys";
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
} from "../services/quizzes/quizzes.mutations";
import {
  useCourseQuizAssignments,
  useMyQuizzes,
  useQuiz,
} from "../services/quizzes/quizzes.queries";
import {
  useCourseEditor,
  useCourseOverview,
  useMyCourses,
  useUpdateLesson,
} from "../services/courses";
import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { SettingsToggle } from "../settings/SettingsControls";
import { QuizRichTextField } from "./QuizRichTextField";
import { markdownToPlainText } from "../learning/discussion-editor/types";
import { selectQuizAssignment } from "./quizAssignmentSelection";
import { AutosaveStatus } from "../lib/autosync";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import {
  browserDraftStorageKey,
  parseQuizBuilderBrowserDraft,
  quizQuestionProblem,
  sendableQuizOptions,
  toCreateQuizQuestionRequest,
  type QuizBuilderBrowserDraft,
  type QuizBuilderQuestionDraft,
  type QuizBuilderOptionDraft,
} from "./quizBuilderDraft";
import { QuizAuthoringLoadingSkeleton } from "./QuizAuthoringLoadingSkeleton";
import { ImportancePicker } from "./ImportancePicker";
import { CategoryPicker } from "./QuestionCategory";
import {
  accountScopedStorageKey,
  readAccountScopedItem,
} from "../store/accountScopedStorage";
import { useAuthStore } from "../store/auth.store";
import { useCapabilities } from "../services/authorization";
import { ElevatedCard } from "../components/ElevatedCard";
import type { QuizAiResult } from "../services/question-ai";
import {
  QuizAiWriter,
  QuizQuestionAiRewrite,
  useQuizAiAvailable,
} from "./ai/QuizAiTools";
import { AddQuestionChoices } from "./part/AddQuestionChoices";
import { QuizDetailsFold } from "./part/QuizDetailsFold";
import { QuizPartHeader } from "./part/QuizPartHeader";
import { QuizQuestionRows } from "./part/QuizQuestionRows";
import { QuizSettingsBody, type QuizUsedIn } from "./part/QuizSettingsBody";

export type { QuizUsedIn } from "./part/QuizSettingsBody";

interface Props {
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
   * The part look's settings are drawn into this element (the "Quiz
   * settings" panel); none are drawn while it is null.
   */
  settingsContainer?: HTMLElement | null;
  /** Where the quiz is used, said in the part look's settings. */
  usedIn?: QuizUsedIn;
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

/** A note's quiz takes choice questions only. */
const NOTE_QUESTION_TYPES: readonly QuizQuestionType[] = [
  "single_choice",
  "multiple_choice",
  "true_false",
];

/** The options a new question of each type starts with. */
function optionsForNewQuestion(type: QuizQuestionType): OptionDraft[] {
  if (type === "short_answer") return [];
  if (type === "true_false")
    return [
      { text: "True", isCorrect: true, feedback: "" },
      { text: "False", isCorrect: false, feedback: "" },
    ];
  return initialOptions();
}

/** An assigned or note quiz whose edits wait in an unpublished draft. */
const UNPUBLISHED_CHANGES_NOTICE =
  "Your changes are saved, but learners still get the version published before. Publish changes to give them this one.";

type OptionDraft = QuizBuilderOptionDraft;

interface EditableQuestion {
  id: string;
  questionType: QuizQuestionType;
  prompt: string;
  points: number;
  explanation: string | null;
  /** A saved option's reason is null when it has none. */
  options: readonly (Omit<OptionDraft, "feedback"> & {
    feedback?: string | null;
  })[];
  importance?: number | null;
  category?: QuizQuestionCategory | null;
  answerLimits?: QuizAnswerLimits | null;
}

/** What a question save can carry beyond the fields it always sends. */
interface QuestionSaveExtra {
  importance?: number | null;
  category?: QuizQuestionCategory | null;
  answerLimits?: QuizAnswerLimits;
}

/** One question save as it is sent: which quiz, which question, and what. */
type QuestionSave = Parameters<
  ReturnType<typeof useUpdateQuizQuestion>["mutate"]
>[0];

type SavedQuestion = NonNullable<Quiz["editableVersion"]>["questions"][number];

/** A question's editor values, as a save sends them. */
function questionSavePayload(fields: {
  questionType: QuizQuestionType;
  prompt: string;
  points: number;
  explanation: string;
  importance: number | null;
  category: QuizQuestionCategory | null;
  answerLimits: QuizAnswerLimits;
  options: OptionDraft[];
}): QuestionSave["payload"] {
  const points =
    Number.isFinite(fields.points) && fields.points > 0 ? fields.points : 1;
  return {
    questionType: fields.questionType,
    prompt: fields.prompt.trim(),
    points,
    explanation: fields.explanation.trim() || null,
    importance: fields.importance,
    category: fields.category,
    // Limits belong to a short answer only; the API refuses them on a
    // choice question.
    ...(fields.questionType === "short_answer"
      ? { answerLimits: fields.answerLimits }
      : {}),
    options: sendableQuizOptions(fields.questionType, fields.options).map(
      ({ id, text, isCorrect, feedback }, position) => ({
        ...(id && !id.startsWith("temp-opt-") ? { id } : {}),
        text: text.trim(),
        isCorrect,
        feedback: feedback.trim() || null,
        position,
      }),
    ),
  };
}

/** The cached quiz with its editable questions replaced (optimistic edits). */
function withEditableQuestions(
  quiz: Quiz | undefined,
  update: (questions: SavedQuestion[]) => SavedQuestion[],
): Quiz | undefined {
  if (!quiz?.editableVersion) return quiz;
  return {
    ...quiz,
    editableVersion: {
      ...quiz.editableVersion,
      questions: update(quiz.editableVersion.questions),
    },
  };
}

const initialOptions = (): OptionDraft[] => [
  { text: "Option 1", isCorrect: true, feedback: "" },
  { text: "Option 2", isCorrect: false, feedback: "" },
];

/** Amber that stays readable on every palette, light and dark. */
const CAUTION_TEXT = "text-[color-mix(in_srgb,#f59e0b_52%,var(--text))]";

const inputClass =
  "h-9 sm:h-10 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-2.5 sm:px-3.5 text-xs sm:text-sm text-(--text) outline-none transition-all placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

const textareaClass =
  "rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-xs sm:text-sm text-(--text) outline-none transition-all placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

const QUESTION_TYPES: readonly {
  type: QuizQuestionType;
  label: string;
  description: string;
  icon: typeof ListBullets;
}[] = [
  {
    type: "single_choice",
    label: "Single Choice",
    description: "Only one correct answer",
    icon: ListBullets,
  },
  {
    type: "multiple_choice",
    label: "Multiple Choice",
    description: "One or more correct answers",
    icon: CheckCircle,
  },
  {
    type: "true_false",
    label: "True / False",
    description: "Binary true or false choice",
    icon: Question,
  },
  {
    type: "short_answer",
    label: "Short Answer",
    description: "Learners write anything",
    icon: FileText,
  },
];

/** The two length fields of a short answer, in the order they are shown. */
const ANSWER_LIMIT_FIELDS: readonly {
  field: keyof QuizAnswerLimits;
  label: string;
}[] = [
  { field: "minLength", label: "Minimum characters" },
  { field: "maxLength", label: "Maximum characters" },
];

function getQuestionTypeMeta(type: QuizQuestionType) {
  return (
    QUESTION_TYPES.find((qt) => qt.type === type) ?? {
      type,
      label: type.replaceAll("_", " "),
      description: "",
      icon: Question,
    }
  );
}

function stripHtml(html: string) {
  return html.replace(/<[^>]*>/g, "").trim();
}

const FEEDBACK_MODE_OPTIONS: readonly ThemedSelectOption<
  "after_submit" | "after_attempt" | "never"
>[] = [
  ["after_submit", "After submission"],
  ["after_attempt", "After each attempt"],
  ["never", "Never show answer review"],
];

function AutoSaveIndicator({
  status,
}: {
  status: "saving" | "saved" | "failed" | null;
}) {
  if (!status) return null;
  const syncStatus =
    status === "saving" ? "syncing" : status === "saved" ? "saved" : "error";
  return <AutosaveStatus status={syncStatus} />;
}

/**
 * Says where a validation issue is, from its path ("/questions/1/options/0/
 * text"). The message that comes with it describes the value, not the field.
 */
function describeQuizIssue(path: unknown): string | null {
  const segments = (
    Array.isArray(path) ? path.map(String) : String(path ?? "").split("/")
  ).filter(Boolean);
  const field = segments.at(-1);
  const questionAt = segments.indexOf("questions");
  const questionNumber =
    questionAt >= 0 && /^d+$/.test(segments[questionAt + 1] ?? "")
      ? Number(segments[questionAt + 1]) + 1
      : null;
  const where = questionNumber ? `Question ${questionNumber}: ` : "";
  if (field === "text" && segments.includes("options")) {
    return `${where}an answer or option is empty. Fill it in or remove it.`;
  }
  if (field === "prompt") return `${where}the question itself is empty.`;
  if (field === "title") return "Give the quiz a title.";
  return null;
}

function quizErrorMessage(error: unknown) {
  if (!error) return null;
  const apiError = error as {
    code?: unknown;
    message?: unknown;
    details?: {
      error?: {
        message?: string;
        issues?: Array<{ message?: string; path?: string | string[] }>;
      };
      message?: string;
      issues?: Array<{ message?: string; path?: string | string[] }>;
    };
  };
  if (apiError.code === "ACADEMY_NOT_CONFIGURED") {
    return "Academy setup is incomplete. Complete academy setup before creating quizzes.";
  }
  const issues = apiError.details?.error?.issues ?? apiError.details?.issues;
  if (Array.isArray(issues) && issues.length > 0) {
    const located = describeQuizIssue(issues[0]?.path);
    if (located) return located;
    const firstIssue = issues[0]?.message;
    if (firstIssue) return firstIssue;
  }
  const detailsMessage =
    apiError.details?.error?.message ?? apiError.details?.message;
  if (
    typeof detailsMessage === "string" &&
    detailsMessage.trim() &&
    detailsMessage !==
      "Something went wrong on our end. Please try again later."
  ) {
    return detailsMessage;
  }
  return typeof apiError.message === "string"
    ? apiError.message
    : "Please try again.";
}

function toDateTimeLocal(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function QuizAuthoringPanel({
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
  usedIn,
  previewHref = null,
  onPublished,
  active = true,
}: Props) {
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
  const [explanation, setExplanation] = useState("");
  const [passPercentage, setPassPercentage] = useState(70);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(0);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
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
  sendQuestionSaveRef.current = (save) => {
    questionSaveInFlightRef.current = true;
    if (updateQuestion.error) {
      updateQuestion.reset();
    }
    setQuestionSaveStatus("saving");
    updateQuestion.mutate(save, {
      onSuccess: () => {
        if (queuedQuestionSavesRef.current.size > 0) return;
        setQuestionSaveStatus("saved");
        setTimeout(() => {
          setQuestionSaveStatus((curr) => (curr === "saved" ? null : curr));
        }, 1500);
      },
      onError: () => {
        setQuestionSaveStatus("failed");
        // Not saved: the same values may be sent again.
        if (sentQuestionRef.current?.questionId === save.questionId)
          sentQuestionRef.current = null;
      },
      onSettled: () => {
        questionSaveInFlightRef.current = false;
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
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDetachConfirm, setShowDetachConfirm] = useState(false);
  const quiz = useQuiz(quizId);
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
    try {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(draft));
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
    setShowDeleteConfirm(false);
    setShowDetachConfirm(false);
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
        setShowDetachConfirm(false);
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
          onSuccess: () => {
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
    [quizId, editsSettings, quizTitle, description, instructions, updateQuiz],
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
      sentQuestionRef.current = {
        questionId: targetQuestionId,
        key: payloadKey,
      };
      const save: QuestionSave = {
        quizId,
        questionId: targetQuestionId,
        payload,
      };
      if (questionSaveInFlightRef.current) {
        // Sent once the save on its way settles; a newer one replaces it.
        queuedQuestionSavesRef.current.delete(targetQuestionId);
        queuedQuestionSavesRef.current.set(targetQuestionId, save);
        setQuestionSaveStatus("saving");
        return;
      }
      sendQuestionSaveRef.current(save);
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
  const flushQuestionSaveRef = useRef(flushQuestionSave);
  flushQuestionSaveRef.current = flushQuestionSave;
  const editingQuestionIdRef = useRef(editingQuestionId);
  editingQuestionIdRef.current = editingQuestionId;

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
    (question: EditableQuestion) => {
      if (updateQuestion.error) {
        updateQuestion.reset();
      }
      setEditingQuestionId(question.id);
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
      sentQuestionRef.current = {
        questionId: question.id,
        key: JSON.stringify(
          questionSavePayload({
            questionType: question.questionType,
            prompt: question.prompt,
            points: question.points,
            explanation: question.explanation ?? "",
            importance: question.importance ?? null,
            category: question.category ?? null,
            answerLimits: limits,
            options: openedOptions,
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
    } else {
      if (editingQuestionId) {
        flushQuestionSave();
      }
      editQuestion(question);
    }
  };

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

  /** Points the lesson at a published version of this quiz. */
  const moveLessonToVersion = (versionId: string) => {
    if (!assignment || !editsSettings) return;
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
  const publishChangesNow = () => {
    if (!quizId) return;
    publish.mutate(quizId, {
      onSuccess: (publishedQuiz) => {
        const published = publishedQuiz.versions
          .filter((item) => item.publishedAt)
          .at(-1);
        if (published) moveLessonToVersion(published.id);
        onPublished?.();
      },
    });
  };

  const publishChanges = () => {
    if (!quizId || publish.isPending || updateAssignment.isPending) return;
    if (heldByUnfinishedQuestion()) return;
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
    // The edit did not go through: publishing would leave it out.
    if (updateQuestion.error) return;
    publishChangesNow();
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

  const versionOptions: readonly ThemedSelectOption[] = useMemo(() => {
    return (quiz.data?.versions ?? [])
      .filter((item) => item.publishedAt)
      .map((item) => [item.id, `Version ${item.versionNumber}`] as const);
  }, [quiz.data?.versions]);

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
  const errorMessage = quizErrorMessage(anyError);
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
    publishStep !== null || publish.isPending || updateAssignment.isPending;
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

  /** Publishes the quiz's saved edits ("Publish changes" and its kin). */
  const renderPublishChangesButton = (
    label: string,
    onClick: () => void = publishChanges,
    options?: {
      /** Held back for another reason (nothing waits to be published). */
      disabled?: boolean;
      /** Its own steps are under way (otherwise: publishing changes). */
      pending?: boolean;
      icon?: ReactNode;
    },
  ) => {
    const busy = options?.pending ?? publishingChanges;
    return (
      <Button
        onClick={onClick}
        disabled={
          busy || !editableQuestions.length || Boolean(options?.disabled)
        }
        className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
      >
        {busy ? (
          <>
            <CircleNotch size={15} className="animate-spin" />
            Publishing...
          </>
        ) : (
          <>
            {options?.icon}
            {label}
          </>
        )}
      </Button>
    );
  };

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
      deleteQuestion.mutate({
        quizId,
        questionId: question.id,
      });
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

  /** Pass mark, attempts, time limit and Required (quiz.settings.update). */
  const renderDeliveryRules = (compact: boolean) => (
    <div
      inert={!editsSettings}
      className={`space-y-3 sm:space-y-4 ${editsSettings ? "" : "opacity-60"}`}
    >
      <div
        className={
          compact ? "grid gap-2.5" : "grid gap-2.5 sm:gap-3 sm:grid-cols-3"
        }
      >
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Pass percentage
          </span>
          <input
            type="number"
            min="0"
            max="100"
            value={passPercentage}
            onChange={(event) => {
              setPassPercentage(Number(event.target.value));
              scheduleAutoSaveAssignment();
            }}
            onBlur={flushAssignmentPersistence}
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Maximum attempts
          </span>
          <input
            type="number"
            min="1"
            max="100"
            value={maxAttempts}
            onChange={(event) => {
              setMaxAttempts(Number(event.target.value));
              scheduleAutoSaveAssignment();
            }}
            onBlur={flushAssignmentPersistence}
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Time limit (minutes)
          </span>
          <input
            type="number"
            min="0"
            max="1440"
            value={timeLimitMinutes}
            onChange={(event) => {
              setTimeLimitMinutes(Number(event.target.value));
              scheduleAutoSaveAssignment();
            }}
            onBlur={flushAssignmentPersistence}
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
      </div>

      <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-(--text) cursor-pointer">
        <input
          type="checkbox"
          checked={required}
          onChange={(event) => {
            setRequired(event.target.checked);
            scheduleAutoSaveAssignment();
          }}
          className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
        />
        <span>Required course assessment to complete lesson</span>
      </label>
    </div>
  );

  /** The assigned version, feedback, dates and shuffling. */
  const renderMoreRules = (compact: boolean) => (
    <div
      inert={!editsSettings}
      className={`space-y-3 sm:space-y-4 ${editsSettings ? "" : "opacity-60"}`}
    >
      {assignment && versionOptions.length > 0 ? (
        <div>
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Assigned published version
          </span>
          <ThemedSelect
            value={assignmentVersionId ?? ""}
            onValueChange={(val) => {
              setAssignmentVersionId(val);
              scheduleAutoSaveAssignment();
            }}
            options={versionOptions}
            ariaLabel="Assigned published version"
            triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
          />
        </div>
      ) : null}

      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Result feedback mode
        </span>
        <ThemedSelect
          value={feedbackMode}
          onValueChange={(val) => {
            setFeedbackMode(val as typeof feedbackMode);
            scheduleAutoSaveAssignment();
          }}
          options={FEEDBACK_MODE_OPTIONS}
          ariaLabel="Result feedback mode"
          triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
        />
      </div>

      <div
        className={
          compact ? "grid gap-2.5" : "grid gap-2.5 sm:gap-3 sm:grid-cols-2"
        }
      >
        <div>
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Available from{" "}
            <span className="text-(--muted) font-normal">(optional)</span>
          </span>
          <ThemedDateTimePicker
            value={availableFrom}
            onChange={(val) => {
              setAvailableFrom(val);
              scheduleAutoSaveAssignment();
            }}
            ariaLabel="Available from"
            placeholder="dd/mm/yyyy --:--"
          />
        </div>
        <div>
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Available until{" "}
            <span className="text-(--muted) font-normal">(optional)</span>
          </span>
          <ThemedDateTimePicker
            value={availableUntil}
            onChange={(val) => {
              setAvailableUntil(val);
              scheduleAutoSaveAssignment();
            }}
            ariaLabel="Available until"
            placeholder="dd/mm/yyyy --:--"
          />
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-(--text) cursor-pointer">
          <input
            type="checkbox"
            checked={shuffleQuestions}
            onChange={(event) => {
              setShuffleQuestions(event.target.checked);
              scheduleAutoSaveAssignment();
            }}
            className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
          />
          <span>Shuffle questions for each student attempt</span>
        </label>

        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-(--text) cursor-pointer">
          <input
            type="checkbox"
            checked={shuffleOptions}
            onChange={(event) => {
              setShuffleOptions(event.target.checked);
              scheduleAutoSaveAssignment();
            }}
            className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
          />
          <span>Shuffle answer options for each student attempt</span>
        </label>
      </div>
    </div>
  );

  /** The open question's editor, inside its row. */
  const renderQuestionEditor = (
    question: EditableQuestion,
    partLook: boolean,
  ) => (
    <div
      className={
        partLook
          ? "space-y-4 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] px-4 pt-4 pb-5 sm:px-5"
          : "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] p-3 sm:p-5 space-y-3.5 sm:space-y-4"
      }
    >
      {aiAvailable &&
      editsQuestions &&
      effectiveCourseId &&
      effectiveLessonId ? (
        <QuizQuestionAiRewrite
          courseId={effectiveCourseId}
          lessonId={effectiveLessonId}
          question={{
            questionType,
            prompt,
            points,
            explanation: explanation || null,
            options: options.map((option, position) => ({
              text: option.text,
              isCorrect: option.isCorrect,
              position,
            })),
          }}
          onResult={(next) => {
            const nextOptions = next.options.map((option) => ({
              text: option.text,
              isCorrect: option.isCorrect,
              feedback: "",
            }));
            const nextImportance = next.importance ?? null;
            const nextCategory = next.category ?? null;
            setQuestionType(next.questionType);
            setPrompt(next.prompt);
            setExplanation(next.explanation ?? "");
            setOptions(nextOptions);
            setImportance(nextImportance);
            setCategory(nextCategory);
            setAiRevision((value) => value + 1);
            scheduleAutoSaveQuestion(
              next.questionType,
              nextOptions,
              next.prompt,
              undefined,
              next.explanation ?? "",
              {
                importance: nextImportance,
                category: nextCategory,
              },
            );
          }}
        />
      ) : null}
      {/* Question prompt */}
      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Question prompt <span className="text-(--accent)">*</span>
        </span>
        <QuizRichTextField
          label="Question prompt"
          value={prompt}
          onChange={(val) => {
            setPrompt(val);
            scheduleAutoSaveQuestion(undefined, undefined, val);
          }}
          documentId={`quiz-${quizId}-question-${question.id}-${aiRevision}`}
          placeholder="Write a clear, unambiguous question..."
        />
      </div>

      {/* Question Type Visual Cards (Course Curriculum Style) */}
      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Question type
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {QUESTION_TYPES.map((qt) => {
            const isSelected = questionType === qt.type;
            const IconComp = qt.icon;
            return (
              <div
                key={qt.type}
                className={`relative flex items-center gap-2.5 border rounded-[10px] px-3 py-2.5 text-left transition-[border-color,background-color] duration-150 ease-out cursor-pointer ${
                  isSelected
                    ? "is-selected border-(--accent) bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))]"
                    : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                }`}
                onClick={() => selectType(qt.type)}
              >
                <div
                  className={`flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                    isSelected ? "border-(--accent)" : "border-(--muted)"
                  }`}
                >
                  {isSelected && (
                    <div className="size-1.5 rounded-full bg-(--accent)" />
                  )}
                </div>
                <div className="flex items-center justify-center text-(--accent) shrink-0">
                  <IconComp
                    size={16}
                    weight={isSelected ? "fill" : "regular"}
                  />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-(--text) text-[0.82rem] font-bold leading-tight truncate">
                    {qt.label}
                  </span>
                  <span className="text-(--muted) text-[0.70rem] truncate">
                    {qt.description}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Importance */}
      <ImportancePicker
        label="Importance"
        guidance
        value={importance}
        onChange={(next) => {
          setImportance(next);
          scheduleAutoSaveQuestion(
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { importance: next },
          );
        }}
      />

      <CategoryPicker
        name={`question-category-${editingQuestionId ?? "new"}`}
        value={category}
        onChange={(next) => {
          setCategory(next);
          scheduleAutoSaveQuestion(
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { category: next },
          );
        }}
      />

      {/* Points */}
      <div className="w-full sm:w-44">
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Points <span className="text-(--accent)">*</span>
          </span>
          <input
            type="text"
            inputMode="decimal"
            value={pointsInput}
            onChange={(event) => {
              let raw = event.target.value;
              if (raw !== "" && !/^\d*\.?\d*$/.test(raw)) {
                return;
              }
              if (
                raw.length > 1 &&
                raw.startsWith("0") &&
                !raw.startsWith("0.")
              ) {
                raw = raw.replace(/^0+/, "") || "0";
              }
              setPointsInput(raw);
              const parsed = parseFloat(raw);
              if (!Number.isNaN(parsed) && parsed > 0) {
                setPoints(parsed);
                scheduleAutoSaveQuestion(
                  undefined,
                  undefined,
                  undefined,
                  parsed,
                );
              }
            }}
            onBlur={() => {
              const parsed = parseFloat(pointsInput);
              if (Number.isNaN(parsed) || parsed <= 0) {
                const fallback = points > 0 ? points : 1;
                setPoints(fallback);
                setPointsInput(String(fallback));
                flushQuestionSave(undefined, undefined, undefined, fallback);
              } else {
                setPoints(parsed);
                setPointsInput(String(parsed));
                flushQuestionSave(undefined, undefined, undefined, parsed);
              }
            }}
            placeholder="1"
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
      </div>

      {/* Explanation */}
      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Explanation shown in feedback{" "}
          <span className="text-(--muted) font-normal">(optional)</span>
        </span>
        <QuizRichTextField
          label="Answer explanation"
          value={explanation}
          onChange={(val) => {
            setExplanation(val);
            scheduleAutoSaveQuestion(
              undefined,
              undefined,
              undefined,
              undefined,
              val,
            );
          }}
          documentId={`quiz-${quizId}-explanation-${question.id}-${aiRevision}`}
          placeholder="Explain why the correct answer is right..."
          minHeight="min-h-20"
        />
      </div>

      {/* Short Answer (Input Box Question) vs Multiple Choice Options */}
      {questionType === "short_answer" ? (
        // A free response: the learner writes anything and
        // there is nothing to match it against. The author
        // sets only how short or long the answer may be.
        <div className="flex items-start gap-3 rounded-[10px] sm:rounded-[12px] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-3 sm:p-4 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] shadow-[inset_0_1px_3px_color-mix(in_srgb,black_10%,transparent)]">
          <FileText
            size={18}
            weight="duotone"
            className="mt-0.5 shrink-0 text-(--accent)"
          />
          <div className="min-w-0 flex-1">
            <span className="text-xs font-bold text-(--text) tracking-tight">
              Learners get a text box
            </span>
            <p className="mt-0.5 text-[0.72rem] leading-relaxed text-(--muted)">
              They can write anything. Any answer within these limits earns this
              question&apos;s full points; a blank or too-short answer earns
              none. There is no correct answer to set.
            </p>
            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:max-w-md">
              {ANSWER_LIMIT_FIELDS.map(({ field, label: fieldLabel }) => (
                <label key={field} className="block">
                  <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                    {fieldLabel}
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={QUIZ_TEXT_RESPONSE_MAX_LENGTH}
                    step={1}
                    value={answerLimitsInput[field]}
                    onChange={(event) =>
                      changeAnswerLimit(field, event.target.value)
                    }
                    onBlur={() =>
                      // An emptied or half-typed field
                      // shows the value that is kept.
                      setAnswerLimitsInput((current) => ({
                        ...current,
                        [field]: String(answerLimits[field]),
                      }))
                    }
                    className={`${inputClass} w-full !h-9.5 sm:!h-10`}
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* Options & Answer Key Inset Container for Choice Questions */
        <div className="rounded-[10px] sm:rounded-[12px] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-2.5 sm:p-4 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] shadow-[inset_0_1px_3px_color-mix(in_srgb,black_10%,transparent)]">
          <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
            <div>
              <span className="text-xs font-bold text-(--text) tracking-tight">
                Options & Answer Key
              </span>
            </div>
            {questionType !== "true_false" && (
              <button
                type="button"
                onClick={() => {
                  const nextOptions = [
                    ...options,
                    {
                      text: `Option ${options.length + 1}`,
                      isCorrect: false,
                      feedback: "",
                    },
                  ];
                  setOptions(nextOptions);
                  scheduleAutoSaveQuestion(undefined, nextOptions);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-(--accent) hover:underline cursor-pointer"
              >
                <Plus size={13} weight="bold" />
                <span>Add option</span>
              </button>
            )}
          </div>

          <div className="space-y-2 sm:space-y-2.5">
            {options.map((option, optIndex) => (
              <div
                key={option.id ?? optIndex}
                className="flex items-center gap-1.5 sm:gap-2.5 min-w-0"
              >
                <label className="flex items-center cursor-pointer p-0.5 sm:p-1">
                  <input
                    type={
                      questionType === "multiple_choice" ? "checkbox" : "radio"
                    }
                    name={`correct-${quizId}-${question.id}`}
                    checked={option.isCorrect}
                    onChange={(event) =>
                      setCorrect(optIndex, event.target.checked)
                    }
                    aria-label={`Mark option ${optIndex + 1} as correct`}
                    className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
                  />
                </label>
                <div className="flex flex-1 min-w-0 flex-col gap-1">
                  <input
                    value={option.text}
                    onChange={(event) => {
                      const nextOpts = options.map((item, itemIndex) =>
                        itemIndex === optIndex
                          ? {
                              ...item,
                              text: event.target.value,
                            }
                          : item,
                      );
                      setOptions(nextOpts);
                      scheduleAutoSaveQuestion(undefined, nextOpts);
                    }}
                    onBlur={() => flushQuestionSave()}
                    className={`${inputClass} w-full min-w-0 !h-9 sm:!h-10`}
                    aria-label={`Option ${optIndex + 1}`}
                    placeholder={`Option ${optIndex + 1}`}
                  />
                  <input
                    value={option.feedback}
                    maxLength={300}
                    onChange={(event) => {
                      const nextOpts = options.map((item, itemIndex) =>
                        itemIndex === optIndex
                          ? {
                              ...item,
                              feedback: event.target.value,
                            }
                          : item,
                      );
                      setOptions(nextOpts);
                      scheduleAutoSaveQuestion(undefined, nextOpts);
                    }}
                    onBlur={() => flushQuestionSave()}
                    className={`${inputClass} w-full min-w-0 !h-8 text-xs`}
                    aria-label={`Why option ${optIndex + 1} is wrong / right`}
                    placeholder="Why this is wrong / right"
                  />
                </div>
                <button
                  type="button"
                  disabled={
                    options.length <= 2 || questionType === "true_false"
                  }
                  onClick={() => {
                    const nextOpts = options.filter(
                      (_, itemIndex) => itemIndex !== optIndex,
                    );
                    setOptions(nextOpts);
                    scheduleAutoSaveQuestion(undefined, nextOpts);
                  }}
                  title={`Remove option ${optIndex + 1}`}
                  aria-label={`Remove option ${optIndex + 1}`}
                  className="flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-lg text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <Trash size={15} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footer / Done editing / Auto-save indicator */}
      <div className="pt-2 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              flushQuestionSave();
              setEditingQuestionId(null);
            }}
            className="inline-flex items-center gap-1.5 h-8 sm:h-8.5 px-3 sm:px-3.5 rounded-lg border border-[color-mix(in_srgb,var(--accent)_32%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] text-xs font-semibold text-(--accent) hover:bg-[color-mix(in_srgb,var(--accent)_16%,var(--surface))] hover:border-(--accent) transition-all duration-150 cursor-pointer"
            title="Finish editing and collapse this question"
            aria-label="Done editing question"
          >
            <Check size={14} weight="bold" />
            <span>Done Editing</span>
          </button>
        </div>
        {/* An unfinished question is not saved. Saying
                              so here beats a save indicator that stays
                              silent while nothing is being saved. */}
        {editingProblem ? (
          <p role="status" className={`text-xs font-semibold ${CAUTION_TEXT}`}>
            {quizId ? "Not saved yet" : "Not finished"}: {editingProblem}.
          </p>
        ) : (
          <AutoSaveIndicator status={questionSaveStatus} />
        )}
      </div>
    </div>
  );

  /** A held-back save or publish, and a refused one. */
  const quizAlerts = (
    <>
      {unfinishedNotice ? (
        <div
          role="alert"
          className={`flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-xl border border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] text-xs sm:text-sm font-medium ${CAUTION_TEXT}`}
        >
          <div className="flex items-center gap-2">
            <WarningCircle size={16} className="shrink-0" />
            <span>{unfinishedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setUnfinishedQuestion(null)}
            className="flex size-6 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[color-mix(in_srgb,#f59e0b_18%,transparent)] cursor-pointer"
            aria-label="Dismiss notice"
            title="Dismiss notice"
          >
            <X size={14} weight="bold" />
          </button>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs sm:text-sm text-rose-500 font-medium"
        >
          <div className="flex items-center gap-2">
            <WarningCircle size={16} className="shrink-0" />
            <span>Unable to save quiz changes: {errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              create.reset();
              addQuestion.reset();
              updateQuestion.reset();
              deleteQuestion.reset();
              deleteQuizMutation.reset();
              deleteAssignmentMutation.reset();
              publish.reset();
              assign.reset();
              updateAssignment.reset();
              updateQuiz.reset();
            }}
            className="flex size-6 shrink-0 items-center justify-center rounded-lg hover:bg-rose-500/20 text-rose-500 transition-colors cursor-pointer"
            aria-label="Dismiss error"
            title="Dismiss error"
          >
            <X size={14} weight="bold" />
          </button>
        </div>
      ) : null}
    </>
  );

  const confirmModals = (
    <>
      <ConfirmActionModal
        id={`delete-quiz-confirm-modal${modalIdSuffix}`}
        isOpen={showDeleteConfirm}
        isPending={deleteQuizMutation.isPending}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDeleteQuiz}
        icon={Trash}
        title="Delete this Quiz?"
        description={
          <div className="space-y-2 text-xs sm:text-sm text-(--muted)">
            <p>
              Are you sure you want to permanently delete{" "}
              <strong className="font-semibold text-(--text)">
                &quot;{quizTitle || "Untitled Quiz"}&quot;
              </strong>
              ?
            </p>
            <p className="text-rose-500 font-medium">
              This will remove all questions and unassign this quiz from any
              attached lessons. This action cannot be undone.
            </p>
            {deleteQuizMutation.isError && (
              <p className="text-red-400 font-medium pt-1">
                Failed to delete:{" "}
                {deleteQuizMutation.error?.message || "Something went wrong."}
              </p>
            )}
          </div>
        }
        cancelLabel="Cancel"
        confirmLabel="Yes, Delete Quiz"
        pendingLabel="Deleting quiz..."
        tone="danger"
      />

      <ConfirmActionModal
        id={`detach-quiz-assignment-modal${modalIdSuffix}`}
        isOpen={showDetachConfirm}
        isPending={deleteAssignmentMutation.isPending}
        onClose={() => setShowDetachConfirm(false)}
        onConfirm={handleDetachAssignment}
        icon={Trash}
        title="Detach Quiz from this Lesson?"
        description={
          <div className="space-y-2 text-xs sm:text-sm text-(--muted)">
            <p>
              Are you sure you want to detach{" "}
              <strong className="font-semibold text-(--text)">
                &quot;{quizTitle || "Untitled Quiz"}&quot;
              </strong>{" "}
              from this lesson?
            </p>
            <p>
              The quiz will remain safely in your quiz library and can be
              re-assigned to any lesson later.
            </p>
            {deleteAssignmentMutation.isError && (
              <p className="text-red-400 font-medium pt-1">
                Failed to detach:{" "}
                {deleteAssignmentMutation.error?.message ||
                  "Something went wrong."}
              </p>
            )}
          </div>
        }
        cancelLabel="Cancel"
        confirmLabel="Detach from Lesson"
        pendingLabel="Detaching..."
        tone="danger"
      />
    </>
  );

  /**
   * The part look (the Edit lesson page and the note's builder panel): the
   * header, the questions as rows, Add question, the folded details, and
   * the settings drawn into `settingsContainer`.
   */
  const renderPartLook = () => {
    const ready = Boolean(!quizId || quiz.data || lastLoadedQuizIdRef.current);
    const openQuestion = editableQuestions.find(
      (question) => question.id === editingQuestionId,
    );
    const totalPoints = editableQuestions.reduce(
      (sum, question) => sum + question.points,
      0,
    );
    const assignedHere = Boolean(assignment && assignment.quizId === quizId);
    const publishIcon = <UploadSimple size={16} weight="bold" />;
    // The one primary action: publish what waits, or "Publish" before the
    // first publish. Disabled while nothing waits.
    const primaryAction = (() => {
      if (forNote) {
        if (!publishesQuizzes) return null;
        return renderPublishChangesButton(
          latestPublishedVersion ? "Publish changes" : "Publish",
          publishChanges,
          { disabled: !noteQuizDraft, icon: publishIcon },
        );
      }
      if (hasUnpublishedChanges || lessonOnOlderVersion) {
        if (!mayUpdateLessonVersion) return null;
        return hasUnpublishedChanges
          ? renderPublishChangesButton("Publish changes", publishChanges, {
              icon: publishIcon,
            })
          : renderPublishChangesButton(
              "Publish changes",
              () =>
                latestPublishedVersion &&
                moveLessonToVersion(latestPublishedVersion.id),
              { icon: publishIcon },
            );
      }
      if (assignedHere)
        return renderPublishChangesButton("Publish changes", publishChanges, {
          disabled: true,
          icon: publishIcon,
        });
      if (!mayPublishAndAssign) return null;
      return renderPublishChangesButton("Publish", () => publishAndAssign(), {
        pending: create.isPending || publish.isPending || assign.isPending,
        icon: publishIcon,
      });
    })();

    const visibility =
      quizId && quiz.data && publishesQuizzes ? (
        <div className="grid gap-1.5">
          <ThemedSelect
            value={quiz.data.status === "published" ? "published" : "draft"}
            onValueChange={(val) => {
              if (val !== "draft" && val !== "published") return;
              if (val === quiz.data?.status) return;
              setQuizStatus.mutate(
                { id: quizId, status: val },
                { onSuccess: () => onPublished?.() },
              );
            }}
            options={[
              ["published", "Published"],
              ["draft", "Draft (Hidden)"],
            ]}
            disabled={setQuizStatus.isPending}
            ariaLabel="Quiz visibility"
            triggerClassName="!h-9 !w-full !rounded-lg !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-(--surface) !px-3 !text-sm !font-semibold !text-(--text)"
          />
          <p className="m-0 text-xs text-(--muted)">
            Learners see the quiz only while it is published.
          </p>
        </div>
      ) : null;

    const onLesson =
      !forNote && Boolean(effectiveCourseId && effectiveLessonId);
    const freePreview = onLesson ? (
      <div className="grid gap-2.5">
        <p className="m-0 text-xs text-(--muted)">
          {lessonPreviewElsewhere ??
            "Whether people who have not joined the course can take it."}
        </p>
        <div
          hidden={!editsLessonPreview || Boolean(lessonPreviewElsewhere)}
          className="flex items-center justify-between gap-3"
        >
          <span className="text-[0.84rem] font-semibold text-(--text)">
            Free preview
          </span>
          <SettingsToggle
            checked={Boolean(currentLesson?.isPreview)}
            onChange={setLessonPreview}
            label="Toggle Free Preview"
          />
        </div>
        <p className="m-0 text-xs text-(--muted)">
          The quiz&apos;s own price is set in the course&apos;s Pricing tab.
        </p>
      </div>
    ) : null;

    const rules = onLesson ? (
      <div className="grid gap-4">
        {renderDeliveryRules(true)}
        {renderMoreRules(true)}
      </div>
    ) : null;

    const detach =
      assignment && Boolean(courseId && lessonId) && editsSettings ? (
        <Button
          variant="quiet"
          onClick={() => setShowDetachConfirm(true)}
          disabled={
            deleteAssignmentMutation.isPending || deleteQuizMutation.isPending
          }
          className="h-8.5 px-3 text-[0.8125rem]"
        >
          <X size={14} weight="bold" />
          Detach from lesson
        </Button>
      ) : null;
    const remove =
      deletesQuizzes && !forNote && quizId ? (
        <Button
          variant="danger"
          onClick={() => setShowDeleteConfirm(true)}
          disabled={
            deleteQuizMutation.isPending || deleteAssignmentMutation.isPending
          }
          className="h-8.5 px-3 text-[0.8125rem]"
        >
          <Trash size={14} weight="bold" />
          Delete quiz
        </Button>
      ) : null;

    return (
      <div data-quiz-surface="" className="text-(--text)">
        <QuizPartHeader
          title={quizTitle}
          titlePlaceholder={lessonTitle || "Untitled quiz"}
          titleEditable={editsDetails}
          onTitleChange={(value) => {
            setQuizTitle(value);
            if (quizId) scheduleAutoSaveDetails(value);
          }}
          onTitleBlur={() => {
            if (quizId) flushDetailsPersistence();
          }}
          published={quiz.data?.status === "published"}
          questionCount={editableQuestions.length}
          points={totalPoints}
          unpublishedChanges={
            hasUnpublishedChanges ||
            noteQuizHasUnpublishedChanges ||
            lessonOnOlderVersion
          }
          saveStatus={
            quizId ? (
              <AutoSaveIndicator status={detailsSaveStatus} />
            ) : createSaveStatus ? (
              <AutoSaveIndicator status={createSaveStatus} />
            ) : (
              <span role="status">Saved in this browser</span>
            )
          }
          previewHref={previewHref}
          secondaryAction={
            // A lesson's quiz is attached hidden, so it stays the lesson's
            // (it is found again through the lesson); a quiz on no lesson
            // is saved as a draft.
            onLesson ? (
              mayPublishAndAssign && !assignedHere && !version?.publishedAt ? (
                <Button
                  variant="quiet"
                  onClick={() => publishAndAssign("draft")}
                  disabled={
                    !editableQuestions.length ||
                    create.isPending ||
                    publish.isPending ||
                    assign.isPending
                  }
                >
                  Attach as draft
                </Button>
              ) : null
            ) : !quizId && createsQuizzes ? (
              <Button
                variant="quiet"
                onClick={() => persistBrowserDraft()}
                disabled={!canPersistBrowserDraft || create.isPending}
              >
                {create.isPending ? "Saving quiz..." : "Save draft"}
              </Button>
            ) : null
          }
          primaryAction={primaryAction}
        />

        <div className="max-w-230 space-y-3 px-5 pb-20 xl:px-7">
          {quiz.isLoading && !quiz.data && !lastLoadedQuizIdRef.current ? (
            <QuizAuthoringLoadingSkeleton />
          ) : null}
          {ready ? (
            <>
              <h4 className="m-0 mt-2.5 mb-3 text-[0.94rem] font-bold text-(--text)">
                Questions
              </h4>
              <QuizQuestionRows
                questions={editableQuestions.map((question) => ({
                  id: question.id,
                  summary: markdownToPlainText(stripHtml(question.prompt)),
                  questionType: question.questionType,
                  points: question.points,
                }))}
                openId={editingQuestionId}
                canEdit={editsQuestions}
                onToggle={(questionId) => {
                  const question = editableQuestions.find(
                    (item) => item.id === questionId,
                  );
                  if (question) handleToggleExpandQuestion(question);
                }}
                editor={
                  openQuestion ? (
                    <>
                      {renderQuestionEditor(openQuestion, true)}
                      <div className="flex justify-end px-4 pb-4 sm:px-5">
                        <Button
                          variant="danger"
                          disabled={deleteQuestion.isPending}
                          onClick={() => removeQuestion(openQuestion)}
                          className="h-8.5 px-3 text-[0.8125rem]"
                        >
                          <Trash size={14} weight="bold" />
                          Delete question
                        </Button>
                      </div>
                    </>
                  ) : null
                }
              />
              {editableQuestions.length ? null : (
                <div className="grid gap-1 rounded-xl bg-(--track) p-7">
                  <strong className="text-[0.94rem] text-(--text)">
                    No questions yet
                  </strong>
                  <span className="text-[0.84rem] text-(--muted)">
                    Pick a type under Add question.
                  </span>
                </div>
              )}
              {editsQuestions ? (
                <AddQuestionChoices
                  types={forNote ? NOTE_QUESTION_TYPES : undefined}
                  disabled={create.isPending}
                  onAdd={handleAddNewQuestion}
                >
                  {aiAvailable && effectiveCourseId && effectiveLessonId ? (
                    <QuizAiWriter
                      courseId={effectiveCourseId}
                      lessonId={effectiveLessonId}
                      existingPrompts={editableQuestions.map(
                        (question) => question.prompt,
                      )}
                      onResult={(result) => void addAiQuestions(result)}
                    />
                  ) : null}
                </AddQuestionChoices>
              ) : null}
              <QuizDetailsFold>
                <div
                  inert={!editsDetails}
                  className={`grid gap-3.5 ${editsDetails ? "" : "opacity-60"}`}
                >
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
                      Description
                    </span>
                    <textarea
                      value={description}
                      onChange={(event) => {
                        setDescription(event.target.value);
                        if (quizId) {
                          scheduleAutoSaveDetails(
                            undefined,
                            event.target.value,
                          );
                        }
                      }}
                      onBlur={() => {
                        if (quizId) flushDetailsPersistence();
                      }}
                      rows={2}
                      className={`${textareaClass} w-full resize-y`}
                      placeholder="What this quiz checks, in one line"
                    />
                  </label>
                  <div>
                    <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
                      Instructions
                    </span>
                    <QuizRichTextField
                      label="Quiz instructions"
                      value={instructions}
                      onChange={(val) => {
                        setInstructions(val);
                        if (quizId) {
                          scheduleAutoSaveDetails(undefined, undefined, val);
                        }
                      }}
                      documentId={`quiz-${quizId ?? "draft"}-instructions`}
                      placeholder="How to take it, for example: choose one answer for each question"
                      minHeight="min-h-20"
                    />
                  </div>
                </div>
              </QuizDetailsFold>
            </>
          ) : null}
          {quizAlerts}
        </div>

        {settingsContainer
          ? createPortal(
              <QuizSettingsBody
                visibility={visibility}
                freePreview={freePreview}
                rules={rules}
                rulesStatus={
                  quizId && onLesson ? (
                    <AutoSaveIndicator status={assignmentSaveStatus} />
                  ) : null
                }
                usedIn={usedIn}
                actions={
                  detach || remove ? (
                    <>
                      {detach}
                      {remove}
                    </>
                  ) : null
                }
              />,
              settingsContainer,
            )
          : null}
        {confirmModals}
      </div>
    );
  };

  if (look === "part") return renderPartLook();

  // Render: Unified Quiz Authoring Panel
  return (
    <div data-quiz-surface="" className="space-y-3 sm:space-y-5 text-(--text)">
      {/* Top Header Card with Quiz Selector and Back Action */}
      <ElevatedCard as="div" className="le-card px-2.5 py-2 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back to quizzes"
                className="rounded-lg p-1.5 sm:p-2 text-(--muted) hover:bg-(--hover) hover:text-(--text) transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft size={18} weight="bold" />
              </button>
            ) : null}
            <div className="min-w-0">
              {forNote ? null : (
                <p className="text-[0.65rem] sm:text-[0.68rem] font-bold uppercase tracking-[0.18em] text-(--accent)">
                  Quiz builder
                </p>
              )}
              <h2 className="mt-0.5 text-base sm:text-2xl font-bold tracking-tight text-(--text) truncate">
                {quizTitle || lessonTitle || "Untitled quiz"}
              </h2>
              <p className="mt-0.5 text-xs text-(--muted) hidden sm:block">
                Build questions, set scoring, and publish versions for course
                delivery.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
            {quizzes.isLoading && !forNote ? (
              <span role="status" aria-label="Loading quizzes">
                <LoadingSpinnerIcon size={18} />
              </span>
            ) : quizOptions.length > 0 && !forNote ? (
              // A note's quiz panel shows only the quiz its block links.
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-xs font-semibold text-(--muted) hidden md:inline">
                  Active quiz:
                </span>
                <div className="w-36 sm:w-52">
                  <ThemedSelect
                    value={quizId ?? ""}
                    onValueChange={(val) => {
                      hasExplicitlyDeletedOrDetachedRef.current = false;
                      resetEditor();
                      setQuizId(val || null);
                      if (!val) {
                        lastLoadedQuizIdRef.current = null;
                        setQuizTitle(lessonTitle ?? "");
                        setDescription("");
                        setInstructions("");
                      }
                    }}
                    options={quizOptions}
                    searchable
                    searchPlaceholder="Search quizzes..."
                    defaultLimit={5}
                    ariaLabel="Select active quiz"
                    triggerClassName="!h-8.5 sm:!h-9 !rounded-[8px] sm:!rounded-[9px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--surface-strong)_70%,var(--canvas))] !px-2.5 sm:!px-3 !text-xs sm:!text-sm !font-semibold !text-(--text) shadow-[var(--card-compact-shadow)] hover:!border-[color-mix(in_srgb,var(--text)_25%,transparent)]"
                  />
                </div>
              </div>
            ) : null}

            {quizId && quiz.data && publishesQuizzes ? (
              // Learners see a quiz only when it is published (and its
              // course's quizzes are: Extras > Notifications and quizzes).
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-xs font-semibold text-(--muted) hidden md:inline">
                  Visibility:
                </span>
                <div className="w-34 sm:w-40">
                  <ThemedSelect
                    value={
                      quiz.data.status === "published" ? "published" : "draft"
                    }
                    onValueChange={(val) => {
                      if (val !== "draft" && val !== "published") return;
                      if (val === quiz.data?.status) return;
                      setQuizStatus.mutate({ id: quizId, status: val });
                    }}
                    options={[
                      ["published", "Published"],
                      ["draft", "Draft (Hidden)"],
                    ]}
                    disabled={setQuizStatus.isPending}
                    ariaLabel="Quiz visibility"
                    triggerClassName="!h-8.5 sm:!h-9 !rounded-[8px] sm:!rounded-[9px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--surface-strong)_70%,var(--canvas))] !px-2.5 sm:!px-3 !text-xs sm:!text-sm !font-semibold !text-(--text) shadow-[var(--card-compact-shadow)] hover:!border-[color-mix(in_srgb,var(--text)_25%,transparent)]"
                  />
                </div>
              </div>
            ) : null}

            {assignment && Boolean(courseId && lessonId) && editsSettings && (
              <button
                type="button"
                onClick={() => setShowDetachConfirm(true)}
                disabled={
                  deleteAssignmentMutation.isPending ||
                  deleteQuizMutation.isPending
                }
                className="h-8.5 sm:h-9 px-3 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-[8px] sm:rounded-[9px] border border-[color-mix(in_srgb,var(--text)_20%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_85%,var(--canvas))] text-xs sm:text-sm font-semibold text-(--text) hover:bg-[color-mix(in_srgb,var(--surface)_100%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] shadow-[var(--card-compact-shadow)] transition-all cursor-pointer disabled:pointer-events-none disabled:opacity-40"
                title="Detach quiz from this lesson"
              >
                <X
                  size={14}
                  weight="bold"
                  className="shrink-0 text-(--muted)"
                />
                <span>Detach</span>
              </button>
            )}

            {deletesQuizzes && !forNote && (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                disabled={
                  !quizId ||
                  deleteQuizMutation.isPending ||
                  deleteAssignmentMutation.isPending
                }
                className="h-8.5 sm:h-9 px-3 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-[8px] sm:rounded-[9px] border border-red-500/60 bg-red-600/20 text-xs sm:text-sm font-semibold text-red-200 hover:bg-red-600 hover:text-white hover:border-red-600 shadow-[var(--card-compact-shadow)] transition-all cursor-pointer disabled:pointer-events-none disabled:opacity-40"
                title={
                  quizId
                    ? "Permanently delete this quiz"
                    : "No quiz loaded to delete"
                }
              >
                <Trash
                  size={14}
                  weight="bold"
                  className="shrink-0 text-red-400 group-hover:text-white"
                />
                <span>Delete quiz</span>
              </button>
            )}
          </div>
        </div>
      </ElevatedCard>

      {quiz.isLoading && !quiz.data && !lastLoadedQuizIdRef.current ? (
        <div className="my-8">
          <QuizAuthoringLoadingSkeleton />
        </div>
      ) : null}

      {!quizId || quiz.data || lastLoadedQuizIdRef.current ? (
        <div className="space-y-3 sm:space-y-5">
          {/* Card 1: Quiz Details */}
          <ElevatedCard as="div" className="le-card p-2.5 sm:p-6">
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-3 sm:mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-(--text) tracking-tight">
                  Assessment details
                </h3>
                <p className="mt-0.5 text-xs text-(--muted)">
                  {quizId
                    ? "Title, description, and student instructions auto-save as you type."
                    : "Your draft stays in this browser until you save or publish the quiz."}
                </p>
              </div>
              {quizId ? (
                <AutoSaveIndicator status={detailsSaveStatus} />
              ) : createSaveStatus ? (
                <AutoSaveIndicator status={createSaveStatus} />
              ) : (
                <span role="status" className="text-xs text-(--muted)">
                  Saved in this browser
                </span>
              )}
            </div>

            {/* Shown, not editable, without quiz.settings.update. */}
            <div
              inert={!editsDetails}
              className={`space-y-3 sm:space-y-4 ${editsDetails ? "" : "opacity-60"}`}
            >
              <label className="block">
                <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                  Quiz title <span className="text-(--accent)">*</span>
                </span>
                <input
                  value={quizTitle}
                  onChange={(event) => {
                    setQuizTitle(event.target.value);
                    if (quizId) {
                      scheduleAutoSaveDetails(event.target.value);
                    }
                  }}
                  onBlur={() => {
                    if (quizId) {
                      flushDetailsPersistence();
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !quizId) {
                      event.preventDefault();
                    }
                  }}
                  className={`${inputClass} w-full`}
                  placeholder="Quiz title"
                  autoFocus={!quizId && (!courseId || !lessonId)}
                />
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                  Description{" "}
                  <span className="text-(--muted) font-normal">(optional)</span>
                </span>
                <textarea
                  value={description}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    if (quizId) {
                      scheduleAutoSaveDetails(undefined, event.target.value);
                    }
                  }}
                  onBlur={() => {
                    if (quizId) {
                      flushDetailsPersistence();
                    }
                  }}
                  rows={2}
                  className={`${textareaClass} w-full resize-y`}
                  placeholder="Tell learners what this assessment covers"
                />
              </label>

              <div>
                <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                  Instructions{" "}
                  <span className="text-(--muted) font-normal">(optional)</span>
                </span>
                <QuizRichTextField
                  label="Quiz instructions"
                  value={instructions}
                  onChange={(val) => {
                    setInstructions(val);
                    if (quizId) {
                      scheduleAutoSaveDetails(undefined, undefined, val);
                    }
                  }}
                  documentId={`quiz-${quizId ?? "draft"}-instructions`}
                  placeholder="Tell learners how to complete this quiz"
                  minHeight="min-h-20"
                />
              </div>
            </div>
          </ElevatedCard>

          {/* Card 2: Questions with In-Place Curriculum-Style Accordion Authoring */}
          <ElevatedCard as="div" className="le-card p-2.5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-(--text) tracking-tight">
                  Questions ({editableQuestions.length})
                </h3>
                <p className="mt-0.5 text-xs text-(--muted)">
                  Each question can be edited in place. Click any question to
                  expand or collapse.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] px-2.5 py-0.5 sm:py-1 text-[0.7rem] sm:text-[0.72rem] font-semibold text-(--text-secondary)">
                  {editableQuestions.reduce((sum, q) => sum + q.points, 0)}{" "}
                  total points
                </span>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] px-2.5 py-0.5 sm:py-1 text-[0.7rem] sm:text-[0.72rem] font-semibold text-(--text-secondary)">
                  {hasUnpublishedChanges || noteQuizHasUnpublishedChanges
                    ? "Unpublished changes"
                    : version?.publishedAt
                      ? "Published version"
                      : "Draft version"}
                </span>
              </div>
            </div>

            <div className="space-y-2 sm:space-y-2.5">
              {editableQuestions.map((question, index) => {
                const isCurrentlyEditing = editingQuestionId === question.id;
                const typeMeta = getQuestionTypeMeta(question.questionType);
                const correctCount = question.options.filter(
                  (option) => option.isCorrect,
                ).length;
                // One line of plain text: the formatting marks of the
                // question ("**", backticks) are not part of its summary.
                const promptSummary = markdownToPlainText(
                  stripHtml(question.prompt),
                );

                return (
                  <div
                    key={question.id}
                    className={`rounded-[10px] sm:rounded-[12px] border transition-all overflow-hidden shadow-[var(--card-compact-shadow)] ${
                      isCurrentlyEditing
                        ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_4%,var(--surface))]"
                        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,var(--canvas))] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
                    }`}
                  >
                    {/* Collapsed Header: Click to expand / collapse */}
                    <div
                      className="flex items-center justify-between gap-2.5 px-3 py-2.5 sm:px-4 sm:py-3 cursor-pointer select-none"
                      onClick={() => handleToggleExpandQuestion(question)}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                        <span className="flex size-5.5 sm:size-6 shrink-0 items-center justify-center rounded-md text-(--muted) opacity-60">
                          <DotsSixVertical size={16} />
                        </span>
                        <span className="flex size-5.5 sm:size-6 shrink-0 items-center justify-center rounded-full bg-(--accent)/15 text-[0.7rem] sm:text-xs font-bold text-(--accent)">
                          {index + 1}
                        </span>
                        <p className="text-xs sm:text-sm font-semibold text-(--text) truncate">
                          {promptSummary || "Untitled question"}
                        </p>
                        {isCurrentlyEditing && (
                          <span className="rounded-full bg-(--accent)/15 px-2 py-0.5 text-[0.65rem] sm:text-[0.68rem] font-bold text-(--accent) shrink-0">
                            Editing
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <span className="rounded-md bg-[color-mix(in_srgb,var(--text)_8%,var(--surface))] px-1.5 sm:px-2 py-0.5 text-[0.7rem] font-medium text-(--text-secondary) capitalize">
                          {typeMeta.label}
                        </span>
                        <span className="rounded-md bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))] px-1.5 sm:px-2 py-0.5 text-[0.7rem] font-semibold text-(--accent)">
                          {question.points}{" "}
                          {question.points === 1 ? "pt" : "pts"}
                        </span>
                        <span className="hidden md:inline-block text-[0.72rem] text-(--muted)">
                          {question.questionType === "short_answer"
                            ? "Free response"
                            : `${correctCount} correct choice${correctCount === 1 ? "" : "s"}`}
                        </span>
                        <button
                          type="button"
                          hidden={!editsQuestions}
                          disabled={deleteQuestion.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeQuestion(question);
                          }}
                          aria-label={`Delete question ${index + 1}`}
                          className="flex size-7 items-center justify-center rounded-lg text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 transition-colors cursor-pointer disabled:opacity-40"
                          title="Delete question"
                        >
                          <Trash size={14} />
                        </button>
                        <button
                          type="button"
                          className={`flex size-7 items-center justify-center rounded-lg text-(--muted) hover:text-(--text) transition-transform duration-200 cursor-pointer ${
                            isCurrentlyEditing ? "rotate-180 text-(--text)" : ""
                          }`}
                          aria-label={
                            isCurrentlyEditing
                              ? "Collapse question"
                              : "Expand question"
                          }
                        >
                          <CaretDown size={15} weight="bold" />
                        </button>
                      </div>
                    </div>

                    {/* In-Place Expanded Editor for this question */}
                    {isCurrentlyEditing &&
                      renderQuestionEditor(question, false)}
                  </div>
                );
              })}

              {!editableQuestions.length && (
                <div className="py-7 sm:py-9 text-center text-xs sm:text-sm text-(--muted) border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))]">
                  <p className="font-semibold text-(--text-secondary)">
                    No questions added yet.
                  </p>
                  <p className="mt-1 text-xs text-(--muted)">
                    Click &quot;Add question&quot; below to add your first
                    assessment question.
                  </p>
                </div>
              )}
            </div>

            {/* Add Question Button (Course Curriculum Style) */}
            <div
              hidden={!editsQuestions}
              className="mt-3 pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
            >
              <button
                type="button"
                onClick={() => handleAddNewQuestion()}
                disabled={create.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,var(--surface))] px-3 py-1.5 text-xs font-semibold text-(--accent) hover:bg-[color-mix(in_srgb,var(--accent)_12%,var(--surface))] hover:border-(--accent) transition-all cursor-pointer disabled:opacity-50"
              >
                <Plus size={13} weight="bold" />
                <span>Add question</span>
              </button>
              {aiAvailable && effectiveCourseId && effectiveLessonId ? (
                <div className="mt-2.5">
                  <QuizAiWriter
                    courseId={effectiveCourseId}
                    lessonId={effectiveLessonId}
                    existingPrompts={editableQuestions.map(
                      (question) => question.prompt,
                    )}
                    onResult={(result) => void addAiQuestions(result)}
                  />
                </div>
              ) : null}
            </div>
          </ElevatedCard>

          {/* A note's quiz: its draft's Publish, without the lesson parts. */}
          {forNote ? (
            <ElevatedCard
              as="div"
              hidden={!noteQuizDraft || !publishesQuizzes}
              className="le-card space-y-3 p-2.5 sm:p-6"
            >
              {noteQuizHasUnpublishedChanges ? (
                <div
                  className={`flex items-start gap-2 rounded-lg border border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] px-3 py-2 text-xs font-medium ${CAUTION_TEXT}`}
                >
                  <WarningCircle
                    size={15}
                    weight="bold"
                    className="mt-px shrink-0"
                  />
                  <span>{UNPUBLISHED_CHANGES_NOTICE}</span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {renderPublishChangesButton(
                  noteQuizHasUnpublishedChanges ? "Publish changes" : "Publish",
                )}
                <p className="max-w-md text-[0.72rem] leading-relaxed text-(--muted)">
                  {noteQuizHasUnpublishedChanges
                    ? "Learners checking themselves in the note get the new questions."
                    : "Learners see the quiz in the note once it is published."}
                </p>
              </div>
            </ElevatedCard>
          ) : null}

          {/* Card 4: Course Assignment & Delivery Rules */}
          <ElevatedCard
            as="div"
            hidden={forNote}
            className="le-card p-2.5 sm:p-6"
          >
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-3 sm:mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-(--text) tracking-tight">
                  Course assignment & delivery rules
                </h3>
                <p className="mt-0.5 text-xs text-(--muted)">
                  Attach this quiz to a course lesson and configure assessment
                  delivery rules.{" "}
                  {quizId
                    ? "Changes auto-save as you type."
                    : "Changes are kept in this browser until you save the quiz."}
                </p>
              </div>
              {quizId ? (
                <AutoSaveIndicator status={assignmentSaveStatus} />
              ) : (
                <span role="status" className="text-xs text-(--muted)">
                  Saved in this browser
                </span>
              )}
            </div>

            {/* Target Course & Lesson Pickers (when in standalone mode) */}
            {!courseId || !lessonId ? (
              <div className="mb-4 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))] p-3 sm:p-4">
                <span className="block text-xs font-bold text-(--text) mb-2.5 uppercase tracking-wider">
                  Attach to Course & Lesson
                </span>
                <div className="grid gap-2.5 sm:gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                      Target course
                    </span>
                    <ThemedSelect
                      value={selectedCourseId}
                      onValueChange={(val) => {
                        setSelectedCourseId(val);
                        setSelectedLessonId("");
                      }}
                      options={courseOptions}
                      searchable
                      searchPlaceholder="Search courses..."
                      defaultLimit={5}
                      ariaLabel="Target course"
                      triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
                      Target lesson
                    </span>
                    {isLessonsLoading ? (
                      <CenteredLoadingSpinner
                        label="Loading lessons"
                        className="min-h-10 w-full"
                        size={18}
                      />
                    ) : (
                      <ThemedSelect
                        value={selectedLessonId}
                        onValueChange={(val) => {
                          if (isLessonsError) {
                            courseEditor.refetch();
                            courseOverview.refetch();
                            return;
                          }
                          setSelectedLessonId(val);
                        }}
                        options={lessonOptions}
                        searchable
                        searchPlaceholder="Search lessons..."
                        defaultLimit={10}
                        disabled={
                          !effectiveCourseId ||
                          (!isLessonsError &&
                            Boolean(courseSections) &&
                            courseSections!.every(
                              (s) => (s.lessons ?? []).length === 0,
                            ))
                        }
                        ariaLabel="Target lesson"
                        triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
                      />
                    )}
                    {isLessonsError ? (
                      <button
                        type="button"
                        onClick={() => {
                          courseEditor.refetch();
                          courseOverview.refetch();
                        }}
                        className="mt-1.5 text-xs font-medium text-amber-500 hover:text-amber-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                      >
                        Failed to load lessons. Click to retry.
                      </button>
                    ) : null}
                  </label>
                </div>
              </div>
            ) : (
              <div className="mb-4 flex items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2 text-xs font-medium text-(--text)">
                <BookOpen size={15} className="text-(--accent) shrink-0" />
                <span>
                  Attached to lesson:{" "}
                  <strong className="font-semibold text-(--text)">
                    {lessonTitle || "Course Lesson"}
                  </strong>
                </span>
              </div>
            )}

            {effectiveCourseId && effectiveLessonId ? (
              <div className="space-y-3 sm:space-y-4">
                {assignment ? (
                  assignment.quizId === quizId ? (
                    <div
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                        hasUnpublishedChanges || lessonOnOlderVersion
                          ? `border-[color-mix(in_srgb,#f59e0b_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] ${CAUTION_TEXT}`
                          : "bg-emerald-500/10 border-emerald-500/20 text-emerald-500"
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {hasUnpublishedChanges || lessonOnOlderVersion ? (
                          <WarningCircle
                            size={15}
                            weight="bold"
                            className="mt-px shrink-0"
                          />
                        ) : (
                          <CheckCircle
                            size={15}
                            weight="bold"
                            className="mt-px shrink-0"
                          />
                        )}
                        {/* Said plainly, because it was not: the banner
                            used to read "active and auto-saving" while
                            learners went on getting the old questions. */}
                        <span>
                          {hasUnpublishedChanges
                            ? UNPUBLISHED_CHANGES_NOTICE
                            : lessonOnOlderVersion
                              ? "A newer version of this quiz is published, but this lesson is still on an older one."
                              : "This quiz is assigned to this lesson, and learners get its latest published version."}
                        </span>
                      </div>
                      <button
                        type="button"
                        hidden={!editsSettings}
                        onClick={() => setShowDetachConfirm(true)}
                        disabled={deleteAssignmentMutation.isPending}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-rose-500 hover:bg-rose-500/10 cursor-pointer transition-colors shrink-0"
                        title="Detach quiz from this lesson"
                      >
                        <Trash size={12} weight="bold" />
                        <span>Detach</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-xs font-medium text-amber-500">
                      <WarningCircle
                        size={15}
                        weight="fill"
                        className="shrink-0"
                      />
                      <span>
                        This lesson currently has &quot;
                        {"quizTitle" in assignment &&
                        typeof assignment.quizTitle === "string"
                          ? assignment.quizTitle
                          : "another quiz"}
                        &quot; assigned. Assigning this quiz will replace it.
                      </span>
                    </div>
                  )
                ) : null}

                {/* The delivery rules take quiz.settings.update; without it
                    they are shown, not editable. */}
                {renderDeliveryRules(false)}

                {/* Free Preview Toggle & Standalone Pricing Note */}
                <div className="rounded-[10px] sm:rounded-[12px] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] p-3 sm:p-4 border border-[color-mix(in_srgb,var(--text)_8%,transparent)] space-y-3">
                  <div>
                    <span className="block text-xs font-bold text-(--text) tracking-tight mb-1">
                      Free Preview & Access
                    </span>
                    <p className="text-[0.7rem] sm:text-xs text-(--muted) m-0">
                      {lessonPreviewElsewhere ??
                        "Configure whether prospective learners can preview and take this quiz before purchasing."}
                    </p>
                  </div>

                  <div
                    hidden={
                      !editsLessonPreview || Boolean(lessonPreviewElsewhere)
                    }
                    className="flex items-center justify-between border border-[color-mix(in_srgb,var(--text)_10%,transparent)] rounded-[8px] px-3 py-2 bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))]"
                  >
                    <div className="pr-3">
                      <strong className="block mb-0.5 text-(--text) text-[0.88rem] font-[650]">
                        Free Preview
                      </strong>
                      <p className="m-0 text-(--muted) text-[0.78rem]">
                        Allow prospective students to view and attempt this quiz
                        before enrolling or purchasing.
                      </p>
                    </div>
                    <SettingsToggle
                      checked={Boolean(currentLesson?.isPreview)}
                      onChange={setLessonPreview}
                      label="Toggle Free Preview"
                    />
                  </div>

                  <div className="flex items-center gap-2 rounded-[8px] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-2.5 border border-[color-mix(in_srgb,var(--accent)_20%,transparent)] text-xs text-(--text-secondary)">
                    <Info
                      size={16}
                      weight="bold"
                      className="text-(--accent) shrink-0"
                    />
                    <span>
                      Standalone pricing for this quiz is configured in the
                      course <strong>Pricing</strong> tab.
                    </span>
                  </div>
                </div>

                {renderMoreRules(false)}

                <div className="pt-2 sm:pt-3 flex flex-wrap items-center gap-3">
                  {!quizId && createsQuizzes ? (
                    <Button
                      onClick={() => persistBrowserDraft()}
                      disabled={!canPersistBrowserDraft || create.isPending}
                      motion="static"
                      className="h-9.5 sm:h-10 border border-(--accent)/35 bg-(--accent)/10 px-4 sm:px-5 text-xs sm:text-sm text-(--accent) shadow-none hover:bg-(--accent)/20"
                    >
                      {create.isPending ? "Saving quiz..." : "Save draft"}
                    </Button>
                  ) : null}
                  {hasUnpublishedChanges || lessonOnOlderVersion ? (
                    <div
                      hidden={!mayUpdateLessonVersion}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2"
                    >
                      {hasUnpublishedChanges
                        ? renderPublishChangesButton("Publish changes")
                        : renderPublishChangesButton(
                            "Use latest version",
                            () =>
                              latestPublishedVersion &&
                              moveLessonToVersion(latestPublishedVersion.id),
                          )}
                      <p className="max-w-md text-[0.72rem] leading-relaxed text-(--muted)">
                        Learners who have not handed the quiz in restart on the
                        new questions. Attempts already handed in keep their
                        marks.
                      </p>
                    </div>
                  ) : assignment && assignment.quizId === quizId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-2 text-xs sm:text-sm font-semibold text-emerald-500">
                      <CheckCircle size={16} weight="bold" />
                      <span>Assigned to lesson</span>
                    </span>
                  ) : mayPublishAndAssign ? (
                    <>
                      {!version?.publishedAt ? (
                        <Button
                          variant="quiet"
                          onClick={() => publishAndAssign("draft")}
                          disabled={
                            !editableQuestions.length ||
                            create.isPending ||
                            publish.isPending ||
                            assign.isPending
                          }
                          className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
                        >
                          Attach as draft
                        </Button>
                      ) : null}
                      <Button
                        onClick={() => publishAndAssign()}
                        disabled={
                          !editableQuestions.length ||
                          create.isPending ||
                          publish.isPending ||
                          assign.isPending
                        }
                        className="h-9.5 sm:h-10 px-4 sm:px-5 font-semibold text-xs sm:text-sm"
                      >
                        {create.isPending ||
                        publish.isPending ||
                        assign.isPending ? (
                          <>
                            <CircleNotch
                              size={15}
                              className="animate-spin mr-2"
                            />
                            {create.isPending
                              ? "Saving quiz..."
                              : "Assigning..."}
                          </>
                        ) : version?.publishedAt ? (
                          "Assign to lesson"
                        ) : (
                          "Publish & assign"
                        )}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_15%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))] p-4 sm:p-5 text-center">
                <p className="text-xs sm:text-sm text-(--muted)">
                  Select a course and lesson above to attach this quiz and
                  configure delivery rules (passing score, attempts, timer,
                  etc.).
                </p>
                {!version?.publishedAt && (
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    {!quizId && createsQuizzes ? (
                      <Button
                        onClick={() => persistBrowserDraft()}
                        disabled={!canPersistBrowserDraft || create.isPending}
                        motion="static"
                        className="h-9 border border-(--accent)/35 bg-(--accent)/10 px-4 text-xs text-(--accent) shadow-none hover:bg-(--accent)/20"
                      >
                        {create.isPending ? "Saving quiz..." : "Save draft"}
                      </Button>
                    ) : null}
                    <Button
                      hidden={!mayPublishAndAssign}
                      onClick={() => publishAndAssign()}
                      disabled={
                        !editableQuestions.length ||
                        create.isPending ||
                        publish.isPending
                      }
                      className="h-9 px-4 text-xs font-semibold"
                    >
                      {create.isPending || publish.isPending ? (
                        <>
                          <CircleNotch
                            size={14}
                            className="animate-spin mr-1.5"
                          />
                          {create.isPending
                            ? "Saving quiz..."
                            : "Publishing..."}
                        </>
                      ) : quizId ? (
                        "Publish version without attaching"
                      ) : (
                        "Save & publish version"
                      )}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </ElevatedCard>
        </div>
      ) : null}

      {quizAlerts}
      {confirmModals}
    </div>
  );
}
