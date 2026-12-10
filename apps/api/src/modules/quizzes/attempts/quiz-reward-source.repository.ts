import { sql } from "kysely";
import type { DatabaseExecutor } from "@veolms/database";

/**
 * Read-only quiz outcomes for the gamification module. Quizzes own the
 * attempt and answer tables; gamification never trusts a client-reported
 * score, correctness or pass flag.
 */

export interface QuizParticipationRow {
  attemptId: string;
  userId: string;
  assignmentId: string;
  lessonId: string;
  attemptNumber: number;
  submittedAt: string;
  updatedAt: string;
}

export interface QuizAnswerCursor {
  updatedAt: string;
  answerId: string;
}

export interface QuizAttemptCursor {
  updatedAt: string;
  attemptId: string;
}

export async function listSubmittedAttempts(
  database: DatabaseExecutor,
  options: { since: Date; cursor?: QuizAttemptCursor; limit: number },
): Promise<QuizParticipationRow[]> {
  const cursor = options.cursor;
  const result = await sql<{
    attempt_id: string;
    user_id: string;
    assignment_id: string;
    lesson_id: string;
    attempt_number: number;
    submitted_at: string;
    updated_at: string;
  }>`
    select
      a.id as attempt_id,
      a.user_id,
      a.assignment_id,
      qa.lesson_id,
      a.attempt_number,
      to_char(a.submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as submitted_at,
      to_char(a.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as updated_at
    from quiz_attempts a
    join quiz_assignments qa on qa.id = a.assignment_id
    where a.submitted_at is not null
      and a.updated_at >= ${options.since}::timestamptz
      ${
        cursor
          ? sql`and (a.updated_at, a.id) >
              (${cursor.updatedAt}::timestamptz, ${cursor.attemptId}::uuid)`
          : sql``
      }
    order by a.updated_at, a.id
    limit ${options.limit}
  `.execute(database);

  return result.rows.map((row) => ({
    attemptId: row.attempt_id,
    userId: row.user_id,
    assignmentId: row.assignment_id,
    lessonId: row.lesson_id,
    attemptNumber: Number(row.attempt_number),
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  }));
}

export interface QuizFirstAttemptAnswerRow {
  answerId: string;
  attemptId: string;
  userId: string;
  assignmentId: string;
  lessonId: string;
  questionId: string;
  gradeSource: "key" | "rule";
  updatedAt: string;
  /** When the attempt was submitted; the accuracy date uses this. */
  submittedAt: string;
}

/**
 * Correct answers on the first attempt, graded by the answer key or the
 * deterministic written rule. AI-scored answers are deliberately excluded:
 * whether they should count is a product decision, and the AI score is not
 * a boolean correctness proof.
 */
export async function listFirstAttemptCorrectAnswers(
  database: DatabaseExecutor,
  options: { since: Date; cursor?: QuizAnswerCursor; limit: number },
): Promise<QuizFirstAttemptAnswerRow[]> {
  const cursor = options.cursor;
  const result = await sql<{
    answer_id: string;
    attempt_id: string;
    user_id: string;
    assignment_id: string;
    lesson_id: string;
    question_id: string;
    grade_source: "key" | "rule";
    updated_at: string;
    submitted_at: string;
  }>`
    select
      aa.id as answer_id,
      a.id as attempt_id,
      a.user_id,
      a.assignment_id,
      qa.lesson_id,
      aa.question_id,
      aa.grade_source,
      to_char(a.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as updated_at,
      to_char(a.submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as submitted_at
    from quiz_attempts a
    join quiz_assignments qa on qa.id = a.assignment_id
    join quiz_attempt_answers aa on aa.attempt_id = a.id
    where a.attempt_number = 1
      and a.status = 'graded'
      and a.submitted_at is not null
      and a.updated_at >= ${options.since}::timestamptz
      and aa.is_correct = true
      and aa.grade_source in ('key', 'rule')
      ${
        cursor
          ? sql`and (a.updated_at, aa.id) >
              (${cursor.updatedAt}::timestamptz, ${cursor.answerId}::uuid)`
          : sql``
      }
    order by a.updated_at, aa.id
    limit ${options.limit}
  `.execute(database);

  return result.rows.map((row) => ({
    answerId: row.answer_id,
    attemptId: row.attempt_id,
    userId: row.user_id,
    assignmentId: row.assignment_id,
    lessonId: row.lesson_id,
    questionId: row.question_id,
    gradeSource: row.grade_source,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
  }));
}
