import { z } from "zod";

import { codingExerciseKindSchema } from "../coding-practice.ts";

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

/**
 * What staff may put in a note: quizzes a note can use, and this lesson's
 * published labs.
 */
export const noteLinkOptionsSchema = z.object({
  quizzes: z.array(
    z.object({
      quizId: z.uuid(),
      title: z.string(),
      questionCount: z.number().int(),
    }),
  ),
  labs: z.array(
    z.object({
      assignmentId: z.uuid(),
      title: z.string(),
      kind: codingExerciseKindSchema,
      estimatedMinutes: z.number().int().nullable(),
      noteOnly: z.boolean(),
    }),
  ),
});
export type NoteLinkOptions = z.infer<typeof noteLinkOptionsSchema>;

/** The editor's cards: one entry per id asked for, in the order asked. */
export const noteLinksSchema = z.object({
  quizzes: z.array(
    z.object({
      quizId: z.uuid(),
      title: z.string().nullable(),
      questionCount: z.number().int().nullable(),
      problem: noteLinkProblemSchema.nullable(),
      canOpenInBuilder: z.boolean(),
    }),
  ),
  labs: z.array(
    z.object({
      assignmentId: z.uuid(),
      title: z.string().nullable(),
      kind: codingExerciseKindSchema.nullable(),
      /** Only when the lab was found. */
      noteOnly: z.boolean().optional(),
      problem: noteLinkProblemSchema.nullable(),
    }),
  ),
});
export type NoteLinks = z.infer<typeof noteLinksSchema>;
