import {
  generateQuizAiRequestSchema,
  reviseQuizQuestionAiRequestSchema,
  type CreateQuizQuestionRequest,
  type AiTier,
  type GenerateQuizAiRequest,
  type QuizAiLevel,
  type QuizAiQuestionType,
  type QuizAiStreamEvent,
  type ReviseQuizQuestionAiRequest,
} from "@veolms/contracts";
import { AppError } from "../../lib/errors.ts";
import type { AiService } from "../ai/index.ts";
import { assertCanManageCourse } from "../quizzes/shared/quiz.types.ts";
import {
  buildLectureContext,
  checkQuiz,
  listLiveQuizQuestions,
  withConfusion,
  type ConfusionService,
  type LectureContext,
  type LectureContextDeps,
} from "../veo-ai/index.ts";
import { convertQuestion, convertQuiz } from "./quiz-ai.convert.ts";
import {
  QUIZ_AI_OUTPUT_SCHEMA,
  QUIZ_AI_QUESTION_SCHEMA,
  QUIZ_AI_SYSTEM,
  QUIZ_AI_VERSION,
} from "./quiz-ai.prompt.ts";

/** Room for thinking plus up to fifteen questions with explanations. */
const MAX_TOKENS = 24_000;

/** The most questions of one list the AI is told not to repeat... */
const LIST_QUESTIONS = 40;
/** ...how much of each, so that one with a long piece of code still counts... */
const LIST_PROMPT_CHARS = 1_000;
/** ...and of all together (about 5,000 tokens). */
const LIST_CHARS = 20_000;

/** Questions the AI must not repeat, one after the other, within a budget. */
function promptList(prompts: readonly string[]) {
  let room = LIST_CHARS;
  return prompts
    .slice(0, LIST_QUESTIONS)
    .map((prompt) => `- ${prompt.slice(0, LIST_PROMPT_CHARS)}`)
    .filter((line) => (room -= line.length) >= 0)
    .join("\n");
}

type Emit = (event: QuizAiStreamEvent) => void;
type Actor = { id: string; roles: readonly string[] };

const LEVEL_WORDS: Record<QuizAiLevel, string> = {
  easy: "easy: checks the main ideas, for a student who just watched the lecture",
  mixed:
    "a mix that grows from easy to a little harder, in the order the lecture teaches",
  hard: "harder: applying the ideas to new small cases, still only from this lecture",
};

const TYPE_WORDS: Record<QuizAiQuestionType, string> = {
  single_choice: "single_choice (one right option)",
  multiple_choice: "multiple_choice (select all that apply)",
  true_false: "true_false",
};

export interface QuizAiServiceOptions extends LectureContextDeps {
  ai: AiService;
  /** What confuses the lecture's learners (their comments, quiz results). */
  confusion: ConfusionService;
}

export interface DraftedQuiz {
  title: string;
  summary: string;
  questions: CreateQuizQuestionRequest[];
  /** The lecture had little to write from. */
  thin: boolean;
  /** Things worth the teacher's look before saving; often none. */
  warnings: string[];
}

/**
 * AI writes quiz questions for a lecture. Nothing here saves anything: the
 * caller shows them in the quiz editor (one lecture) or saves them as a
 * draft quiz (a whole course).
 */
export function createQuizAiService(options: QuizAiServiceOptions) {
  const { database, ai, courseService, confusion } = options;

  async function requireManagedCourse(actor: Actor, courseId: string) {
    const course = await courseService.findCourseById(courseId);
    if (!course)
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    await assertCanManageCourse(database, actor, course, "quiz.create");
    return course;
  }

  /**
   * Writes `count` questions for a lecture, checks every one, and asks the
   * AI once more for the ones it got wrong.
   */
  async function writeQuiz(
    actor: Actor,
    context: LectureContext,
    request: ReturnType<typeof generateQuizAiRequestSchema.parse>,
    emit: Emit,
    signal: AbortSignal,
    run: {
      background?: boolean;
      subjectId?: string | null;
      /** A course-wide run's tier and effort (cheaper than one-off). */
      tier?: AiTier;
      effort?: "low" | "medium" | "high";
      effortChosen?: boolean;
      /**
       * The questions learners of this lecture can meet now (its published
       * quizzes). A drafted question that repeats one is not kept.
       */
      livePrompts?: readonly string[];
    } = {},
  ): Promise<DraftedQuiz> {
    const livePrompts = run.livePrompts ?? [];
    // The editor sends the published questions along: each is listed once.
    const listed = new Set(request.existingPrompts?.map((p) => p.trim()));
    const alsoLive = livePrompts.filter((prompt) => !listed.has(prompt.trim()));
    const wanted = [
      `\n# What to write`,
      `Number of questions: ${request.count}`,
      `Level: ${LEVEL_WORDS[request.level]}`,
      `Question types to use (only these; mix them): ${request.types.map((type) => TYPE_WORDS[type]).join(", ")}`,
      request.guidance
        ? `The teacher's own note (follow it): ${request.guidance}`
        : "",
      request.existingPrompts?.length
        ? `\nThe quiz already has these questions; do not repeat them:\n${promptList(request.existingPrompts)}`
        : "",
      alsoLive.length
        ? `\nThis lecture's published quizzes already ask these; do not repeat them:\n${promptList(alsoLive)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    let message = `${context.text}\n${wanted}`;
    let best: DraftedQuiz = {
      title: "",
      summary: "",
      questions: [],
      thin: context.thin,
      warnings: [],
    };
    for (let round = 0; round < 2; round += 1) {
      emit({
        type: "progress",
        stage: "writing",
        message:
          round === 0 ? "Writing the questions…" : "Fixing a few questions…",
        chars: 0,
      });
      let lastSent = 0;
      const { text } = await ai.runJson({
        feature: "quiz.generate",
        userId: actor.id,
        subjectId: run.subjectId ?? null,
        system: QUIZ_AI_SYSTEM,
        user: message,
        schema: QUIZ_AI_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: MAX_TOKENS,
        effort: run.effort ?? "medium",
        effortChosen: run.effortChosen,
        tier: run.tier,
        signal,
        background: run.background,
        recipeVersion: QUIZ_AI_VERSION,
        onProgress: (chars) => {
          if (chars - lastSent < 300) return;
          lastSent = chars;
          emit({
            type: "progress",
            stage: "writing",
            message: "Writing the questions…",
            chars,
          });
        },
      });
      emit({
        type: "progress",
        stage: "checking",
        message: "Checking every question…",
      });
      const converted = convertQuiz(text, {
        allowed: request.types,
        existingPrompts: [
          ...(request.existingPrompts ?? []),
          ...best.questions.map((question) => question.prompt),
        ],
      });
      // The gate's floor (the same check_quiz a teacher's own assistant
      // uses): a question the lecture already has, or one with two right
      // answers, is not kept, and the AI is asked for another in its place.
      const gate = checkQuiz(converted.questions, livePrompts);
      const refused = new Set(gate.errors.map((issue) => issue.index));
      const accepted = converted.questions.filter(
        (_, index) => !refused.has(index),
      );
      const problems = [
        ...converted.problems,
        ...gate.errors.map((issue) =>
          issue.index === null
            ? issue.message
            : `${issue.message} ("${converted.questions[issue.index]!.prompt.slice(0, 120)}")`,
        ),
      ];
      best = {
        title: best.title || converted.title,
        summary: best.summary || converted.summary,
        questions: [...best.questions, ...accepted]
          .slice(0, request.count)
          .map((question, position) => ({ ...question, position })),
        thin: context.thin,
        warnings: [],
      };
      const missing = request.count - best.questions.length;
      // Done: enough good questions, or the AI said there is nothing to ask.
      if (missing <= 0 || (problems.length === 0 && accepted.length === 0))
        break;
      if (round === 1) break;
      message = `${context.text}\n${wanted}\n\n# Write ${missing} more question(s)\nThese of your questions could not be used:\n${problems
        .map((problem) => `- ${problem}`)
        .join(
          "\n",
        )}\n\nThe questions already accepted (do not repeat them):\n${promptList(best.questions.map((question) => question.prompt))}\n\nReturn JSON with only the ${missing} new question(s).`;
    }
    if (best.questions.length === 0 && !best.summary)
      throw new AppError(
        422,
        "AI_INVALID_QUIZ",
        "The AI could not write usable questions for this lecture. Try again, or add notes to the lecture first.",
      );
    return {
      ...best,
      warnings: checkQuiz(best.questions, livePrompts).warnings.map(
        (issue) => issue.message,
      ),
    };
  }

  /**
   * The lecture as the quiz AI reads it for this run: its text with what its
   * learners find confusing added, and the questions it already has.
   */
  async function prepareLecture(
    actor: Actor,
    courseId: string,
    lessonId: string,
    signal: AbortSignal,
    /** A course-wide run's id: the summary's cost counts as its spend. */
    subjectId?: string,
  ) {
    const lecture = await buildLectureContext(
      options,
      actor,
      courseId,
      lessonId,
    );
    const [summary, live] = await Promise.all([
      confusion.summaryFor(actor, courseId, lessonId, { signal, subjectId }),
      listLiveQuizQuestions(database, courseId, lessonId),
    ]);
    return {
      context: withConfusion(lecture, summary),
      livePrompts: live.map((question) => question.prompt),
    };
  }

  /** Questions for one lecture, for the quiz editor (not saved). */
  async function draftForLecture(
    actor: Actor,
    courseId: string,
    lessonId: string,
    raw: GenerateQuizAiRequest,
    emit: Emit,
    signal: AbortSignal,
  ) {
    const request = generateQuizAiRequestSchema.parse(raw);
    await requireManagedCourse(actor, courseId);
    emit({
      type: "progress",
      stage: "context",
      message: "Reading the lecture…",
    });
    const { context, livePrompts } = await prepareLecture(
      actor,
      courseId,
      lessonId,
      signal,
    );
    const quiz = await writeQuiz(actor, context, request, emit, signal, {
      livePrompts,
    });
    emit({
      type: "done",
      title: quiz.title || `Quick check: ${context.lessonTitle}`,
      questions: quiz.questions,
      summary:
        quiz.summary ||
        `${quiz.questions.length} question${quiz.questions.length === 1 ? "" : "s"} for “${context.lessonTitle}”.`,
      ...(quiz.warnings.length > 0 ? { warnings: quiz.warnings } : {}),
    });
  }

  /** One question changed as the author asks (not saved). */
  async function reviseQuestion(
    actor: Actor,
    courseId: string,
    lessonId: string,
    raw: ReviseQuizQuestionAiRequest,
    emit: Emit,
    signal: AbortSignal,
  ) {
    const request = reviseQuizQuestionAiRequestSchema.parse(raw);
    await requireManagedCourse(actor, courseId);
    emit({
      type: "progress",
      stage: "context",
      message: "Reading the lecture…",
    });
    const context = await buildLectureContext(
      options,
      actor,
      courseId,
      lessonId,
    );
    const current = request.question;
    const type = (
      current.questionType === "short_answer"
        ? "single_choice"
        : current.questionType
    ) as QuizAiQuestionType;
    const shown = {
      type,
      prompt: current.prompt,
      explanation: current.explanation ?? "",
      options: current.options.map((option) => ({
        text: option.text,
        correct: option.isCorrect,
      })),
    };
    let message = `${context.text}\n\n# The question to change\n${JSON.stringify(shown, null, 2)}\n\n# What the teacher wants\n${request.instruction}\n\nReturn the whole changed question. Keep its type unless the teacher asks for another.`;
    for (let round = 0; round < 2; round += 1) {
      emit({
        type: "progress",
        stage: "writing",
        message: round === 0 ? "Rewriting the question…" : "Fixing it…",
      });
      const { text } = await ai.runJson({
        feature: "quiz.revise",
        userId: actor.id,
        recipeVersion: QUIZ_AI_VERSION,
        system: QUIZ_AI_SYSTEM,
        user: message,
        schema: QUIZ_AI_QUESTION_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 8_000,
        effort: "low",
        signal,
      });
      let parsed: { question?: unknown; summary?: unknown } = {};
      try {
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        parsed = {};
      }
      const result = convertQuestion(
        (parsed.question ?? {}) as Parameters<typeof convertQuestion>[0],
        ["single_choice", "multiple_choice", "true_false"],
        current.position ?? 0,
      );
      if ("question" in result) {
        emit({
          type: "done",
          title: "",
          questions: [{ ...result.question, points: current.points }],
          summary:
            typeof parsed.summary === "string" && parsed.summary.trim()
              ? parsed.summary.trim().slice(0, 500)
              : "Rewrote the question.",
        });
        return;
      }
      message = `${message}\n\nYour previous answer could not be used: ${result.problem} Return the whole corrected question.`;
    }
    throw new AppError(
      422,
      "AI_INVALID_QUIZ",
      "The AI's question was not usable. Try again with other words.",
    );
  }

  return {
    requireManagedCourse,
    prepareLecture,
    writeQuiz,
    draftForLecture,
    reviseQuestion,
  };
}

export type QuizAiService = ReturnType<typeof createQuizAiService>;
