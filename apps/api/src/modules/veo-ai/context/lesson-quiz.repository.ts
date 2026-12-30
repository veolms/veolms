import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

/** A question learners of a lecture can meet now, and how they answer it. */
export interface LiveQuizQuestion {
  id: string;
  prompt: string;
  /** Finished answers that were marked right or wrong. */
  answered: number;
  wrong: number;
  /** Text of the wrong option picked most; null when none or a written answer. */
  topWrongOption: string | null;
}

/** Attempts that are over: their answers are final. */
const FINISHED = ["submitted", "graded"] as const;

/**
 * The questions of every published quiz attached to a lecture, with how
 * many finished answers each has, how many were wrong, and which wrong
 * option was picked most. Counted in the database: a popular lecture has
 * far too many answers to read row by row.
 */
export async function listLiveQuizQuestions(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
): Promise<LiveQuizQuestion[]> {
  const questions = await database
    .selectFrom("quiz_assignments as assignment")
    .innerJoin("quizzes as quiz", "quiz.id", "assignment.quiz_id")
    .innerJoin(
      "quiz_questions as question",
      "question.quiz_version_id",
      "assignment.quiz_version_id",
    )
    .select([
      "question.id",
      "question.prompt",
      "assignment.id as assignment_id",
    ])
    .where("assignment.course_id", "=", courseId)
    .where("assignment.lesson_id", "=", lessonId)
    .where("assignment.deleted_at", "is", null)
    .where("quiz.status", "=", "published")
    .where("quiz.deleted_at", "is", null)
    .where("question.deleted_at", "is", null)
    .orderBy("assignment.created_at")
    .orderBy("question.position")
    .execute();
  if (questions.length === 0) return [];

  const questionIds = [...new Set(questions.map((row) => row.id))];
  const assignmentIds = [...new Set(questions.map((row) => row.assignment_id))];

  const counts = await database
    .selectFrom("quiz_attempt_answers as answer")
    .innerJoin("quiz_attempts as attempt", "attempt.id", "answer.attempt_id")
    .select([
      "answer.question_id",
      sql<string>`count(*)`.as("answered"),
      sql<string>`count(*) filter (where answer.is_correct = false)`.as(
        "wrong",
      ),
    ])
    .where("answer.question_id", "in", questionIds)
    .where("attempt.assignment_id", "in", assignmentIds)
    .where("attempt.status", "in", [...FINISHED])
    .where("answer.is_correct", "is not", null)
    .groupBy("answer.question_id")
    .execute();

  // Wrong answers only, and of those the options that are themselves wrong
  // (a wrong multiple-choice answer may also hold a right option).
  const picks = await sql<{ question_id: string; option_text: string }>`
    select answer.question_id, choice.option_text
    from quiz_attempt_answers as answer
    join quiz_attempts as attempt on attempt.id = answer.attempt_id
    cross join lateral jsonb_array_elements_text(
      case
        when jsonb_typeof(answer.response_value -> 'selectedOptionIds') = 'array'
          then answer.response_value -> 'selectedOptionIds'
        else '[]'::jsonb
      end
    ) as picked (option_id)
    join quiz_question_options as choice
      on choice.id::text = picked.option_id
      and choice.question_id = answer.question_id
    where answer.question_id in (${sql.join(questionIds)})
      and attempt.assignment_id in (${sql.join(assignmentIds)})
      and attempt.status in (${sql.join([...FINISHED])})
      and answer.is_correct = false
      and choice.is_correct = false
    group by answer.question_id, choice.option_text
    order by count(*) desc, choice.option_text
  `.execute(database);

  const countOf = new Map(counts.map((row) => [row.question_id, row]));
  const topWrong = new Map<string, string>();
  for (const row of picks.rows)
    if (!topWrong.has(row.question_id))
      topWrong.set(row.question_id, row.option_text);

  const seen = new Set<string>();
  return questions
    .filter((row) => !seen.has(row.id) && seen.add(row.id))
    .map((row) => ({
      id: row.id,
      prompt: row.prompt,
      answered: Number(countOf.get(row.id)?.answered ?? 0),
      wrong: Number(countOf.get(row.id)?.wrong ?? 0),
      topWrongOption: topWrong.get(row.id) ?? null,
    }));
}
