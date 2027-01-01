import type {
  CodingChallengeCompletionTable,
  CodingChallengeEnrolmentTable,
  CodingChallengeItemTable,
  CodingChallengeMockStartTable,
  CodingChallengePickTable,
  CodingChallengeSolveTable,
  CodingQuickCheckQuestion,
  DatabaseExecutor,
} from "@veolms/database";
import { sql, type Insertable, type RawBuilder } from "kysely";
import { toJson } from "../shared/coding.repository.ts";

/** The same rule as hasTests() in coding.suite, for the version `v`. */
const hasTests = sql<boolean>`coalesce(
  case v.tests->>'format'
    when 'cases' then jsonb_array_length(v.tests->'cases') > 0
    else btrim(v.tests->>'source', E' \t\r\n') <> ''
  end,
  false
)`;

/** A `date` column as YYYY-MM-DD: the driver would make a local-midnight Date. */
const isoDate = (column: string): RawBuilder<string> =>
  sql<string>`to_char(${sql.ref(column)}, 'YYYY-MM-DD')`;

/* --------------------------------------------------------------- challenges */

const challenges = (db: DatabaseExecutor) =>
  db.selectFrom("coding_challenges").selectAll();

export function findChallengeBySlug(db: DatabaseExecutor, slug: string) {
  return challenges(db).where("slug", "=", slug).executeTakeFirst();
}

export function findChallengeByCourse(db: DatabaseExecutor, courseId: string) {
  return challenges(db).where("course_id", "=", courseId).executeTakeFirst();
}

export function findChallengeById(db: DatabaseExecutor, id: string) {
  return challenges(db).where("id", "=", id).executeTakeFirst();
}

/** The challenge holding a lab, with the lab's item row, in one flat row. */
export function findChallengeOfAssignment(
  db: DatabaseExecutor,
  assignmentId: string,
) {
  return db
    .selectFrom("coding_challenge_items as i")
    .innerJoin("coding_challenges as c", "c.id", "i.challenge_id")
    .selectAll("c")
    .selectAll("i")
    .where("i.assignment_id", "=", assignmentId)
    .executeTakeFirst();
}

/** One per course: a second import replaces the file and keeps the status. */
export function upsertChallenge(
  db: DatabaseExecutor,
  input: {
    id: string;
    courseId: string;
    slug: string;
    definition: unknown;
    now: Date;
  },
) {
  const values = {
    slug: input.slug,
    definition: toJson(input.definition),
    updated_at: input.now,
  };
  return db
    .insertInto("coding_challenges")
    .values({
      ...values,
      id: input.id,
      course_id: input.courseId,
      published_at: null,
      created_at: input.now,
    })
    .onConflict((conflict) => conflict.column("course_id").doUpdateSet(values))
    .returningAll()
    .executeTakeFirstOrThrow();
}

export type ChallengeItemRow = Omit<
  Insertable<CodingChallengeItemTable>,
  "challenge_id" | "pick_options"
> & { pick_options: string[] };

export async function replaceItems(
  db: DatabaseExecutor,
  challengeId: string,
  rows: readonly ChallengeItemRow[],
) {
  await db
    .deleteFrom("coding_challenge_items")
    .where("challenge_id", "=", challengeId)
    .execute();
  if (rows.length === 0) return;
  await db
    .insertInto("coding_challenge_items")
    .values(
      rows.map((row) => ({
        ...row,
        challenge_id: challengeId,
        pick_options: toJson(row.pick_options),
      })),
    )
    .execute();
}

/** Which of these labs already sit in the challenge of another course. */
export async function listTakenAssignments(
  db: DatabaseExecutor,
  courseId: string,
  assignmentIds: readonly string[],
): Promise<string[]> {
  if (assignmentIds.length === 0) return [];
  const rows = await db
    .selectFrom("coding_challenge_items as i")
    .innerJoin("coding_challenges as c", "c.id", "i.challenge_id")
    .select("i.assignment_id")
    .where("i.assignment_id", "in", [...assignmentIds])
    .where("c.course_id", "!=", courseId)
    .execute();
  return rows.map((row) => row.assignment_id);
}

/** False when `onlyIf` is given and the file has changed since then. */
export async function setStatus(
  db: DatabaseExecutor,
  challengeId: string,
  status: "draft" | "published",
  at: Date,
  onlyIf?: { updatedAt: Date },
) {
  const changed = await db
    .updateTable("coding_challenges")
    .set({
      status,
      published_at: status === "published" ? at : null,
      updated_at: at,
    })
    .where("id", "=", challengeId)
    .$if(onlyIf !== undefined, (query) =>
      query.where("updated_at", "=", onlyIf!.updatedAt),
    )
    .returning("id")
    .executeTakeFirst();
  return changed !== undefined;
}

/** Published challenges the learner has started, newest start first. */
export function listPublishedChallengesOfLearner(
  db: DatabaseExecutor,
  userId: string,
) {
  return db
    .selectFrom("coding_challenges as c")
    .innerJoin("coding_challenge_enrolments as e", "e.challenge_id", "c.id")
    .selectAll("c")
    .where("e.user_id", "=", userId)
    .where("c.status", "=", "published")
    .groupBy("c.id")
    .orderBy(sql`max(e.started_on)`, "desc")
    .orderBy("c.id")
    .execute();
}

/** The phases of this course's challenge that some learner has started. */
export async function listStartedPhaseKeys(
  db: DatabaseExecutor,
  courseId: string,
): Promise<string[]> {
  const rows = await db
    .selectFrom("coding_challenge_enrolments as e")
    .innerJoin("coding_challenges as c", "c.id", "e.challenge_id")
    .select("e.phase_key")
    .distinct()
    .where("c.course_id", "=", courseId)
    .execute();
  return rows.map((row) => row.phase_key);
}

/** The patterns of this course's challenge that some learner picked right. */
export async function listPickedPatternKeys(
  db: DatabaseExecutor,
  courseId: string,
): Promise<string[]> {
  const rows = await db
    .selectFrom("coding_challenge_picks as p")
    .innerJoin("coding_challenges as c", "c.id", "p.challenge_id")
    .select("p.right_key")
    .distinct()
    .where("c.course_id", "=", courseId)
    .where("p.correct", "=", true)
    .execute();
  return rows.map((row) => row.right_key);
}

/* --------------------------------------------------------------------- labs */

/**
 * Every item of a challenge with its lab. Entry and tests are those of the
 * version learners get; an unpublished lab has none.
 */
export function listItemsWithLabs(db: DatabaseExecutor, challengeId: string) {
  return db
    .selectFrom("coding_challenge_items as i")
    .innerJoin("coding_assignments as a", "a.id", "i.assignment_id")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .leftJoin("coding_exercise_versions as v", "v.id", "a.exercise_version_id")
    .leftJoin("course_lessons as l", (join) =>
      join.onRef("l.id", "=", "a.lesson_id").on("l.deleted_at", "is", null),
    )
    .selectAll("i")
    .select([
      "a.exercise_id",
      "a.lesson_id",
      "a.exercise_version_id as version_id",
      "l.is_published as lesson_published",
      "e.title",
      "e.kind",
      "e.difficulty",
      "e.estimated_minutes",
      "e.topics",
      "v.entry",
      sql<boolean>`e.deleted_at is not null`.as("deleted"),
      hasTests.as("has_tests"),
    ])
    .where("i.challenge_id", "=", challengeId)
    .orderBy("i.is_check")
    .orderBy("i.day")
    .orderBy("i.position")
    .execute();
}

/**
 * Every live lab on a lecture of the course, with the version learners get,
 * or the draft one while it is unpublished: what the import check reads.
 */
export function listCourseLabs(db: DatabaseExecutor, courseId: string) {
  return db
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .innerJoin("coding_exercise_versions as v", (join) =>
      join.on(
        "v.id",
        "=",
        sql<string>`coalesce(a.exercise_version_id, (
          select d.id from coding_exercise_versions d
          where d.exercise_id = a.exercise_id
          order by d.version_number desc
          limit 1
        ))`,
      ),
    )
    .selectAll("v")
    .select([
      "a.id as assignment_id",
      "a.lesson_id",
      "a.exercise_version_id as pinned_version_id",
      "a.note_only",
      "e.title",
      "e.kind",
    ])
    .where("a.course_id", "=", courseId)
    .where("a.lesson_id", "is not", null)
    .where("e.deleted_at", "is", null)
    .$narrowType<{ lesson_id: string }>()
    .execute();
}

/** Those of these labs whose exercise is placed a second time. */
export async function listLabsPlacedTwice(
  db: DatabaseExecutor,
  assignmentIds: readonly string[],
): Promise<string[]> {
  if (assignmentIds.length === 0) return [];
  const rows = await db
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_assignments as other", (join) =>
      join
        .onRef("other.exercise_id", "=", "a.exercise_id")
        .onRef("other.id", "!=", "a.id"),
    )
    .select("a.id")
    .distinct()
    .where("a.id", "in", [...assignmentIds])
    .execute();
  return rows.map((row) => row.id);
}

/** Whether a published challenge is of this course, or starts with it. */
export async function isCourseOfChallenge(
  db: DatabaseExecutor,
  courseId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("coding_challenges")
    .select("id")
    .where("status", "=", "published")
    .where((eb) =>
      eb.or([
        eb("course_id", "=", courseId),
        eb(sql<string>`definition->'prerequisite'->>'courseId'`, "=", courseId),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  return Boolean(row);
}

/**
 * Whether publishing would chain two challenges: one that starts with the
 * course of the other. The other one's items are not held back by the first
 * one's quick check, and its doors could close the check's own questions.
 */
export async function findChainedChallenge(
  db: DatabaseExecutor,
  courseId: string,
  prerequisiteId: string | undefined,
) {
  return await db
    .selectFrom("coding_challenges")
    .select("course_id")
    .where("status", "=", "published")
    .where((eb) =>
      eb.or([
        eb(sql<string>`definition->'prerequisite'->>'courseId'`, "=", courseId),
        ...(prerequisiteId ? [eb("course_id", "=", prerequisiteId)] : []),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
}

/* ------------------------------------------------------------ learner facts */

/** What the learner has done on each item of the challenge. */
export async function listItemStates(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
) {
  const result = await sql<{
    assignmentId: string;
    firstPassedAt: Date | null;
    solutionViewedAt: Date | null;
    pendingPass: boolean;
    serverPassed: boolean;
    lastPassedAt: Date | null;
  }>`
    select
      i.assignment_id as "assignmentId",
      s.first_passed_at as "firstPassedAt",
      s.solution_viewed_at as "solutionViewedAt",
      x."pendingPass",
      x."serverPassed",
      x."lastPassedAt"
    from coding_challenge_items i
    left join coding_learner_states s
      on s.assignment_id = i.assignment_id and s.user_id = ${userId}::uuid
    cross join lateral (
      select
        coalesce(bool_or(status = 'checking' and client_passed), false)
          as "pendingPass",
        coalesce(bool_or(status = 'checked' and passed and server_rerun), false)
          as "serverPassed",
        max(received_at) filter (where passed) as "lastPassedAt"
      from coding_submissions
      where assignment_id = i.assignment_id and user_id = ${userId}::uuid
    ) x
    where i.challenge_id = ${challengeId}::uuid
  `.execute(db);
  return result.rows;
}

/* --------------------------------------------------------------- enrolments */

export function listEnrolments(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
) {
  return db
    .selectFrom("coding_challenge_enrolments")
    .select(["phase_key", isoDate("started_on").as("started_on"), "created_at"])
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .orderBy("started_on")
    .orderBy("created_at")
    .execute();
}

const enrolment = (
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
  phaseKey: string,
) =>
  db
    .selectFrom("coding_challenge_enrolments")
    .select(["phase_key", isoDate("started_on").as("started_on"), "created_at"])
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .where("phase_key", "=", phaseKey);

/**
 * Starting twice keeps the first date: returns what is stored. `now` is the
 * app's clock, the one submissions are timed by: the database's own could run
 * ahead, and a first solve would then look older than the start.
 */
export async function insertEnrolment(
  db: DatabaseExecutor,
  input: {
    userId: string;
    challengeId: string;
    phaseKey: string;
    startedOn: string;
    now: Date;
  },
) {
  await db
    .insertInto("coding_challenge_enrolments")
    .values({
      user_id: input.userId,
      challenge_id: input.challengeId,
      phase_key: input.phaseKey,
      started_on: input.startedOn,
      created_at: input.now,
    } satisfies Insertable<CodingChallengeEnrolmentTable>)
    .onConflict((conflict) => conflict.doNothing())
    .execute();
  return await enrolment(
    db,
    input.userId,
    input.challengeId,
    input.phaseKey,
  ).executeTakeFirstOrThrow();
}

export function lockEnrolment(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
  phaseKey: string,
) {
  return enrolment(db, userId, challengeId, phaseKey)
    .forUpdate()
    .executeTakeFirst();
}

export async function moveStart(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
  phaseKey: string,
  startedOn: string,
) {
  await db
    .updateTable("coding_challenge_enrolments")
    .set({ started_on: startedOn })
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .where("phase_key", "=", phaseKey)
    .execute();
}

export async function deleteEnrolment(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
  phaseKey: string,
) {
  await db
    .deleteFrom("coding_challenge_enrolments")
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .where("phase_key", "=", phaseKey)
    .execute();
}

/* ------------------------------------------------- completions, mock starts */

/** True when this call recorded it. */
export async function insertCompletion(
  db: DatabaseExecutor,
  input: {
    userId: string;
    challengeId: string;
    phaseKey: string;
    completedAt: Date;
  },
): Promise<boolean> {
  const row = await db
    .insertInto("coding_challenge_completions")
    .values({
      user_id: input.userId,
      challenge_id: input.challengeId,
      phase_key: input.phaseKey,
      completed_at: input.completedAt,
    } satisfies Insertable<CodingChallengeCompletionTable>)
    .onConflict((conflict) => conflict.doNothing())
    .returning("user_id")
    .executeTakeFirst();
  return Boolean(row);
}

export function listCompletions(
  db: DatabaseExecutor,
  userId: string,
  challengeId?: string,
) {
  return db
    .selectFrom("coding_challenge_completions")
    .selectAll()
    .where("user_id", "=", userId)
    .$if(challengeId !== undefined, (query) =>
      query.where("challenge_id", "=", challengeId!),
    )
    .orderBy("completed_at")
    .execute();
}

export function listMockStarts(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
) {
  return db
    .selectFrom("coding_challenge_mock_starts")
    .select(["day", "started_at", "ends_at"])
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .orderBy("day")
    .execute();
}

/** A clock starts once: returns the stored one. */
export async function insertMockStart(
  db: DatabaseExecutor,
  input: {
    userId: string;
    challengeId: string;
    day: number;
    startedAt: Date;
    endsAt: Date;
  },
) {
  await db
    .insertInto("coding_challenge_mock_starts")
    .values({
      user_id: input.userId,
      challenge_id: input.challengeId,
      day: input.day,
      started_at: input.startedAt,
      ends_at: input.endsAt,
    } satisfies Insertable<CodingChallengeMockStartTable>)
    .onConflict((conflict) => conflict.doNothing())
    .execute();
  return await db
    .selectFrom("coding_challenge_mock_starts")
    .select(["day", "started_at", "ends_at"])
    .where("user_id", "=", input.userId)
    .where("challenge_id", "=", input.challengeId)
    .where("day", "=", input.day)
    .executeTakeFirstOrThrow();
}

/* -------------------------------------------------------------------- picks */

export function findPick(
  db: DatabaseExecutor,
  userId: string,
  assignmentId: string,
) {
  return db
    .selectFrom("coding_challenge_picks")
    .selectAll()
    .where("user_id", "=", userId)
    .where("assignment_id", "=", assignmentId)
    .executeTakeFirst();
}

/** A pick is locked: true only for the first one. */
export async function insertPick(
  db: DatabaseExecutor,
  row: Insertable<CodingChallengePickTable>,
): Promise<boolean> {
  const inserted = await db
    .insertInto("coding_challenge_picks")
    .values(row)
    .onConflict((conflict) => conflict.doNothing())
    .returning("user_id")
    .executeTakeFirst();
  return Boolean(inserted);
}

export async function markFound(
  db: DatabaseExecutor,
  userId: string,
  assignmentId: string,
  at: Date,
) {
  await db
    .updateTable("coding_challenge_picks")
    .set({ found_at: at })
    .where("user_id", "=", userId)
    .where("assignment_id", "=", assignmentId)
    .where("found_at", "is", null)
    .execute();
}

export function listPicks(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
) {
  return db
    .selectFrom("coding_challenge_picks")
    .selectAll()
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .execute();
}

/* ------------------------------------------------------------------- solves */

/** Only the first pass of a problem is kept: true when this one was. */
export async function insertSolve(
  db: DatabaseExecutor,
  row: Insertable<CodingChallengeSolveTable>,
): Promise<boolean> {
  const inserted = await db
    .insertInto("coding_challenge_solves")
    .values(row)
    .onConflict((conflict) => conflict.doNothing())
    .returning("user_id")
    .executeTakeFirst();
  return Boolean(inserted);
}

const solves = (db: DatabaseExecutor) =>
  db
    .selectFrom("coding_challenge_solves")
    .select([
      "user_id",
      "assignment_id",
      "challenge_id",
      "submission_id",
      "difficulty",
      "problem_type",
      "optimised",
      "zero_reason",
      "earned_at",
      "created_at",
    ]);

/** In the order they were noted. */
export function listSolves(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
) {
  return solves(db)
    .where("user_id", "=", userId)
    .where("challenge_id", "=", challengeId)
    .orderBy("created_at")
    .orderBy("submission_id")
    .execute();
}

/**
 * Every learner's solves for the ranking, a page at a time. `updatedAt` is
 * text with microseconds: a Date would drop them and repeat rows in the next
 * page.
 */
export function listSolvesForRewards(
  db: DatabaseExecutor,
  options: {
    since: Date;
    cursor?: { updatedAt: string; submissionId: string };
    limit: number;
  },
) {
  const { since, cursor, limit } = options;
  return solves(db)
    .select(
      sql<string>`to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
        "updatedAt",
      ),
    )
    .where("created_at", ">=", since)
    .$if(cursor !== undefined, (query) =>
      query.where(
        sql<boolean>`(created_at, submission_id)
          > (${cursor!.updatedAt}::timestamptz, ${cursor!.submissionId}::uuid)`,
      ),
    )
    .orderBy("created_at")
    .orderBy("submission_id")
    .limit(limit)
    .execute();
}

/* ------------------------------------------------- prerequisite, submission */

/** The published questions of these lessons, with how far the learner got. */
export async function listCourseQuestions(
  db: DatabaseExecutor,
  userId: string,
  courseId: string,
  lessonIds: readonly string[],
) {
  if (lessonIds.length === 0) return [];
  return await db
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .innerJoin("coding_exercise_versions as v", "v.id", "a.exercise_version_id")
    .leftJoin("coding_learner_states as s", (join) =>
      join.onRef("s.assignment_id", "=", "a.id").on("s.user_id", "=", userId),
    )
    .select([
      "a.id as assignment_id",
      "a.lesson_id",
      "e.title",
      "e.kind",
      "e.difficulty",
      "e.estimated_minutes",
      "s.first_passed_at",
      hasTests.as("has_tests"),
    ])
    .where("a.course_id", "=", courseId)
    .where("a.lesson_id", "in", [...lessonIds])
    .where("a.note_only", "=", false)
    .where("e.deleted_at", "is", null)
    .orderBy("a.created_at")
    .orderBy("a.id")
    .$narrowType<{ lesson_id: string }>()
    .execute();
}

export type CourseQuestionRow = Awaited<
  ReturnType<typeof listCourseQuestions>
>[number];

export function findSubmissionForSolve(
  db: DatabaseExecutor,
  submissionId: string,
) {
  return db
    .selectFrom("coding_submissions")
    .select([
      "user_id",
      "assignment_id",
      "status",
      "passed",
      "server_rerun",
      "received_at",
    ])
    .where("id", "=", submissionId)
    .executeTakeFirst();
}

/* ------------------------------------------------------------- quick check */

const quickChecks = (db: DatabaseExecutor) =>
  db
    .selectFrom("coding_quick_checks as q")
    .select([
      "q.id",
      "q.challenge_id",
      sql<CodingQuickCheckQuestion[]>`q.questions`.as("questions"),
      "q.started_at",
      "q.finished_at",
      "q.finished_zone",
      "q.passed",
    ]);

const holds = (assignmentId: string) =>
  sql<boolean>`q.questions @> ${JSON.stringify([{ assignmentId }])}::jsonb`;

/** The learner's checks, newest first. */
export function listQuickChecks(
  db: DatabaseExecutor,
  userId: string,
  challengeId: string,
) {
  return quickChecks(db)
    .where("q.user_id", "=", userId)
    .where("q.challenge_id", "=", challengeId)
    .orderBy("q.started_at", "desc")
    .execute();
}

export type QuickCheckRow = Awaited<ReturnType<typeof listQuickChecks>>[number];

/** The running check that holds this lab, with its published challenge. */
export function findRunningCheck(
  db: DatabaseExecutor,
  userId: string,
  assignmentId: string,
) {
  return quickChecks(db)
    .innerJoin("coding_challenges as c", "c.id", "q.challenge_id")
    .select(["c.slug", "c.definition"])
    .where("q.user_id", "=", userId)
    .where("q.finished_at", "is", null)
    .where("c.status", "=", "published")
    .where(holds(assignmentId))
    .executeTakeFirst();
}

/** The running check that holds this lab, locked: its last pass ends it. */
export function lockRunningCheck(
  db: DatabaseExecutor,
  userId: string,
  assignmentId: string,
) {
  return quickChecks(db)
    .where("q.user_id", "=", userId)
    .where("q.finished_at", "is", null)
    .where(holds(assignmentId))
    .forUpdate()
    .executeTakeFirst();
}

/** False when one is running already: a second click, or another window. */
export async function insertQuickCheck(
  db: DatabaseExecutor,
  input: {
    id: string;
    userId: string;
    challengeId: string;
    questions: CodingQuickCheckQuestion[];
    startedAt: Date;
  },
): Promise<boolean> {
  const row = await db
    .insertInto("coding_quick_checks")
    .values({
      id: input.id,
      user_id: input.userId,
      challenge_id: input.challengeId,
      questions: toJson(input.questions),
      started_at: input.startedAt,
      finished_at: null,
      finished_zone: null,
    })
    .onConflict((conflict) =>
      conflict
        .columns(["user_id", "challenge_id"])
        .where("finished_at", "is", null)
        .doNothing(),
    )
    .returning("id")
    .executeTakeFirst();
  return Boolean(row);
}

export async function finishQuickCheck(
  db: DatabaseExecutor,
  id: string,
  input: { passed: boolean; finishedAt: Date; zone?: string },
) {
  await db
    .updateTable("coding_quick_checks")
    .set({
      passed: input.passed,
      finished_at: input.finishedAt,
      finished_zone: input.zone ?? null,
    })
    .where("id", "=", id)
    .where("finished_at", "is", null)
    .execute();
}

/** Changes what a running check asks. False when it changed or ended meanwhile. */
export async function replaceCheckQuestions(
  db: DatabaseExecutor,
  check: Pick<QuickCheckRow, "id" | "questions">,
  questions: CodingQuickCheckQuestion[],
): Promise<boolean> {
  const { numUpdatedRows } = await db
    .updateTable("coding_quick_checks")
    .set({ questions: toJson(questions) })
    .where("id", "=", check.id)
    .where("finished_at", "is", null)
    .where("questions", "=", toJson(check.questions))
    .executeTakeFirst();
  return numUpdatedRows > 0n;
}

/** Takes back a running check nobody can pass: the try does not count. */
export async function deleteRunningCheck(db: DatabaseExecutor, id: string) {
  await db
    .deleteFrom("coding_quick_checks")
    .where("id", "=", id)
    .where("finished_at", "is", null)
    .execute();
}

/** The learner's tries at these labs while the check ran. */
export async function listCheckResults(
  db: DatabaseExecutor,
  userId: string,
  assignmentIds: readonly string[],
  startedAt: Date,
  finishedAt: Date | null,
) {
  if (assignmentIds.length === 0) return [];
  return await db
    .selectFrom("coding_submissions")
    .select([
      "assignment_id",
      sql<boolean>`bool_or(status = 'checked' and passed and server_rerun)`.as(
        "passed",
      ),
      sql<boolean>`bool_or(status = 'checking' and client_passed)`.as(
        "pending",
      ),
      sql<number>`count(*)::int`.as("tries"),
    ])
    .where("user_id", "=", userId)
    .where("assignment_id", "in", [...assignmentIds])
    .where("received_at", ">=", startedAt)
    .$if(finishedAt !== null, (query) =>
      query.where("received_at", "<=", finishedAt!),
    )
    .groupBy("assignment_id")
    .execute();
}
