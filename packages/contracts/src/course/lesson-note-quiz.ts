import { z } from "zod";

/**
 * A quiz placed inside a lesson note. Learners check one question at a time
 * and nothing is stored. The quiz a note shows never carries the answer key:
 * no `isCorrect` and no option `feedback`.
 */

export const noteLinkProblemSchema = z.enum([
  "graded",
  "unpublished",
  "deleted",
  "too_many_questions",
  "short_answer",
  "other_lesson",
  "duplicate",
]);
export type NoteLinkProblem = z.infer<typeof noteLinkProblemSchema>;

export const noteQuizSchema = z.object({
  quizId: z.uuid(),
  title: z.string(),
  questions: z.array(
    z.object({
      id: z.uuid(),
      type: z.enum(["single_choice", "multiple_choice", "true_false"]),
      prompt: z.string(),
      options: z.array(z.object({ id: z.uuid(), text: z.string() })),
    }),
  ),
});
export type NoteQuiz = z.infer<typeof noteQuizSchema>;

export const noteQuizCheckRequestSchema = z.object({
  questionId: z.uuid(),
  optionIds: z.array(z.uuid()).min(1).max(10),
});
export type NoteQuizCheckRequest = z.infer<typeof noteQuizCheckRequestSchema>;

export const noteQuizCheckResponseSchema = z.object({
  correct: z.boolean(),
  reason: z.string().nullable(),
  missedRight: z.boolean(),
});
export type NoteQuizCheckResponse = z.infer<typeof noteQuizCheckResponseSchema>;
