import {
  type Quiz,
  type QuizAnswerLimits,
  type QuizQuestionCategory,
  type QuizQuestionType,
} from "@veolms/contracts";
import { CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { EyeIcon } from "@phosphor-icons/react/Eye";
import { EyeSlashIcon } from "@phosphor-icons/react/EyeSlash";
import { FileText } from "@phosphor-icons/react/FileText";
import { ListBullets } from "@phosphor-icons/react/ListBullets";
import { Question } from "@phosphor-icons/react/Question";
import { markdownToPlainText } from "../../learning/discussion-editor/types";
import { useUpdateQuizQuestion } from "../../services/quizzes/quizzes.mutations";
import { type DescribedSelectOption } from "../../components/lesson-editor/DescribedSelect";
import {
  sendableQuizOptions,
  type QuizBuilderOptionDraft,
} from "../quizBuilderDraft";

/** A note's quiz takes choice questions only. */
export const NOTE_QUESTION_TYPES: readonly QuizQuestionType[] = [
  "single_choice",
  "multiple_choice",
  "true_false",
];

/** The options a new question of each type starts with. */
export function optionsForNewQuestion(type: QuizQuestionType): OptionDraft[] {
  if (type === "short_answer") return [];
  if (type === "true_false")
    return [
      { text: "True", isCorrect: true, feedback: "" },
      { text: "False", isCorrect: false, feedback: "" },
    ];
  return initialOptions();
}

/** An assigned or note quiz whose edits wait in an unpublished draft. */
export const UNPUBLISHED_CHANGES_NOTICE =
  "Your changes are saved, but learners still get the version published before. Publish changes to give them this one.";

export type OptionDraft = QuizBuilderOptionDraft;

export interface EditableQuestion {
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
export interface QuestionSaveExtra {
  importance?: number | null;
  category?: QuizQuestionCategory | null;
  answerLimits?: QuizAnswerLimits;
}

/** One question save as it is sent: which quiz, which question, and what. */
export type QuestionSave = Parameters<
  ReturnType<typeof useUpdateQuizQuestion>["mutate"]
>[0];

export type SavedQuestion = NonNullable<
  Quiz["editableVersion"]
>["questions"][number];

/** A question's editor values, as a save sends them. */
export function questionSavePayload(fields: {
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
export function withEditableQuestions(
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

export const initialOptions = (): OptionDraft[] => [
  { text: "Option 1", isCorrect: true, feedback: "" },
  { text: "Option 2", isCorrect: false, feedback: "" },
];

/** Amber that stays readable on every palette, light and dark. */
export const CAUTION_TEXT = "text-[color-mix(in_srgb,#f59e0b_52%,var(--text))]";

export const inputClass =
  "h-9 sm:h-10 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-2.5 sm:px-3.5 text-xs sm:text-sm text-(--text) outline-none transition-all placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

export const textareaClass =
  "rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-xs sm:text-sm text-(--text) outline-none transition-all placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";

export const QUESTION_TYPES: readonly {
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
export const ANSWER_LIMIT_FIELDS: readonly {
  field: keyof QuizAnswerLimits;
  label: string;
}[] = [
  { field: "minLength", label: "Minimum characters" },
  { field: "maxLength", label: "Maximum characters" },
];

export function getQuestionTypeMeta(type: QuizQuestionType) {
  return (
    QUESTION_TYPES.find((qt) => qt.type === type) ?? {
      type,
      label: type.replaceAll("_", " "),
      description: "",
      icon: Question,
    }
  );
}

export function stripHtml(html: string) {
  return html.replace(/<[^>]*>/g, "").trim();
}

/** A piece of a question's text: words, or a block of code as it was typed. */
export type QuestionTextPart = { text: string; code: boolean };

/**
 * A question's words without their formatting marks. Code stays as it is:
 * "i < 3; i++" is not an HTML tag, and "a * b" is not bold.
 */
export function questionTextParts(prompt: string): QuestionTextPart[] {
  const code: QuestionTextPart[] = [];
  const marked = prompt.replace(
    /```[^\n]*\n([\s\S]*?)```|`([^`\n]+)`/g,
    (_all, block?: string, inline?: string) => {
      code.push({
        text: block?.trimEnd() ?? inline ?? "",
        code: block !== undefined,
      });
      return `\uE000${code.length - 1}\uE001`;
    },
  );
  const parts: QuestionTextPart[] = [];
  markdownToPlainText(stripHtml(marked))
    .split(/\uE000(\d+)\uE001/)
    .forEach((piece, at) => {
      const part = at % 2 ? code[Number(piece)]! : { text: piece, code: false };
      const last = parts.at(-1);
      if (part.code || !last || last.code) parts.push({ ...part });
      else last.text += part.text;
    });
  return parts
    .map((part) => (part.code ? part : { ...part, text: part.text.trim() }))
    .filter((part) => part.text);
}

/** The same as one plain text, for a row or a name. */
export const questionPlainText = (prompt: string) =>
  questionTextParts(prompt)
    .map((part) => part.text)
    .join("\n");

export type FeedbackMode = "after_submit" | "after_attempt" | "never";

/** When learners see which answers were right, each with the line that explains it. */
export const FEEDBACK_MODE_OPTIONS: readonly DescribedSelectOption<FeedbackMode>[] =
  [
    {
      value: "after_submit",
      label: "After submission",
      description: "Answers show once the quiz is submitted",
      icon: <EyeIcon size={14} aria-hidden="true" />,
    },
    {
      value: "after_attempt",
      label: "After each attempt",
      description: "Answers show after every try",
      icon: <EyeIcon size={14} aria-hidden="true" />,
    },
    {
      value: "never",
      label: "Never show answer review",
      description: "Learners never see the right answers",
      icon: <EyeSlashIcon size={14} aria-hidden="true" />,
    },
  ];

/**
 * Says where a validation issue is, from its path ("/questions/1/options/0/
 * text"). The message that comes with it describes the value, not the field.
 */
export function describeQuizIssue(path: unknown): string | null {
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

export function quizErrorMessage(error: unknown) {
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

export function toDateTimeLocal(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
