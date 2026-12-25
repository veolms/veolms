import {
  checkQuizInputSchema,
  checkQuizOutputSchema,
  getHouseStandardInputSchema,
  getHouseStandardOutputSchema,
  saveQuizDraftInputSchema,
  saveQuizDraftOutputSchema,
  type CreateQuizQuestionRequest,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { validateQuestionPayload } from "../../quizzes/authoring/authoring.service.ts";
import type { GateIssue, GateResult } from "../gates/gate.ts";
import {
  checkQuizDraft,
  LONGER_BY_CHARS,
  MIN_SAME_PLACE,
  SAME_PLACE_SHARE,
} from "../gates/quiz-gate.ts";
import { WRITING_STYLE } from "../recipes/writing-style.ts";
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

/** The public quiz rules in plain words, and the shared writing style. */
export const getHouseStandard = defineTool({
  name: "get_house_standard",
  kind: "read",
  untrusted: false,
  door: "get_house_standard",
  ownership: { by: "none", why: "fixed house rules; no academy data" },
  input: getHouseStandardInputSchema,
  output: getHouseStandardOutputSchema,
  permission: "course.read",
  courseOf: () => null,
  run: async () => ({
    kind: "quiz" as const,
    floor: [
      "A single-choice question has exactly one correct option.",
      "A multiple-choice question has at least one correct option.",
      "A true/false question has exactly two options, one correct.",
      "No question repeats a question this lecture's quiz already has, published or still a draft (case, quotes and end punctuation do not count).",
      "A question whose code uses process.nextTick and promises together says whether the file is CommonJS (require) or an ES module (import): the print order differs.",
    ],
    warnings: [
      `The right answer sits in the same place (for example option A) in more than ${SAME_PLACE_SHARE * 100}% of the single-choice questions (and in ${MIN_SAME_PLACE} or more of them).`,
      `The right option is much longer than the wrong ones (nearly twice as long, and ${LONGER_BY_CHARS} or more characters longer).`,
    ],
    guidance: [
      "Ask only about what this lecture and the lectures before it teach.",
      "Each wrong option is a mistake a learner really makes.",
      "Each question has a short explanation of why the right answer is right.",
    ],
    writingStyle: WRITING_STYLE,
  }),
});

async function checkForLesson(
  services: ToolServices,
  input: { courseId: string; lessonId: string },
  questions: readonly CreateQuizQuestionRequest[],
) {
  const lesson = await requireLesson(services, input.courseId, input.lessonId);
  const live = await services.livePrompts(input.courseId, input.lessonId);
  return { lesson, check: checkQuiz(questions, live) };
}

/** Runs the quiz gate on drafted questions for a lecture. Saves nothing. */
export const checkQuizTool = defineTool({
  name: "check_quiz",
  kind: "read",
  untrusted: false,
  door: "check_draft",
  action: "quiz",
  ownership: { by: "registry" },
  input: checkQuizInputSchema,
  output: checkQuizOutputSchema,
  permission: "quiz.create",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, _actor, input) =>
    (await checkForLesson(services, input, input.questions)).check,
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
  ownership: { by: "registry" },
  touches: (_input, output) => (output.quizId ? [output.quizId] : []),
  input: saveQuizDraftInputSchema,
  output: saveQuizDraftOutputSchema,
  permission: "quiz.create",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, actor, input) => {
    // The AI's option ids mean nothing here, and a repeated one fails the insert.
    const questions = input.questions.map((question, position) => ({
      ...question,
      options: question.options.map(({ id: _id, ...option }) => option),
      position: question.position ?? position,
    }));
    // Two saves on one lecture take turns, so the second finds the first's
    // quiz, and its repeat check sees the first's questions.
    return await services.oneSaveAtATime(input.lessonId, async () => {
      const { lesson, check } = await checkForLesson(
        services,
        input,
        input.questions,
      );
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
      return { saved: true, quizId: created.id, check };
    });
  },
});
