import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Insertable, type Updateable } from "kysely";
import { isOpenFreeCourse } from "../../access/index.ts";

const QUIZ_COLUMNS = [
  "id",
  "academy_id",
  "creator_id",
  "title",
  "description",
  "status",
] as const;

/** Every column of an assignment that a presenter or a rule reads. */
const ASSIGNMENT_COLUMNS = [
  "id",
  "quiz_id",
  "quiz_version_id",
  "course_id",
  "lesson_id",
  "required",
  "pass_percentage",
  "max_attempts",
  "time_limit_seconds",
  "shuffle_questions",
  "shuffle_options",
  "feedback_mode",
  "available_from",
  "available_until",
  "deleted_at",
] as const;

export async function findQuiz(database: DatabaseExecutor, quizId: string) {
  return await database
    .selectFrom("quizzes")
    .select(QUIZ_COLUMNS)
    .where("id", "=", quizId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/** As `findQuiz`, a deleted quiz included: what a restore starts from. */
export async function findQuizWithDeleted(
  database: DatabaseExecutor,
  quizId: string,
) {
  return await database
    .selectFrom("quizzes")
    .select([...QUIZ_COLUMNS, "deleted_at"])
    .where("id", "=", quizId)
    .executeTakeFirst();
}

/** Batch lookup so list endpoints avoid one query per assignment. */
export async function listQuizzesByIds(
  database: DatabaseExecutor,
  quizIds: readonly string[],
) {
  if (quizIds.length === 0) return [];
  return await database
    .selectFrom("quizzes")
    .select(["id", "title", "creator_id", "status"])
    .where("id", "in", quizIds)
    .where("deleted_at", "is", null)
    .execute();
}

/**
 * Of these courses, those whose quizzes are kept in draft (the course's
 * "Quizzes" switch off). A course with no settings row shows its quizzes.
 */
export async function listCoursesWithQuizzesInDraft(
  database: DatabaseExecutor,
  courseIds: readonly string[],
): Promise<Set<string>> {
  if (courseIds.length === 0) return new Set();
  const rows = await database
    .selectFrom("course_settings")
    .select("course_id")
    .where("course_id", "in", courseIds)
    .where("quizzes_published", "=", false)
    .execute();
  return new Set(rows.map((row) => row.course_id));
}

/** A quiz's status, or null when it does not exist (or was deleted). */
export async function findQuizStatus(
  database: DatabaseExecutor,
  quizId: string,
) {
  const row = await database
    .selectFrom("quizzes")
    .select("status")
    .where("id", "=", quizId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return row?.status ?? null;
}

export async function listLessonsByIds(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
) {
  if (lessonIds.length === 0) return [];
  return await database
    .selectFrom("course_lessons")
    .select(["id", "course_id", "section_id", "title", "is_published"])
    .where("id", "in", lessonIds)
    .where("deleted_at", "is", null)
    .execute();
}

/**
 * Titles of the courses among these that a learner can still be shown, in
 * one query: published ones and archived ones. Whether the learner holds an
 * archived course is the caller's to have established.
 */
export async function listLearnerCourseTitles(
  database: DatabaseExecutor,
  courseIds: readonly string[],
) {
  if (courseIds.length === 0) return [];
  return await database
    .selectFrom("courses")
    .select(["id", "title"])
    .where("id", "in", courseIds)
    .where("status", "in", ["published", "archived"])
    .where("deleted_at", "is", null)
    .execute();
}

/** Which quizzes an author sees: their own, or the whole academy's. */
export type QuizOwnerScope = { creatorId: string } | { academyId: string };

/** Ids and titles only, for reports that just need to name each quiz. */
export async function listQuizTitles(
  database: DatabaseExecutor,
  scope: QuizOwnerScope,
) {
  let query = database
    .selectFrom("quizzes")
    .select(["id", "title", "status"])
    .where("deleted_at", "is", null);
  query =
    "creatorId" in scope
      ? query.where("creator_id", "=", scope.creatorId)
      : query.where("academy_id", "=", scope.academyId);
  return await query.orderBy("updated_at", "desc").execute();
}

/**
 * The quiz library: one row per quiz with the question count of its newest
 * version and how many versions are published. Counted in the database so
 * the list never loads question or option rows.
 */
export async function listQuizSummaries(
  database: DatabaseExecutor,
  scope: QuizOwnerScope,
) {
  let query = database
    // Every quiz a published note links: a quiz block anywhere in the copy
    // learners read (inside toggles, ideas and their folds too). Read once
    // for the whole list, not once per quiz. A deleted lesson's or course's
    // notes stay in the table but no learner reaches them, so they don't count.
    .with("note_quizzes", (db) =>
      db
        .selectFrom("course_lesson_notes as n")
        .innerJoin("course_lessons as l", "l.id", "n.lesson_id")
        .innerJoin("courses as c", "c.id", "l.course_id")
        .select(
          sql<string>`jsonb_path_query(n.published_doc, 'lax $.** ? (@.type == "quiz").quizId') #>> '{}'`.as(
            "quiz_id",
          ),
        )
        .where("n.published_doc", "is not", null)
        .where("n.deleted_at", "is", null)
        .where("l.deleted_at", "is", null)
        .where("c.deleted_at", "is", null)
        .distinct(),
    )
    .selectFrom("quizzes as q")
    .leftJoin("note_quizzes as nq", (join) =>
      join.on(sql<boolean>`nq.quiz_id = q.id::text`),
    )
    .select((eb) => [
      "q.id",
      "q.title",
      "q.status",
      "q.updated_at",
      eb
        .selectFrom("quiz_versions as v")
        .select(({ fn }) => fn.countAll<string>().as("count"))
        .whereRef("v.quiz_id", "=", "q.id")
        .where("v.published_at", "is not", null)
        .as("published_version_count"),
      eb
        .selectFrom("quiz_questions as qq")
        .select(({ fn }) => fn.countAll<string>().as("count"))
        .where("qq.deleted_at", "is", null)
        .where((inner) =>
          inner(
            "qq.quiz_version_id",
            "=",
            inner
              .selectFrom("quiz_versions as latest")
              .select("latest.id")
              .whereRef("latest.quiz_id", "=", "q.id")
              .orderBy("latest.version_number", "desc")
              .limit(1),
          ),
        )
        .as("question_count"),
      // A published note links it (the set is found once, above).
      sql<boolean>`nq.quiz_id is not null`.as("in_note"),
    ])
    .where("q.deleted_at", "is", null);
  query =
    "creatorId" in scope
      ? query.where("q.creator_id", "=", scope.creatorId)
      : query.where("q.academy_id", "=", scope.academyId);
  return await query.orderBy("q.updated_at", "desc").execute();
}

export async function findVersion(
  database: DatabaseExecutor,
  versionId: string,
) {
  return await database
    .selectFrom("quiz_versions")
    .select(["id", "quiz_id", "published_at"])
    .where("id", "=", versionId)
    .executeTakeFirst();
}

export async function listVersions(database: DatabaseExecutor, quizId: string) {
  return await database
    .selectFrom("quiz_versions")
    .select(["id", "version_number", "instructions", "published_at"])
    .where("quiz_id", "=", quizId)
    .orderBy("version_number", "asc")
    .execute();
}

export async function findLatestVersion(
  database: DatabaseExecutor,
  quizId: string,
  published: boolean,
) {
  let query = database
    .selectFrom("quiz_versions")
    .select("id")
    .where("quiz_id", "=", quizId);
  query = published
    ? query.where("published_at", "is not", null)
    : query.where("published_at", "is", null);
  return await query.orderBy("version_number", "desc").executeTakeFirst();
}

export async function insertVersion(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_versions"]>,
) {
  return await database
    .insertInto("quiz_versions")
    .values(values)
    .returning("id")
    .executeTakeFirstOrThrow();
}

export async function insertQuiz(
  database: DatabaseExecutor,
  values: Insertable<Database["quizzes"]>,
) {
  await database.insertInto("quizzes").values(values).execute();
}

export async function updateQuiz(
  database: DatabaseExecutor,
  quizId: string,
  values: Updateable<Database["quizzes"]>,
) {
  return await database
    .updateTable("quizzes")
    .set({ ...values, updated_at: new Date() })
    .where("id", "=", quizId)
    .returning("id")
    .executeTakeFirstOrThrow();
}

/**
 * Takes the quiz's row for this transaction. Publish and hide take it first,
 * so they work one at a time per quiz and each reads what the other left.
 */
export async function lockQuiz(database: DatabaseExecutor, quizId: string) {
  return await database
    .selectFrom("quizzes")
    .select("id")
    .where("id", "=", quizId)
    .where("deleted_at", "is", null)
    .forUpdate()
    .executeTakeFirst();
}

export async function softDeleteQuiz(
  database: DatabaseExecutor,
  quizId: string,
  deletedAt: Date,
) {
  // The status is kept (`deleted_at` hides the quiz), so a restore brings it
  // back shown or hidden as it was. Quizzes deleted before that are
  // "archived".
  return await database
    .updateTable("quizzes")
    .set({ deleted_at: deletedAt, updated_at: deletedAt })
    .where("id", "=", quizId)
    // A quiz a delete has just finished with keeps that delete's time, which
    // its links and lessons carry, so a restore finds them.
    .where("deleted_at", "is", null)
    .execute();
}

/**
 * The deleted quiz, locked until the restore commits; undefined when it is
 * not deleted, so a restore sent twice finds nothing the second time.
 */
export async function lockDeletedQuiz(
  database: DatabaseExecutor,
  quizId: string,
) {
  return await database
    .selectFrom("quizzes")
    .select(["status", "deleted_at"])
    .where("id", "=", quizId)
    .where("deleted_at", "is not", null)
    .forUpdate()
    .executeTakeFirst();
}

/** Brings a deleted quiz back, shown to learners or kept as a draft. */
export async function restoreQuiz(
  database: DatabaseExecutor,
  quizId: string,
  status: "draft" | "published",
) {
  await database
    .updateTable("quizzes")
    .set({ status, deleted_at: null, updated_at: new Date() })
    .where("id", "=", quizId)
    .where("deleted_at", "is not", null)
    .execute();
}

export async function updateVersion(
  database: DatabaseExecutor,
  versionId: string,
  values: Updateable<Database["quiz_versions"]>,
) {
  return await database
    .updateTable("quiz_versions")
    .set(values)
    .where("id", "=", versionId)
    .returning("id")
    .executeTakeFirstOrThrow();
}

/** A version's questions as the author works on them, answer key included. */
export async function listQuestions(
  database: DatabaseExecutor,
  versionId: string,
) {
  return await database
    .selectFrom("quiz_questions")
    .select([
      "id",
      "question_type",
      "prompt",
      "points",
      "position",
      "configuration",
      "explanation",
      "importance",
      "category",
    ])
    .where("quiz_version_id", "=", versionId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .execute();
}

export async function countQuestions(
  database: DatabaseExecutor,
  versionId: string,
): Promise<number> {
  const row = await database
    .selectFrom("quiz_questions")
    .select(({ fn }) => fn.countAll<string>().as("count"))
    .where("quiz_version_id", "=", versionId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(row?.count ?? 0);
}

export async function listQuestionsByIds(
  database: DatabaseExecutor,
  versionId: string,
  ids: readonly string[],
) {
  if (ids.length === 0) return [];
  return await database
    .selectFrom("quiz_questions")
    .select([
      "id",
      "question_type",
      "prompt",
      "points",
      "position",
      "configuration",
      "explanation",
      "importance",
      "category",
    ])
    .where("quiz_version_id", "=", versionId)
    .where("id", "in", ids)
    .where("deleted_at", "is", null)
    .execute();
}

/**
 * Questions as a learner sees them during an attempt, in authored order.
 * No explanation, and of the configuration only the answer limits: nothing
 * else in it belongs on an open attempt.
 */
export async function listAttemptQuestions(
  database: DatabaseExecutor,
  versionId: string,
) {
  return await database
    .selectFrom("quiz_questions")
    .select([
      "id",
      "question_type",
      "prompt",
      "points",
      "importance",
      "category",
      sql<unknown>`configuration->'answerLimits'`.as("answer_limits"),
    ])
    .where("quiz_version_id", "=", versionId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .execute();
}

/**
 * Just enough of the answered questions to check an answer's shape and, for
 * a written answer, its length.
 */
export async function listQuestionTypesByIds(
  database: DatabaseExecutor,
  versionId: string,
  ids: readonly string[],
) {
  if (ids.length === 0) return [];
  return await database
    .selectFrom("quiz_questions")
    .select([
      "id",
      "question_type",
      sql<unknown>`configuration->'answerLimits'`.as("answer_limits"),
    ])
    .where("quiz_version_id", "=", versionId)
    .where("id", "in", ids)
    .where("deleted_at", "is", null)
    .execute();
}

/**
 * Questions for grading an attempt and showing its result. The prompt is
 * read only when the result lists answers, the explanation only when the
 * answers are revealed.
 */
export async function listGradingQuestions(
  database: DatabaseExecutor,
  versionId: string,
  include: { prompt: boolean; explanation: boolean },
) {
  return await database
    .selectFrom("quiz_questions")
    .select([
      "id",
      "question_type",
      "points",
      "importance",
      "category",
      sql<unknown>`configuration->'answerLimits'`.as("answer_limits"),
    ])
    .$if(include.prompt, (qb) => qb.select("prompt"))
    .$if(include.explanation, (qb) => qb.select("explanation"))
    .where("quiz_version_id", "=", versionId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .execute();
}

/** Options as the author works on them, answer key included. */
export async function listOptions(
  database: DatabaseExecutor,
  questionIds: readonly string[],
) {
  if (questionIds.length === 0) return [];
  return await database
    .selectFrom("quiz_question_options")
    .select([
      "id",
      "question_id",
      "option_text",
      "is_correct",
      "feedback",
      "weight",
      "position",
    ])
    .where("question_id", "in", questionIds)
    .orderBy("position", "asc")
    .execute();
}

/** Options as a learner sees them during an attempt: never the answer key. */
export async function listAttemptOptions(
  database: DatabaseExecutor,
  questionIds: readonly string[],
) {
  if (questionIds.length === 0) return [];
  return await database
    .selectFrom("quiz_question_options")
    .select(["id", "question_id", "option_text"])
    .where("question_id", "in", questionIds)
    .orderBy("position", "asc")
    .execute();
}

/** Which option belongs to which question, to validate a saved answer. */
export async function listOptionRefs(
  database: DatabaseExecutor,
  questionIds: readonly string[],
) {
  if (questionIds.length === 0) return [];
  return await database
    .selectFrom("quiz_question_options")
    .select(["id", "question_id"])
    .where("question_id", "in", questionIds)
    .execute();
}

/**
 * Options with the answer key, for grading and for a closed attempt's
 * result. Each option's reason is read only when the result will show it.
 */
export async function listKeyOptions(
  database: DatabaseExecutor,
  questionIds: readonly string[],
  include: { feedback: boolean } = { feedback: false },
) {
  if (questionIds.length === 0) return [];
  return await database
    .selectFrom("quiz_question_options")
    .select(["id", "question_id", "option_text", "is_correct"])
    .$if(include.feedback, (qb) => qb.select("feedback"))
    .where("question_id", "in", questionIds)
    .orderBy("position", "asc")
    .execute();
}

export async function insertQuestion(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_questions"]>,
) {
  await database.insertInto("quiz_questions").values(values).execute();
}

export async function insertQuestions(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_questions"]>[],
) {
  if (values.length === 0) return;
  await database.insertInto("quiz_questions").values(values).execute();
}

export async function updateQuestion(
  database: DatabaseExecutor,
  questionId: string,
  values: Updateable<Database["quiz_questions"]>,
) {
  return await database
    .updateTable("quiz_questions")
    .set({ ...values, updated_at: new Date() })
    .where("id", "=", questionId)
    .where("deleted_at", "is", null)
    .returning("id")
    .executeTakeFirstOrThrow();
}

export async function softDeleteQuestion(
  database: DatabaseExecutor,
  questionId: string,
) {
  await database
    .updateTable("quiz_questions")
    .set({ deleted_at: new Date(), updated_at: new Date() })
    .where("id", "=", questionId)
    .execute();
}

/** A question of this quiz, deleted or not, with its version. */
export async function findQuestionWithDeleted(
  database: DatabaseExecutor,
  quizId: string,
  questionId: string,
) {
  return await database
    .selectFrom("quiz_questions")
    .innerJoin(
      "quiz_versions",
      "quiz_versions.id",
      "quiz_questions.quiz_version_id",
    )
    .select([
      "quiz_questions.id",
      "quiz_questions.quiz_version_id",
      "quiz_questions.position",
      "quiz_questions.prompt",
      "quiz_questions.deleted_at",
      "quiz_versions.published_at",
    ])
    .where("quiz_versions.quiz_id", "=", quizId)
    .where("quiz_questions.id", "=", questionId)
    .executeTakeFirst();
}

/**
 * The copies made of a question in this quiz's later versions (a copy
 * records the id it was made from), deleted ones included, each with
 * whether its version is published.
 */
export async function listQuestionCopies(
  database: DatabaseExecutor,
  quizId: string,
  questionId: string,
) {
  return await database
    .selectFrom("quiz_questions")
    .innerJoin(
      "quiz_versions",
      "quiz_versions.id",
      "quiz_questions.quiz_version_id",
    )
    .select([
      "quiz_questions.id",
      "quiz_questions.deleted_at",
      "quiz_versions.published_at",
    ])
    .where("quiz_versions.quiz_id", "=", quizId)
    .where(
      sql<string>`quiz_questions.configuration->>'sourceQuestionId'`,
      "=",
      questionId,
    )
    .execute();
}

/** A version's questions, deleted ones included, in authored order. */
export async function listQuestionsWithDeleted(
  database: DatabaseExecutor,
  versionId: string,
) {
  return await database
    .selectFrom("quiz_questions")
    .select(["id", "position", "prompt", "configuration", "deleted_at"])
    .where("quiz_version_id", "=", versionId)
    .orderBy("position", "asc")
    .execute();
}

/**
 * Keeps the question's place, unless a live question took it since: then it
 * goes after the last one (the same rule as a restored section or lesson).
 */
export async function restoreQuestion(
  database: DatabaseExecutor,
  questionId: string,
) {
  await sql`
    update quiz_questions q set deleted_at = null, updated_at = ${new Date()},
      position = case
        when exists (select 1 from quiz_questions o
          where o.quiz_version_id = q.quiz_version_id and o.deleted_at is null
            and o.id <> q.id and o.position = q.position)
        then (select coalesce(max(o.position), -1) + 1 from quiz_questions o
          where o.quiz_version_id = q.quiz_version_id and o.deleted_at is null
            and o.id <> q.id)
        else q.position end
    where q.id = ${questionId}`.execute(database);
}

export async function insertOptions(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_question_options"]>[],
) {
  if (values.length === 0) return;
  await database.insertInto("quiz_question_options").values(values).execute();
}

export async function deleteOptions(
  database: DatabaseExecutor,
  questionId: string,
) {
  await database
    .deleteFrom("quiz_question_options")
    .where("question_id", "=", questionId)
    .execute();
}

export async function findAssignment(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  return await database
    .selectFrom("quiz_assignments")
    .select(ASSIGNMENT_COLUMNS)
    .where("id", "=", assignmentId)
    .executeTakeFirst();
}

/**
 * Locks a live assignment against removal until the transaction ends, and
 * says whether it is still live. A removal waits for the lock holder.
 */
export async function lockLiveAssignment(
  database: DatabaseExecutor,
  assignmentId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("quiz_assignments")
    .select("id")
    .where("id", "=", assignmentId)
    .where("deleted_at", "is", null)
    .forShare()
    .executeTakeFirst();
  return Boolean(row);
}

export async function lessonHasAssignment(
  database: DatabaseExecutor,
  lessonId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("quiz_assignments")
    .select("id")
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Boolean(row);
}

export async function listAssignmentsForCourse(
  database: DatabaseExecutor,
  courseId: string,
) {
  return await database
    .selectFrom("quiz_assignments")
    .select(ASSIGNMENT_COLUMNS)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .orderBy("created_at", "asc")
    .execute();
}

/** What the learner's quiz list shows of each assignment. */
export async function listAssignmentsForCourses(
  database: DatabaseExecutor,
  courseIds: readonly string[],
) {
  if (courseIds.length === 0) return [];
  return await database
    .selectFrom("quiz_assignments")
    .select([
      "id",
      "quiz_id",
      "course_id",
      "lesson_id",
      "max_attempts",
      "pass_percentage",
      "available_from",
      "available_until",
    ])
    .where("course_id", "in", courseIds)
    .where("deleted_at", "is", null)
    .orderBy("created_at", "asc")
    .execute();
}

/**
 * Whether a course's quizzes are open to any signed-in learner: it is
 * published, free, and not access-restricted. A restricted course needs a
 * grant even when it costs nothing; being free alone used to be enough, so a
 * restricted free course's quizzes were open to everyone.
 */
export async function isPublishedFreeCourse(
  database: DatabaseExecutor,
  courseId: string,
) {
  const row = await database
    .selectFrom("courses")
    .innerJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .select([
      "courses.status",
      "course_pricing.pricing_type",
      "course_access_rules.access_type",
    ])
    .where("courses.id", "=", courseId)
    .where("courses.deleted_at", "is", null)
    .executeTakeFirst();
  return (
    row?.status === "published" &&
    isOpenFreeCourse({
      pricing_type: row.pricing_type,
      access_type: row.access_type,
    })
  );
}

export async function listPublishedFreeCourseIds(database: DatabaseExecutor) {
  const rows = await database
    .selectFrom("courses")
    .innerJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .select("courses.id")
    .where("courses.status", "=", "published")
    .where("courses.deleted_at", "is", null)
    .where("course_pricing.pricing_type", "=", "free")
    // Same rule as isPublishedFreeCourse: restricted courses are left out.
    .where((eb) =>
      eb.or([
        eb("course_access_rules.access_type", "is", null),
        eb("course_access_rules.access_type", "!=", "restricted"),
      ]),
    )
    .execute();
  return rows.map((row) => row.id);
}

export async function listAssignmentsForQuizzes(
  database: DatabaseExecutor,
  quizIds: readonly string[],
) {
  if (quizIds.length === 0) return [];
  return await database
    .selectFrom("quiz_assignments")
    .select(ASSIGNMENT_COLUMNS)
    .where("quiz_id", "in", quizIds)
    .where("deleted_at", "is", null)
    .orderBy("created_at", "asc")
    .execute();
}

/** Where each of these quizzes is attached, without the delivery rules. */
export async function listAssignmentRefsForQuizzes(
  database: DatabaseExecutor,
  quizIds: readonly string[],
) {
  if (quizIds.length === 0) return [];
  return await database
    .selectFrom("quiz_assignments")
    .select(["id", "quiz_id", "lesson_id", "course_id"])
    .where("quiz_id", "in", quizIds)
    .where("deleted_at", "is", null)
    .orderBy("created_at", "asc")
    .execute();
}

export async function insertAssignment(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_assignments"]>,
) {
  return await database
    .insertInto("quiz_assignments")
    .values(values)
    .returning(ASSIGNMENT_COLUMNS)
    .executeTakeFirstOrThrow();
}

export async function updateAssignment(
  database: DatabaseExecutor,
  assignmentId: string,
  values: Updateable<Database["quiz_assignments"]>,
) {
  return await database
    .updateTable("quiz_assignments")
    .set({ ...values, updated_at: new Date() })
    .where("id", "=", assignmentId)
    .where("deleted_at", "is", null)
    .returning(ASSIGNMENT_COLUMNS)
    .executeTakeFirst();
}

/**
 * How many different learners have attempted these assignments: everyone
 * except the acting author and the owner of the course the quiz sits in,
 * whose own trial runs are not "learners". Only live (not removed) links are
 * counted, whatever ids are passed.
 */
export async function countLearnerAttemptingUsers(
  database: DatabaseExecutor,
  input: { assignmentIds: readonly string[]; actorId: string },
): Promise<number> {
  if (input.assignmentIds.length === 0) return 0;
  const row = await database
    .selectFrom("quiz_attempts")
    .innerJoin(
      "quiz_assignments",
      "quiz_assignments.id",
      "quiz_attempts.assignment_id",
    )
    .innerJoin("courses", "courses.id", "quiz_assignments.course_id")
    .select(({ fn }) =>
      fn.count<string>("quiz_attempts.user_id").distinct().as("count"),
    )
    .where("quiz_attempts.assignment_id", "in", [...input.assignmentIds])
    .where("quiz_assignments.deleted_at", "is", null)
    .where("quiz_attempts.user_id", "<>", input.actorId)
    .whereRef("quiz_attempts.user_id", "<>", "courses.creator_id")
    .executeTakeFirst();
  return Number(row?.count ?? 0);
}

/**
 * Takes a quiz off a lesson without erasing anything: the link is marked
 * removed and its attempts, answers and scores stay. Removing a removed link
 * does nothing and returns 0, so a second concurrent remove can stop.
 */
export async function removeAssignment(
  database: DatabaseExecutor,
  assignmentId: string,
): Promise<number> {
  const now = new Date();
  const result = await database
    .updateTable("quiz_assignments")
    .set({ deleted_at: now, updated_at: now })
    .where("id", "=", assignmentId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
}

/**
 * As `removeAssignment`, for every live link of one quiz. Returns exactly the
 * links this statement removed, so callers clean up those and no others.
 */
export async function removeAssignmentsByQuizId(
  database: DatabaseExecutor,
  quizId: string,
  now: Date = new Date(),
) {
  return await database
    .updateTable("quiz_assignments")
    .set({ deleted_at: now, updated_at: now })
    .where("quiz_id", "=", quizId)
    .where("deleted_at", "is", null)
    .returning(["id", "lesson_id", "course_id"])
    .execute();
}

/**
 * Undoes `removeAssignmentsByQuizId` for the links removed at `removedAt`:
 * each comes back, unless its lesson has another link now. Returns the
 * lesson ids it brought back.
 */
export async function reviveRemovedAssignments(
  database: DatabaseExecutor,
  quizId: string,
  removedAt: Date,
): Promise<{ lesson_id: string; course_id: string }[]> {
  const rows = await sql<{ lesson_id: string; course_id: string }>`
    update quiz_assignments a set deleted_at = null, updated_at = now()
    where a.quiz_id = ${quizId} and a.deleted_at = ${removedAt}
      and a.lesson_id is not null
      and not exists (select 1 from quiz_assignments o
        where o.lesson_id = a.lesson_id and o.deleted_at is null)
    returning a.lesson_id, a.course_id`.execute(database);
  return rows.rows;
}

/**
 * Closes every in-progress attempt on these assignments as expired. No score
 * is written and the saved answers stay, so a removed quiz is never graded
 * and the overdue reaper never meets it.
 */
export async function expireOpenAttemptsOnAssignments(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
  now: Date,
): Promise<void> {
  if (assignmentIds.length === 0) return;
  await database
    .updateTable("quiz_attempts")
    .set({ status: "expired", updated_at: now })
    .where("assignment_id", "in", [...assignmentIds])
    .where("status", "=", "in_progress")
    .execute();
}

/**
 * Drops the notices about these assignments that are still waiting in the
 * queue: "new quiz" for the assignment, and the pass or fail result of each
 * attempt on it. Once a notice has been turned into an in-app notice, email
 * or push, it is out of the queue and cannot be taken back.
 */
export async function cancelQueuedQuizNotices(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
): Promise<void> {
  if (assignmentIds.length === 0) return;
  await sql`
    delete from outbox_events e
    using quiz_attempts a
    where a.assignment_id in (${sql.join([...assignmentIds])})
      and e.status = 'pending'
      and e.dedupe_key in ('quiz:passed:' || a.id, 'quiz:failed_final:' || a.id)`.execute(
    database,
  );
  await database
    .deleteFrom("outbox_events")
    .where("status", "=", "pending")
    .where(
      "dedupe_key",
      "in",
      assignmentIds.map((id) => `quiz:assigned:${id}`),
    )
    .execute();
}

/**
 * Takes a taken-off quiz out of its lessons: a quiz lesson becomes a video
 * lesson (other lessons are left alone), and one left with nothing in it is
 * hidden from learners. Staff still see it in the editor, unpublished.
 * "Nothing" is no video, no reading text, no file, no note text. The
 * description only says what the lesson is about, so it does not count. A
 * learner's finished lesson keeps its stored progress, and the course's
 * counts leave a hidden lesson out of both sides.
 *
 * The lessons changed are stamped `revertedAt` (a lesson that was hidden too,
 * one millisecond later), so a restore of the quiz can tell them from lessons
 * that were video lessons all along, and which of them it hid.
 */
export async function takeQuizOutOfLessons(
  database: DatabaseExecutor,
  lessonIds: string[],
  revertedAt: Date = new Date(),
) {
  if (lessonIds.length === 0) return;
  const reverted = await database
    .updateTable("course_lessons")
    .set({ content_type: "video", updated_at: revertedAt })
    .where("id", "in", lessonIds)
    .where("content_type", "=", "quiz")
    .returning("id")
    .execute();
  if (reverted.length === 0) return;
  await sql`
    update course_lessons l set is_published = false,
      updated_at = ${new Date(revertedAt.getTime() + 1)},
      details_version = l.details_version + 1
    where l.id in (${sql.join(reverted.map((row) => row.id))})
      and l.is_published
      and l.content_media_id is null
      and not exists (select 1 from course_lesson_contents c
        where c.lesson_id = l.id
          and (c.media_id is not null or coalesce(c.body, '') !~ '^\\s*$'))
      and not exists (select 1 from lesson_resources r
        where r.lesson_id = l.id and r.deleted_at is null)
      and not exists (select 1 from course_lesson_notes n
        where n.lesson_id = l.id and n.published_doc is not null
          and n.deleted_at is null)
      and not exists (select 1 from coding_assignments a
        join coding_exercises e on e.id = a.exercise_id
          and e.deleted_at is null
        where a.lesson_id = l.id)`.execute(database);
}

/**
 * Undoes `takeQuizOutOfLessons`: of these lessons, those it turned into video
 * lessons at `revertedAt` and that were not changed since become quiz lessons
 * again, and those it also hid (stamped one millisecond later) are shown to
 * learners again. A lesson whose link came back (`linkedLessonIds`) and that
 * is still a video lesson with no video becomes a quiz lesson even when it
 * was changed since (renamed, say); it stays hidden, since nothing says
 * whether the person hid it.
 */
export async function restoreRevertedQuizLessons(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
  revertedAt: Date,
  linkedLessonIds: ReadonlySet<string> = new Set(),
) {
  if (lessonIds.length === 0) return;
  // Relies on `deleteQuiz` writing one stamp to both quizzes.deleted_at and
  // course_lessons.updated_at.
  const hiddenAt = new Date(revertedAt.getTime() + 1);
  await sql`
    update course_lessons set content_type = 'quiz',
      is_published = is_published or updated_at = ${hiddenAt},
      updated_at = now(), details_version = details_version + 1
    where id in (${sql.join([...lessonIds])})
      and content_type = 'video'
      and (updated_at in (${revertedAt}, ${hiddenAt})
        ${
          linkedLessonIds.size > 0
            ? // Changed since the delete (renamed, say): its stamp is gone, so
              // a link that came back stands in for it. A lesson not touched
              // since the delete has no stamp because the delete left it as
              // it was (a video lesson with a quiz beside it), and stays so.
              sql`or (updated_at > ${hiddenAt} and content_media_id is null
                and id in (${sql.join([...linkedLessonIds])}))`
            : sql``
        })`.execute(database);
}

/**
 * The learner's most recent attempts, newest first, for their history; one
 * quiz's only when `assignmentId` is given (chosen before the limit, so other
 * quizzes' attempts never push it out).
 */
export async function listAttemptHistory(
  database: DatabaseExecutor,
  userId: string,
  limit: number,
  assignmentId?: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .select([
      "quiz_attempts.id",
      "quiz_attempts.attempt_number",
      "quiz_attempts.status",
      "quiz_attempts.score_percentage",
      "quiz_attempts.is_passed",
      "quiz_attempts.submitted_at",
    ])
    .where("quiz_attempts.user_id", "=", userId)
    .$if(assignmentId !== undefined, (qb) =>
      qb.where("quiz_attempts.assignment_id", "=", assignmentId!),
    )
    .where("quiz_attempts.assignment_id", "in", (eb) =>
      eb
        .selectFrom("quiz_assignments")
        .select("quiz_assignments.id")
        .where("quiz_assignments.deleted_at", "is", null),
    )
    .orderBy("quiz_attempts.created_at", "desc")
    .limit(limit)
    .execute();
}

/** One user's attempts on these assignments, newest first. */
export async function listAttemptsForAssignments(
  database: DatabaseExecutor,
  userId: string,
  assignmentIds: readonly string[],
) {
  if (assignmentIds.length === 0) return [];
  return await database
    .selectFrom("quiz_attempts")
    .select([
      "id",
      "assignment_id",
      "status",
      "score_percentage",
      "is_passed",
      "grading_next_at",
    ])
    .where("user_id", "=", userId)
    .where("assignment_id", "in", [...assignmentIds])
    .orderBy("created_at", "desc")
    .execute();
}

/**
 * One user's attempts on one assignment, newest first, with everything a
 * submission review shows of each. Ordered like `listAnalyticsAttempts`, so
 * the first row is the attempt the analytics list reports as the latest.
 */
export async function listSubmissionAttempts(
  database: DatabaseExecutor,
  assignmentId: string,
  userId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .select([
      "id",
      "quiz_version_id",
      "attempt_number",
      "status",
      "started_at",
      "submitted_at",
      "score_obtained",
      "max_score",
      "score_percentage",
      "is_passed",
      "grading_next_at",
    ])
    .where("assignment_id", "=", assignmentId)
    .where("user_id", "=", userId)
    .orderBy("created_at", "desc")
    .orderBy("attempt_number", "desc")
    .execute();
}

export async function findAttempt(
  database: DatabaseExecutor,
  attemptId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .selectAll()
    .where("id", "=", attemptId)
    .executeTakeFirst();
}

export async function findAttemptForUpdate(
  database: DatabaseExecutor,
  attemptId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .selectAll()
    .where("id", "=", attemptId)
    .forUpdate()
    .executeTakeFirst();
}

/**
 * Locks an attempt for update, taking its link's share lock first (lock order
 * is always link before attempt, as in a removal). `linkLive` says whether the
 * link was still live when locked; a removed link is not locked.
 */
export async function lockAttemptForUpdate(
  database: DatabaseExecutor,
  attemptId: string,
) {
  const head = await database
    .selectFrom("quiz_attempts")
    .select("assignment_id")
    .where("id", "=", attemptId)
    .executeTakeFirst();
  if (!head) return undefined;
  const linkLive = await lockLiveAssignment(database, head.assignment_id);
  const attempt = await findAttemptForUpdate(database, attemptId);
  return attempt ? { attempt, linkLive } : undefined;
}

export async function findActiveAttempt(
  database: DatabaseExecutor,
  assignmentId: string,
  userId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .selectAll()
    .where("assignment_id", "=", assignmentId)
    .where("user_id", "=", userId)
    .where("status", "=", "in_progress")
    .executeTakeFirst();
}

export async function maxAttemptNumber(
  database: DatabaseExecutor,
  assignmentId: string,
  userId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .select(({ fn }) => fn.max("attempt_number").as("max"))
    .where("assignment_id", "=", assignmentId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
}

export async function insertAttempt(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_attempts"]>,
) {
  return await database
    .insertInto("quiz_attempts")
    .values(values)
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function updateAttempt(
  database: DatabaseExecutor,
  attemptId: string,
  values: Updateable<Database["quiz_attempts"]>,
) {
  return await database
    .updateTable("quiz_attempts")
    .set({ ...values, updated_at: new Date() })
    .where("id", "=", attemptId)
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Saved answers with their grading, for grading and for a result. */
export async function listAnswers(
  database: DatabaseExecutor,
  attemptId: string,
) {
  return await database
    .selectFrom("quiz_attempt_answers")
    .select([
      "id",
      "question_id",
      "response_value",
      "is_correct",
      "points_awarded",
      "grade_source",
      "ai_score",
      "ai_confidence",
      "ai_feedback",
      "ai_unsure",
      "time_spent_seconds",
      "created_at",
    ])
    .where("attempt_id", "=", attemptId)
    .execute();
}

/**
 * The learner's most recent closed try with a score: the one a new try is
 * filled from. A try that closed without a score (timed out empty) is skipped.
 */
export async function findLastScoredAttempt(
  database: DatabaseExecutor,
  assignmentId: string,
  userId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .selectAll()
    .where("assignment_id", "=", assignmentId)
    .where("user_id", "=", userId)
    .where("status", "<>", "in_progress")
    .where("score_obtained", "is not", null)
    .orderBy("attempt_number", "desc")
    .limit(1)
    .executeTakeFirst();
}

/**
 * Each question with every question it was copied from (`sourceQuestionId`,
 * followed back like `countQuestionLearnersAnswered`), itself included.
 */
export async function listQuestionLineage(
  database: DatabaseExecutor,
  questionIds: readonly string[],
): Promise<{ question_id: string; ancestor_id: string }[]> {
  if (questionIds.length === 0) return [];
  const { rows } = await sql<{ question_id: string; ancestor_id: string }>`
    with recursive lineage(question_id, ancestor_id) as (
      select id, id from quiz_questions where id = any(${[...questionIds]}::uuid[])
      union
      select l.question_id, (qq.configuration->>'sourceQuestionId')::uuid
      from quiz_questions qq
      join lineage l on qq.id = l.ancestor_id
      where qq.configuration->>'sourceQuestionId' is not null
    )
    select question_id, ancestor_id from lineage
  `.execute(database);
  return rows;
}

/** What the learner has answered so far, to resume an open attempt. */
export async function listAnswerResponses(
  database: DatabaseExecutor,
  attemptId: string,
) {
  return await database
    .selectFrom("quiz_attempt_answers")
    .select(["question_id", "response_value"])
    .where("attempt_id", "=", attemptId)
    .execute();
}

export async function upsertAnswers(
  database: DatabaseExecutor,
  values: Insertable<Database["quiz_attempt_answers"]>[],
) {
  if (values.length === 0) return;
  await database
    .insertInto("quiz_attempt_answers")
    .values(values)
    .onConflict((oc) =>
      oc.columns(["attempt_id", "question_id"]).doUpdateSet({
        response_value: sql`excluded.response_value`,
        time_spent_seconds: sql`excluded.time_spent_seconds`,
        is_correct: sql`excluded.is_correct`,
        points_awarded: sql`excluded.points_awarded`,
        grade_source: sql`excluded.grade_source`,
        graded_at: sql`excluded.graded_at`,
        updated_at: new Date(),
      }),
    )
    .execute();
}

/** Removes every saved answer of an attempt (a copied try that expired). */
export async function deleteAnswersForAttempt(
  database: DatabaseExecutor,
  attemptId: string,
) {
  await database
    .deleteFrom("quiz_attempt_answers")
    .where("attempt_id", "=", attemptId)
    .execute();
}

/**
 * Writes an earlier AI verdict onto answers whose text did not change.
 * `upsertAnswers` never touches the ai_* columns, so this follows it.
 */
export async function keepEarlierGrades(
  database: DatabaseExecutor,
  attemptId: string,
  rows: readonly {
    questionId: string;
    ai_score: number | null;
    ai_confidence: number | null;
    ai_feedback: string | null;
    ai_unsure: boolean;
  }[],
) {
  for (const { questionId, ...ai } of rows) {
    await database
      .updateTable("quiz_attempt_answers")
      .set(ai)
      .where("attempt_id", "=", attemptId)
      .where("question_id", "=", questionId)
      .execute();
  }
}

/** One written answer's score, as the AI (or the old rule) gave it. */
export interface AnswerGradeRow {
  questionId: string;
  is_correct: boolean;
  points_awarded: number;
  /** "key": scored by the quiz's own rules, here an answer under its minimum. */
  grade_source: "rule" | "ai" | "key";
  ai_score: number | null;
  ai_confidence: number | null;
  ai_feedback: string | null;
  ai_unsure: boolean;
}

export async function writeAnswerGrades(
  database: DatabaseExecutor,
  attemptId: string,
  rows: readonly AnswerGradeRow[],
  now: Date,
) {
  for (const row of rows) {
    await database
      .updateTable("quiz_attempt_answers")
      .set({
        is_correct: row.is_correct,
        points_awarded: row.points_awarded,
        grade_source: row.grade_source,
        ai_score: row.ai_score,
        ai_confidence: row.ai_confidence,
        ai_feedback: row.ai_feedback,
        ai_unsure: row.ai_unsure,
        graded_at: now,
        updated_at: now,
      })
      .where("attempt_id", "=", attemptId)
      .where("question_id", "=", row.questionId)
      .execute();
  }
}

/**
 * The written answers of an attempt that the AI is to score, with what it
 * may read about each question: `pending` ones (not scored yet), or `rule`
 * ones (scored without AI, for re-scoring old attempts).
 */
export async function listWrittenAnswersToScore(
  database: DatabaseExecutor,
  attemptId: string,
  which: "pending" | "rule",
) {
  return await database
    .selectFrom("quiz_attempt_answers as answer")
    .innerJoin(
      "quiz_questions as question",
      "question.id",
      "answer.question_id",
    )
    .innerJoin("quiz_attempts as attempt", "attempt.id", "answer.attempt_id")
    .innerJoin(
      "quiz_assignments as assignment",
      "assignment.id",
      "attempt.assignment_id",
    )
    .innerJoin("quizzes as quiz", "quiz.id", "assignment.quiz_id")
    .leftJoin("course_lessons as lesson", "lesson.id", "assignment.lesson_id")
    .select([
      "answer.question_id",
      "answer.response_value",
      "question.prompt",
      "question.points",
      "question.explanation",
      sql<unknown>`question.configuration->'answerLimits'`.as("answer_limits"),
      "quiz.title as quiz_title",
      "lesson.title as lesson_title",
    ])
    .where("answer.attempt_id", "=", attemptId)
    .where("question.question_type", "=", "short_answer")
    .$if(which === "pending", (qb) =>
      qb
        .where("answer.grade_source", "is", null)
        .where("answer.points_awarded", "is", null),
    )
    .$if(which === "rule", (qb) =>
      qb
        .where("answer.grade_source", "=", "rule")
        .where("answer.points_awarded", ">", 0),
    )
    .orderBy("question.position", "asc")
    .execute();
}

/** An attempt of this learner whose written answers are still being checked. */
export async function findAttemptBeingChecked(
  database: DatabaseExecutor,
  assignmentId: string,
  userId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .select(["id"])
    .where("assignment_id", "=", assignmentId)
    .where("user_id", "=", userId)
    .where("status", "=", "submitted")
    .where("grading_next_at", "is not", null)
    .executeTakeFirst();
}

/**
 * Takes the oldest attempt that is being checked and that no server is
 * working on, for `leaseMs`; undefined when there is none. Attempts that
 * started waiting after `settledBefore` are left to the request that is
 * still scoring them. `waiting_since` is when it started waiting for the AI.
 */
export async function claimAttemptToScore(
  database: DatabaseExecutor,
  input: { now: Date; settledBefore: Date; leaseMs: number },
) {
  const { now, settledBefore, leaseMs } = input;
  const result = await sql<{
    id: string;
    waiting_since: Date;
    grading_tries: number;
  }>`
    update quiz_attempts
    set grading_lease_until = ${new Date(now.getTime() + leaseMs)}
    where id = (
      select id from quiz_attempts
      where status = 'submitted'
        and coalesce(grading_since, submitted_at) < ${settledBefore}
        and grading_next_at is not null
        and grading_next_at <= ${now}
        and (grading_lease_until is null or grading_lease_until < ${now})
      order by coalesce(grading_since, submitted_at) asc
      limit 1
      for update skip locked
    )
    returning id,
      coalesce(grading_since, submitted_at) as waiting_since,
      grading_tries
  `.execute(database);
  return result.rows[0];
}

/**
 * Holds one attempt for the request that just closed it, so the worker
 * skips it while that request scores it. False when it is no longer
 * waiting or someone else holds it.
 */
export async function holdAttemptForScoring(
  database: DatabaseExecutor,
  attemptId: string,
  input: { now: Date; until: Date },
) {
  const held = await database
    .updateTable("quiz_attempts")
    .set({ grading_lease_until: input.until })
    .where("id", "=", attemptId)
    .where("status", "=", "submitted")
    .where((eb) =>
      eb.or([
        eb("grading_lease_until", "is", null),
        eb("grading_lease_until", "<", input.now),
      ]),
    )
    .returning("id")
    .executeTakeFirst();
  return held !== undefined;
}

/** The request scoring an attempt stopped: the worker may take it. */
export async function releaseAttemptHold(
  database: DatabaseExecutor,
  attemptId: string,
) {
  await database
    .updateTable("quiz_attempts")
    .set({ grading_lease_until: null })
    .where("id", "=", attemptId)
    .where("status", "=", "submitted")
    .execute();
}

/** Scoring failed: try again at `nextAt`. */
export async function deferAttemptScoring(
  database: DatabaseExecutor,
  attemptId: string,
  nextAt: Date,
) {
  await database
    .updateTable("quiz_attempts")
    .set((eb) => ({
      grading_tries: eb("grading_tries", "+", 1),
      grading_next_at: nextAt,
      grading_lease_until: null,
    }))
    .where("id", "=", attemptId)
    .where("status", "=", "submitted")
    .execute();
}

/** Graded attempts with written answers scored without AI, by id. */
export async function listRuleScoredAttemptIds(
  database: DatabaseExecutor,
  afterId: string | null,
  limit: number,
) {
  const rows = await database
    .selectFrom("quiz_attempts as attempt")
    .select("attempt.id")
    .where("attempt.status", "=", "graded")
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("quiz_attempt_answers as answer")
          .select("answer.id")
          .whereRef("answer.attempt_id", "=", "attempt.id")
          .where("answer.grade_source", "=", "rule")
          .where("answer.points_awarded", ">", 0),
      ),
    )
    .$if(afterId !== null, (qb) => qb.where("attempt.id", ">", afterId!))
    .orderBy("attempt.id", "asc")
    .limit(limit)
    .execute();
  return rows.map((row) => row.id);
}

/** How many old written answers would be re-scored, and their length. */
export async function countRuleScoredAnswers(database: DatabaseExecutor) {
  return await database
    .selectFrom("quiz_attempt_answers as answer")
    .innerJoin("quiz_attempts as attempt", "attempt.id", "answer.attempt_id")
    .select(({ fn }) => [
      fn.count<string>("answer.id").as("answers"),
      fn.count<string>("answer.attempt_id").distinct().as("attempts"),
      sql<string>`coalesce(sum(length(answer.response_value->>'textResponse')), 0)`.as(
        "characters",
      ),
    ])
    .where("attempt.status", "=", "graded")
    .where("answer.grade_source", "=", "rule")
    .where("answer.points_awarded", ">", 0)
    .executeTakeFirstOrThrow();
}

export async function listAnalyticsAttempts(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  return await database
    .selectFrom("quiz_attempts")
    .select([
      "user_id as studentId",
      "status",
      "quiz_version_id as quizVersionId",
      "score_obtained as scoreObtained",
      "max_score as maxScore",
      "score_percentage as scorePercentage",
      "created_at as createdAt",
      "submitted_at as submittedAt",
      "grading_next_at",
    ])
    .where("assignment_id", "=", assignmentId)
    .orderBy("created_at", "desc")
    .execute();
}

/**
 * Each version's total points, for attempts that do not record their own
 * maximum (`max_score`): one grouped query for all the versions asked for.
 */
export async function listVersionPointTotals(
  database: DatabaseExecutor,
  versionIds: readonly string[],
) {
  if (versionIds.length === 0) return [];
  return await database
    .selectFrom("quiz_questions")
    .select(({ fn }) => [
      "quiz_version_id as versionId",
      fn.sum<string>("points").as("totalPoints"),
    ])
    .where("quiz_version_id", "in", [...versionIds])
    .where("deleted_at", "is", null)
    .groupBy("quiz_version_id")
    .execute();
}

/** How many questions each of these versions has, in one query. */
export async function countQuestionsByVersion(
  database: DatabaseExecutor,
  versionIds: readonly string[],
) {
  if (versionIds.length === 0) return new Map<string, number>();
  const rows = await database
    .selectFrom("quiz_questions")
    .select(({ fn }) => [
      "quiz_version_id as versionId",
      fn.countAll<string>().as("total"),
    ])
    .where("quiz_version_id", "in", [...versionIds])
    .where("deleted_at", "is", null)
    .groupBy("quiz_version_id")
    .execute();
  return new Map(rows.map((row) => [row.versionId, Number(row.total)]));
}

/**
 * Passed attempts, each with the lesson its quiz is assigned to. The one
 * place "passed a lesson's quiz" is defined: a graded attempt marked passed.
 */
function passedAttemptsWithLesson(database: DatabaseExecutor) {
  return database
    .selectFrom("quiz_attempts")
    .innerJoin(
      "quiz_assignments",
      "quiz_assignments.id",
      "quiz_attempts.assignment_id",
    )
    .where("quiz_attempts.status", "=", "graded")
    .where("quiz_attempts.is_passed", "=", true);
}

/** Of these lessons, the ones whose quiz the learner has a passed attempt on. */
export async function listPassedLessonIds(
  database: DatabaseExecutor,
  userId: string,
  lessonIds: readonly string[],
): Promise<string[]> {
  if (lessonIds.length === 0) return [];
  const rows = await passedAttemptsWithLesson(database)
    .select("quiz_assignments.lesson_id as lessonId")
    .distinct()
    .where("quiz_attempts.user_id", "=", userId)
    .where("quiz_assignments.lesson_id", "in", [...lessonIds])
    .where("quiz_assignments.deleted_at", "is", null)
    .execute();
  return rows.map((row) => row.lessonId);
}

/**
 * Records a quiz lesson as finished for a learner who passed its quiz, and
 * says whether this is the first time. A lesson that is not a quiz lesson
 * (a video lesson with a quiz beside it) is left alone: its progress is the
 * video's. Stored progress only rises, so a repeat changes nothing.
 */
export async function finishQuizLesson(
  database: DatabaseExecutor,
  input: { userId: string; courseId: string; lessonId: string; now: Date },
): Promise<boolean> {
  const result = await sql<{ newly_finished: boolean }>`
    insert into learning_progress
      (id, user_id, course_id, lesson_id, progress_percent, created_at, updated_at)
    select gen_random_uuid(), ${input.userId}::uuid, ${input.courseId}::uuid, l.id, 100, ${input.now}::timestamptz, ${input.now}::timestamptz
    from course_lessons l
    where l.id = ${input.lessonId}::uuid and l.content_type = 'quiz'
      -- Only someone who holds the course: a free-preview quiz can be taken by anyone.
      and exists (select 1 from access_grants g
        where g.user_id = ${input.userId}::uuid and g.course_id = ${input.courseId}::uuid
          and g.status = 'active' and (g.valid_until is null or g.valid_until >= ${input.now}::timestamptz))
    on conflict (user_id, course_id, lesson_id) do update set
      progress_percent = GREATEST(learning_progress.progress_percent, 100),
      updated_at = EXCLUDED.updated_at
    -- A lesson already at 100 is left alone: its time stamp feeds the watch-time allowance.
    where learning_progress.progress_percent < 100
    returning (old.progress_percent is null or old.progress_percent < 99.5) as newly_finished`.execute(
    database,
  );
  return result.rows[0]?.newly_finished === true;
}

/**
 * The learners who have a passed attempt on the quiz of this lesson.
 * `liveOnly` counts only the quiz the lesson holds now, not one taken off.
 */
export async function listLearnerIdsWhoPassedLesson(
  database: DatabaseExecutor,
  lessonId: string,
  liveOnly = false,
): Promise<string[]> {
  let query = passedAttemptsWithLesson(database)
    .select("quiz_attempts.user_id as userId")
    .distinct()
    .where("quiz_assignments.lesson_id", "=", lessonId);
  if (liveOnly) query = query.where("quiz_assignments.deleted_at", "is", null);
  const rows = await query.execute();
  return rows.map((row) => row.userId);
}

/**
 * In-progress attempts whose time limit, or whose assignment's due date,
 * passed before `cutoff`. Oldest first so a backlog drains in order.
 */
export async function listOverdueAttempts(
  database: DatabaseExecutor,
  cutoff: Date,
  limit: number,
) {
  return await database
    .selectFrom("quiz_attempts")
    .select(["id", "user_id", "assignment_id", "attempt_number"])
    .where("status", "=", "in_progress")
    .where("assignment_id", "in", (eb) =>
      eb
        .selectFrom("quiz_assignments")
        .select("quiz_assignments.id")
        .where("quiz_assignments.deleted_at", "is", null),
    )
    .where((eb) =>
      eb.or([
        eb.and([
          eb("expires_at", "is not", null),
          eb("expires_at", "<=", cutoff),
        ]),
        eb(
          "assignment_id",
          "in",
          eb
            .selectFrom("quiz_assignments")
            .select("id")
            .where("available_until", "is not", null)
            .where("available_until", "<=", cutoff),
        ),
      ]),
    )
    .orderBy("started_at", "asc")
    .limit(limit)
    .execute();
}

/**
 * The quizzes a note can use, in one query: the academy's live, published
 * quizzes with a published version, no assignment, no short-answer question
 * and at most `maxQuestions` questions in that version. Newest first. Must
 * agree with `noteQuizProblem`.
 */
export async function listNoteUsableQuizzes(
  database: DatabaseExecutor,
  academyId: string,
  maxQuestions: number,
  limit: number,
) {
  return await database
    .selectFrom("quizzes as q")
    .innerJoin("quiz_versions as v", (join) =>
      join.onRef("v.quiz_id", "=", "q.id").on("v.published_at", "is not", null),
    )
    .where((eb) =>
      eb(
        "v.version_number",
        "=",
        eb
          .selectFrom("quiz_versions as pv")
          .select((inner) => inner.fn.max("pv.version_number").as("latest"))
          .whereRef("pv.quiz_id", "=", "q.id")
          .where("pv.published_at", "is not", null),
      ),
    )
    .select((eb) => [
      "q.id",
      "q.title",
      "q.creator_id",
      eb
        .selectFrom("quiz_questions as qq")
        .select(({ fn }) => fn.countAll<string>().as("count"))
        .whereRef("qq.quiz_version_id", "=", "v.id")
        .where("qq.deleted_at", "is", null)
        .as("question_count"),
    ])
    .where("q.academy_id", "=", academyId)
    .where("q.deleted_at", "is", null)
    .where("q.status", "=", "published")
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("quiz_assignments as qa")
            .select("qa.id")
            .whereRef("qa.quiz_id", "=", "q.id")
            .where("qa.deleted_at", "is", null),
        ),
      ),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("quiz_questions as sq")
            .select("sq.id")
            .whereRef("sq.quiz_version_id", "=", "v.id")
            .where("sq.deleted_at", "is", null)
            .where("sq.question_type", "=", "short_answer"),
        ),
      ),
    )
    .where(
      sql<boolean>`(select count(*) from quiz_questions cq where cq.quiz_version_id = v.id and cq.deleted_at is null) <= ${maxQuestions}`,
    )
    .orderBy("q.updated_at", "desc")
    .limit(limit)
    .execute();
}

/* ------------------------------------------------------------------- uses */

/** Lessons the quiz is attached to; deleted lessons and courses left out. */
export async function countQuizLessons(
  database: DatabaseExecutor,
  quizId: string,
): Promise<number> {
  const row = await database
    .selectFrom("quiz_assignments as qa")
    .innerJoin("course_lessons as l", "l.id", "qa.lesson_id")
    .innerJoin("courses as c", "c.id", "l.course_id")
    .select(sql<number>`count(distinct qa.lesson_id)::int`.as("count"))
    .where("qa.quiz_id", "=", quizId)
    // A link taken off the lesson is no longer a use.
    .where("qa.deleted_at", "is", null)
    .where("l.deleted_at", "is", null)
    .where("c.deleted_at", "is", null)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * Whether the course uses the quiz: attached to one of its lessons, or shown
 * in the notes (draft or published copy) of one of its live lessons.
 */
export async function isQuizInCourse(
  database: DatabaseExecutor,
  quizId: string,
  courseId: string,
): Promise<boolean> {
  const vars = sql`jsonb_build_object('id', ${quizId}::text)`;
  const path = sql`'lax $.** ? (@.type == "quiz" && @.quizId == $id)'`;
  const row = await database
    .selectNoFrom((eb) => [
      eb
        .or([
          eb.exists(
            eb
              .selectFrom("quiz_assignments as qa")
              .select("qa.id")
              .where("qa.quiz_id", "=", quizId)
              .where("qa.course_id", "=", courseId)
              .where("qa.deleted_at", "is", null),
          ),
          eb.exists(
            eb
              .selectFrom("course_lesson_notes as n")
              .innerJoin("course_lessons as l", "l.id", "n.lesson_id")
              .select("n.lesson_id")
              .where("l.course_id", "=", courseId)
              .where("l.deleted_at", "is", null)
              .where("n.deleted_at", "is", null)
              .where(
                sql<boolean>`(jsonb_path_exists(n.doc, ${path}, ${vars}) or coalesce(jsonb_path_exists(n.published_doc, ${path}, ${vars}), false))`,
              ),
          ),
        ])
        .as("found"),
    ])
    .executeTakeFirst();
  return Boolean(row?.found);
}

/**
 * Learners who sent an attempt at the quiz. Like `countLearnerAttempts`,
 * the one asking and the course's creator are not learners here.
 */
export async function countQuizLearnersAnswered(
  database: DatabaseExecutor,
  quizId: string,
  actorId: string,
): Promise<number> {
  const row = await database
    .selectFrom("quiz_attempts as a")
    .innerJoin("quiz_assignments as qa", "qa.id", "a.assignment_id")
    .innerJoin("courses as c", "c.id", "qa.course_id")
    .select(sql<number>`count(distinct a.user_id)::int`.as("count"))
    .where("qa.quiz_id", "=", quizId)
    .where("a.submitted_at", "is not", null)
    .where("a.user_id", "<>", actorId)
    .where(sql<boolean>`a.user_id is distinct from c.creator_id`)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/** A question that is not deleted, of a quiz that is not deleted. */
export async function findLiveQuestion(
  database: DatabaseExecutor,
  questionId: string,
) {
  return await database
    .selectFrom("quiz_questions as qq")
    .innerJoin("quiz_versions as v", "v.id", "qq.quiz_version_id")
    .innerJoin("quizzes as q", "q.id", "v.quiz_id")
    .select(["qq.id", "q.id as quiz_id"])
    .where("qq.id", "=", questionId)
    .where("qq.deleted_at", "is", null)
    .where("q.deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * Learners who answered the question: in this version, or in the published
 * versions it was copied from (a draft's copy keeps `sourceQuestionId`, so
 * the copies are followed back to the first). Like `countLearnerAttempts`,
 * the one asking and the course's creator are not learners here.
 */
export async function countQuestionLearnersAnswered(
  database: DatabaseExecutor,
  questionId: string,
  actorId: string,
): Promise<number> {
  const { rows } = await sql<{ count: number }>`
    with recursive copied_from(id) as (
      select ${questionId}::uuid
      union
      select (qq.configuration->>'sourceQuestionId')::uuid
      from quiz_questions qq
      join copied_from on qq.id = copied_from.id
      where qq.configuration->>'sourceQuestionId' is not null
    )
    select count(distinct a.user_id)::int as count
    from quiz_attempt_answers ans
    join quiz_attempts a on a.id = ans.attempt_id
    join quiz_assignments qa on qa.id = a.assignment_id
    join courses c on c.id = qa.course_id
    where ans.question_id in (select id from copied_from)
      -- "Submit anyway" writes a blank row for a question with nothing saved:
      -- the same test as hasQuizAnswer.
      and (coalesce(jsonb_array_length(
            case when jsonb_typeof(ans.response_value::jsonb->'selectedOptionIds') = 'array'
              then ans.response_value::jsonb->'selectedOptionIds' end), 0) > 0
        or ans.response_value::jsonb->>'textResponse' ~ '\\S')
      and a.user_id <> ${actorId}::uuid
      and a.user_id is distinct from c.creator_id
  `.execute(database);
  return rows[0]?.count ?? 0;
}

/** Quizzes, not deleted, attached to any of these lessons. */
export async function countLessonQuizzes(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<number> {
  if (lessonIds.length === 0) return 0;
  const row = await database
    .selectFrom("quiz_assignments as qa")
    .innerJoin("quizzes as q", "q.id", "qa.quiz_id")
    .select(sql<number>`count(distinct qa.quiz_id)::int`.as("count"))
    .where("qa.lesson_id", "in", [...lessonIds])
    .where("qa.deleted_at", "is", null)
    .where("q.deleted_at", "is", null)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * Each assignment's outcomes from each student's latest attempt: who tried,
 * who passed and who did not. An attempt still open, or waiting for its
 * score, is neither; one closed without a score (out of time) did not pass,
 * whatever the pass mark, as the panel and the student's report have it.
 */
export async function countLatestOutcomes(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
) {
  if (assignmentIds.length === 0) return [];
  return await database
    .with("latest", (db) =>
      db
        .selectFrom("quiz_attempts")
        .distinctOn(["assignment_id", "user_id"])
        .select([
          "assignment_id",
          "status",
          "score_percentage",
          // What passing is judged on: none while open or being checked; -1,
          // below every pass mark, when closed without a score.
          sql<string | null>`case
            when status = 'in_progress'
              or (status = 'submitted' and grading_next_at is not null)
            then null
            else coalesce(score_percentage, -1)
          end`.as("outcome"),
        ])
        .where("assignment_id", "in", [...assignmentIds])
        .orderBy("assignment_id")
        .orderBy("user_id")
        .orderBy("created_at", "desc"),
    )
    .selectFrom("latest")
    .innerJoin("quiz_assignments as a", "a.id", "latest.assignment_id")
    .select([
      "latest.assignment_id as assignmentId",
      sql<string>`count(*)`.as("attempted"),
      sql<string>`count(*) filter (where latest.outcome >= a.pass_percentage)`.as(
        "passed",
      ),
      sql<string>`count(*) filter (where latest.outcome < a.pass_percentage)`.as(
        "failed",
      ),
      sql<string | null>`sum(latest.score_percentage)`.as("latestSum"),
      sql<string>`count(latest.score_percentage)`.as("latestCount"),
    ])
    .groupBy("latest.assignment_id")
    .execute();
}

/** Each assignment's graded scores, summed, for an average over them all. */
export async function sumGradedScores(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
) {
  if (assignmentIds.length === 0) return [];
  return await database
    .selectFrom("quiz_attempts")
    .select([
      "assignment_id as assignmentId",
      sql<string>`sum(score_percentage)`.as("total"),
      sql<string>`count(*)`.as("count"),
    ])
    .where("assignment_id", "in", [...assignmentIds])
    .where("status", "=", "graded")
    .where("score_percentage", "is not", null)
    .groupBy("assignment_id")
    .execute();
}
