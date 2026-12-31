import {
  checkQuizInputSchema,
  checkQuizOutputSchema,
  saveQuizDraftInputSchema,
  saveQuizDraftOutputSchema,
  type CheckQuizInput,
  type CreateQuizQuestionRequest,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { validateQuestionPayload } from "../../quizzes/authoring/authoring.service.ts";
import type { GateIssue, GateResult } from "../gates/gate.ts";
import { checkQuizDraft } from "../gates/quiz-gate.ts";
import { checkSources, keptSources } from "../gates/sources.ts";
import { requireLesson } from "./lecture.tools.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

/**
 * The quiz gate with every question's own shape: what a save would refuse
 * (the quiz editor's rules) and what repeats a live question are errors.
 * One check for Quiz AI in the app and for a teacher's own assistant.
 */
export function checkQuiz(
  questions: readonly CreateQuizQuestionRequest[],
  livePrompts: readonly string[],
): GateResult {
  const shape: GateIssue[] = [];
  questions.forEach((question, index) => {
    try {
      validateQuestionPayload(question);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      shape.push({
        index,
        message: `Question ${index + 1}: ${error.message}`,
      });
      return;
    }
    // The editor lets a true/false question keep two right options; a draft may not.
    if (
      question.questionType === "true_false" &&
      question.options.filter((option) => option.isCorrect).length !== 1
    )
      shape.push({
        index,
        message: `Question ${index + 1}: True/False questions need exactly one correct option.`,
      });
  });
  const gate = checkQuizDraft(questions, { livePrompts });
  const errors = [...shape, ...gate.errors].sort(
    (left, right) => (left.index ?? -1) - (right.index ?? -1),
  );
  return { ok: errors.length === 0, errors, warnings: gate.warnings };
}

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const example: CheckQuizInput = {
  courseId: EXAMPLE,
  lessonId: EXAMPLE,
  questions: [
    {
      questionType: "single_choice",
      prompt: "How long does setTimeout(run, 100) wait?",
      points: 1,
      options: [
        { text: "At least 100 ms", isCorrect: true },
        { text: "Exactly 100 ms", isCorrect: false },
      ],
      explanation: "Other work can hold it up.",
      source: { from: "12:40", to: "14:05" },
    },
  ],
};

async function checkForLesson(
  services: ToolServices,
  { courseId, lessonId, questions, withoutTranscript }: CheckQuizInput,
) {
  const lesson = await requireLesson(services, courseId, lessonId);
  const [live, transcript] = await Promise.all([
    services.livePrompts(courseId, lessonId),
    services.transcript(courseId, lessonId),
  ]);
  const check = checkQuiz(questions, live);
  const errors = [
    ...checkSources(
      questions.map(({ source }, index) => ({
        index,
        name: `Question ${index + 1}`,
        source,
      })),
      transcript,
      withoutTranscript,
    ),
    ...check.errors,
  ].sort((left, right) => (left.index ?? -1) - (right.index ?? -1));
  return { lesson, check: { ...check, ok: errors.length === 0, errors } };
}

/** Runs the quiz gate on drafted questions for a lecture. Saves nothing. */
export const checkQuizTool = defineTool({
  name: "check_quiz",
  kind: "read",
  untrusted: false,
  door: "check_draft",
  action: "quiz",
  help: {
    does: "Check drafted quiz questions against the rules. Saves nothing.",
    example,
  },
  ownership: { by: "registry" },
  input: checkQuizInputSchema,
  output: checkQuizOutputSchema,
  permission: "quiz.create",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, _actor, input) =>
    (await checkForLesson(services, input)).check,
});

/**
 * Saves drafted questions as a draft, after the gate. With errors nothing
 * is saved and the errors come back. A lecture with no quiz gets a new
 * draft quiz attached and hidden (as the course-wide run saves one); a
 * lecture with a quiz gets the questions added to its editable version,
 * so what learners see now stays as it is until a person publishes.
 */
export const saveQuizDraft = defineTool({
  name: "save_quiz_draft",
  kind: "change",
  untrusted: false,
  door: "save_draft",
  action: "quiz",
  help: {
    does: "Check questions and add them to the lesson's quiz as a draft (a new hidden quiz when it has none).",
    example,
  },
  ownership: { by: "registry" },
  touches: (_input, output) => (output.quizId ? [output.quizId] : []),
  input: saveQuizDraftInputSchema,
  output: saveQuizDraftOutputSchema,
  permission: "quiz.create",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, actor, input) => {
    // The AI's option ids mean nothing here, and a repeated one fails the insert.
    const questions = input.questions.map(
      ({ source: _source, ...question }, position) => ({
        ...question,
        options: question.options.map(({ id: _id, ...option }) => option),
        position: question.position ?? position,
      }),
    );
    const keep = (quizId: string) =>
      services.keepDraft(actor, {
        kind: "quiz",
        courseId: input.courseId,
        lessonId: input.lessonId,
        itemId: quizId,
        withoutTranscript: input.withoutTranscript ?? false,
        sources: keptSources(
          input.questions.map(({ prompt, source }) => ({
            item: prompt,
            source,
          })),
        ),
      });
    // Two saves on one lecture take turns, so the second finds the first's
    // quiz, and its repeat check sees the first's questions.
    return await services.oneSaveAtATime(input.lessonId, async () => {
      const { lesson, check } = await checkForLesson(services, input);
      if (!check.ok) return { saved: false, quizId: null, check };

      const existing = await services.lessonQuizId(
        input.courseId,
        input.lessonId,
      );
      if (existing) {
        // The editor's own route asks for this; `addQuestion` alone does not
        // for the quiz's creator.
        await services.assertCanManage(
          actor,
          input.courseId,
          "quiz.questions.manage",
        );
        // shortcut: one transaction per question, so a database failure midway
        // keeps the ones before it; give the quiz service a batch add if seen.
        for (const question of questions)
          await services.quizAuthoring.addQuestion(actor, existing, {
            ...question,
            position: undefined,
          });
        await keep(existing);
        return { saved: true, quizId: existing, check };
      }

      // Publish (hidden) and attach must both be allowed, or a lone quiz is left behind.
      await services.assertCanManage(actor, input.courseId, "quiz.publish");
      await services.assertCanManage(
        actor,
        input.courseId,
        "quiz.settings.update",
      );
      const created = await services.quizAuthoring.createQuizWithQuestions(
        actor,
        {
          title: input.title ?? `Quick check: ${lesson.title}`,
          description: null,
          instructions: null,
          questions,
        },
      );
      const frozen = await services.quizAuthoring.publish(
        actor,
        created.id,
        "draft",
      );
      const version = frozen.versions.filter((item) => item.publishedAt).at(-1);
      if (version)
        await services.quizAssignments.assign(
          actor,
          input.courseId,
          input.lessonId,
          { quizVersionId: version.id },
        );
      await keep(created.id);
      return { saved: true, quizId: created.id, check };
    });
  },
});
