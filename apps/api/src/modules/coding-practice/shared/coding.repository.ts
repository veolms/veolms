import type {
  CodingAssignmentTable,
  CodingExerciseTable,
  CodingExerciseVersionTable,
  DatabaseExecutor,
} from "@veolms/database";
import { sql, type Insertable, type Updateable } from "kysely";

/** jsonb columns are written as JSON text: arrays would become SQL arrays. */
export const toJson = (value: unknown) => JSON.stringify(value ?? null);

/* ---------------------------------------------------------------- exercises */

export async function insertExercise(
  database: DatabaseExecutor,
  values: Insertable<CodingExerciseTable>,
) {
  await database.insertInto("coding_exercises").values(values).execute();
}

export function findExercise(database: DatabaseExecutor, id: string) {
  return database
    .selectFrom("coding_exercises")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/** An exercise whether or not it was deleted: what a restore looks up. */
export function findExerciseWithDeleted(
  database: DatabaseExecutor,
  id: string,
) {
  return database
    .selectFrom("coding_exercises")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

/**
 * Brings a deleted exercise back by clearing `deleted_at`, and only that:
 * the delete changes nothing else on the row. It updates only a row that is
 * still deleted, so a restore sent twice (or at the same time) changes
 * nothing the second time. Returns whether this call restored it.
 */
export async function restoreExercise(database: DatabaseExecutor, id: string) {
  const restored = await database
    .updateTable("coding_exercises")
    .set({ deleted_at: null })
    .where("id", "=", id)
    .where("deleted_at", "is not", null)
    .returning("id")
    .executeTakeFirst();
  return Boolean(restored);
}

export async function updateExercise(
  database: DatabaseExecutor,
  id: string,
  values: Updateable<CodingExerciseTable>,
) {
  await database
    .updateTable("coding_exercises")
    .set(values)
    .where("id", "=", id)
    .execute();
}

/**
 * A course's exercises with what each card shows: the newest published
 * version and whether a draft newer than it exists.
 */
export function listCourseExercises(
  database: DatabaseExecutor,
  courseId: string,
) {
  return database
    .selectFrom("coding_exercises as e")
    .select([
      "e.id",
      "e.title",
      "e.kind",
      "e.difficulty",
      "e.estimated_minutes",
      "e.status",
      "e.updated_at",
      sql<number | null>`(
        select max(v.version_number) from coding_exercise_versions v
        where v.exercise_id = e.id and v.published_at is not null
      )`.as("latest_published"),
      sql<number>`(
        select max(v.version_number) from coding_exercise_versions v
        where v.exercise_id = e.id
      )`.as("latest_version"),
    ])
    .where("e.course_id", "=", courseId)
    .where("e.deleted_at", "is", null)
    .orderBy("e.created_at", "asc")
    .limit(500)
    .execute();
}

/* ----------------------------------------------------------------- versions */

export async function insertVersion(
  database: DatabaseExecutor,
  values: Insertable<CodingExerciseVersionTable>,
) {
  await database
    .insertInto("coding_exercise_versions")
    .values(values)
    .execute();
}

export function findVersion(database: DatabaseExecutor, id: string) {
  return database
    .selectFrom("coding_exercise_versions")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export function findLatestVersion(
  database: DatabaseExecutor,
  exerciseId: string,
) {
  return database
    .selectFrom("coding_exercise_versions")
    .selectAll()
    .where("exercise_id", "=", exerciseId)
    .orderBy("version_number", "desc")
    .limit(1)
    .executeTakeFirst();
}

export function findLatestPublishedVersion(
  database: DatabaseExecutor,
  exerciseId: string,
) {
  return database
    .selectFrom("coding_exercise_versions")
    .selectAll()
    .where("exercise_id", "=", exerciseId)
    .where("published_at", "is not", null)
    .orderBy("version_number", "desc")
    .limit(1)
    .executeTakeFirst();
}

export function listVersions(database: DatabaseExecutor, exerciseId: string) {
  return database
    .selectFrom("coding_exercise_versions")
    .select(["id", "version_number", "published_at"])
    .where("exercise_id", "=", exerciseId)
    .orderBy("version_number", "desc")
    .execute();
}

export async function updateVersion(
  database: DatabaseExecutor,
  id: string,
  values: Updateable<CodingExerciseVersionTable>,
) {
  await database
    .updateTable("coding_exercise_versions")
    .set(values)
    .where("id", "=", id)
    .where("published_at", "is", null)
    .execute();
}

/* -------------------------------------------------------------- assignments */

const assignmentColumns = [
  "a.id",
  "a.exercise_id",
  "a.exercise_version_id",
  "a.course_id",
  "a.lesson_id",
  "a.required",
  "a.note_only",
  "a.solution_policy",
  "a.solution_after_failed_submits",
  "v.version_number",
] as const;

/**
 * An assignment as stored, published or not: staff open a draft question
 * as a student would see it (the preview).
 */
export function findAssignmentRow(database: DatabaseExecutor, id: string) {
  return database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select([
      "a.id",
      "a.exercise_id",
      "a.exercise_version_id",
      "a.course_id",
      "a.lesson_id",
      "a.required",
      "a.note_only",
      "a.solution_policy",
      "a.solution_after_failed_submits",
    ])
    .where("a.id", "=", id)
    .where("e.deleted_at", "is", null)
    .executeTakeFirst();
}

/** A live assignment (published version), as learners and results see it. */
export function findAssignment(database: DatabaseExecutor, id: string) {
  return (
    database
      .selectFrom("coding_assignments as a")
      .innerJoin(
        "coding_exercise_versions as v",
        "v.id",
        "a.exercise_version_id",
      )
      // A deleted lab keeps its placements until it is restored: hidden.
      .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
      .select(assignmentColumns)
      .where("a.id", "=", id)
      .where("e.deleted_at", "is", null)
      .$narrowType<{ exercise_version_id: string }>()
      .executeTakeFirst()
  );
}

/**
 * Publishing moves every lecture the question is on to the new version:
 * learners get the edited question (their code is kept).
 */
export async function pinAssignments(
  database: DatabaseExecutor,
  exerciseId: string,
  versionId: string,
  now: Date,
) {
  await database
    .updateTable("coding_assignments")
    .set({ exercise_version_id: versionId, updated_at: now })
    .where("exercise_id", "=", exerciseId)
    .execute();
}

/** Every lecture link of a course's exercises, with the lecture's title. */
export function listCourseLinks(database: DatabaseExecutor, courseId: string) {
  return database
    .selectFrom("coding_assignments as a")
    .leftJoin("coding_exercise_versions as v", "v.id", "a.exercise_version_id")
    .innerJoin("course_lessons as l", "l.id", "a.lesson_id")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select([...assignmentColumns, "l.title as lesson_title"])
    .where("a.course_id", "=", courseId)
    .where("a.lesson_id", "is not", null)
    .where("e.deleted_at", "is", null)
    .orderBy("a.created_at")
    .$narrowType<{ lesson_id: string }>()
    .execute();
}

export function listLinksByExercise(
  database: DatabaseExecutor,
  exerciseId: string,
) {
  return database
    .selectFrom("coding_assignments as a")
    .leftJoin("coding_exercise_versions as v", "v.id", "a.exercise_version_id")
    .select(assignmentColumns)
    .where("a.exercise_id", "=", exerciseId)
    .execute();
}

/**
 * The course's practice for one learner: every published question on its
 * lectures, with the lecture and how far they got. The lessons playlist
 * marks the lectures that have practice with it.
 */
export function listCoursePractice(
  database: DatabaseExecutor,
  courseId: string,
  userId: string,
  /** Staff who manage the course also see unpublished questions. */
  includeDrafts = false,
  /** Labs that live only in the notes are for staff and the notes' picker. */
  includeNoteOnly = includeDrafts,
) {
  return database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .leftJoin("coding_learner_states as s", (join) =>
      join.onRef("s.assignment_id", "=", "a.id").on("s.user_id", "=", userId),
    )
    .select([
      "a.id",
      "a.lesson_id",
      "a.exercise_version_id",
      "e.title",
      "e.kind",
      "e.difficulty",
      "e.estimated_minutes",
      "s.attempts_count",
      "s.first_passed_at",
    ])
    .$if(!includeNoteOnly, (query) => query.where("a.note_only", "=", false))
    .where("a.course_id", "=", courseId)
    .where("a.lesson_id", "is not", null)
    .$if(!includeDrafts, (query) =>
      query.where("a.exercise_version_id", "is not", null),
    )
    .where("e.deleted_at", "is", null)
    .orderBy("a.created_at")
    .$narrowType<{ lesson_id: string }>()
    .execute();
}

/**
 * A lecture's live practice for one learner: published exercises in the
 * order they were attached, with how far the learner got.
 */
export function listLecturePractice(
  database: DatabaseExecutor,
  lessonId: string,
  userId: string,
  /** Staff who manage the course also see unpublished questions. */
  includeDrafts = false,
  /** Labs that live only in the notes are for staff and the notes' picker. */
  includeNoteOnly = includeDrafts,
) {
  return database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .leftJoin("coding_learner_states as s", (join) =>
      join.onRef("s.assignment_id", "=", "a.id").on("s.user_id", "=", userId),
    )
    .select([
      "a.id",
      "a.lesson_id",
      "a.exercise_version_id",
      "e.title",
      "e.kind",
      "e.difficulty",
      "e.estimated_minutes",
      "a.note_only",
      "s.attempts_count",
      "s.first_passed_at",
    ])
    .$if(!includeNoteOnly, (query) => query.where("a.note_only", "=", false))
    .where("a.lesson_id", "=", lessonId)
    .$if(!includeDrafts, (query) =>
      query.where("a.exercise_version_id", "is not", null),
    )
    .where("e.deleted_at", "is", null)
    .orderBy("a.created_at")
    .execute();
}

export async function insertAssignment(
  database: DatabaseExecutor,
  values: Insertable<CodingAssignmentTable>,
) {
  await database.insertInto("coding_assignments").values(values).execute();
}

/** A restore puts a kept placement back as the page showed it. */
export async function updateAssignment(
  database: DatabaseExecutor,
  id: string,
  values: Updateable<CodingAssignmentTable>,
) {
  await database
    .updateTable("coding_assignments")
    .set(values)
    .where("id", "=", id)
    .execute();
}

/** Whether any placement, of any lab, has this id. */
export async function assignmentIdTaken(
  database: DatabaseExecutor,
  id: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("coding_assignments")
    .select("id")
    .where("id", "=", id)
    .executeTakeFirst();
  return Boolean(row);
}

/**
 * Takes the placement's row for this transaction. A learner's first save on
 * it needs the row too, so a check for learner work made after this one is
 * not undone by a save that was still on its way.
 */
export async function lockAssignment(database: DatabaseExecutor, id: string) {
  await database
    .selectFrom("coding_assignments")
    .select("id")
    .where("id", "=", id)
    .forUpdate()
    .execute();
}

export async function deleteAssignment(database: DatabaseExecutor, id: string) {
  await database
    .deleteFrom("coding_assignments")
    .where("id", "=", id)
    .execute();
}

export async function countSubmissions(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  const row = await database
    .selectFrom("coding_submissions")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("assignment_id", "=", assignmentId)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * Whether any learner has work saved on the assignment: code kept for later
 * (a draft), practice time and progress (a learner state), or a post about it. Deleting the
 * assignment would erase it.
 */
export async function hasLearnerWork(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  const [draft, state, post] = await Promise.all([
    database
      .selectFrom("coding_drafts")
      .select("assignment_id")
      .where("assignment_id", "=", assignmentId)
      .limit(1)
      .executeTakeFirst(),
    database
      .selectFrom("coding_learner_states")
      .select("assignment_id")
      .where("assignment_id", "=", assignmentId)
      .limit(1)
      .executeTakeFirst(),
    database
      .selectFrom("learning_threads")
      .select("id")
      .where("question_assignment_id", "=", assignmentId)
      .limit(1)
      .executeTakeFirst(),
  ]);
  return Boolean(draft || state || post);
}

/**
 * The learners whose work deleting these assignments would erase: a
 * submission (`countSubmissions`), a draft or a learner state
 * (`hasLearnerWork`). Each learner once.
 */
export async function countLearnersWithWork(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
): Promise<number> {
  if (assignmentIds.length === 0) return 0;
  const ids = [...assignmentIds];
  const row = await database
    .selectFrom(
      database
        .selectFrom("coding_drafts")
        .select("user_id")
        .where("assignment_id", "in", ids)
        .union(
          database
            .selectFrom("coding_learner_states")
            .select("user_id")
            .where("assignment_id", "in", ids),
        )
        .union(
          database
            .selectFrom("coding_submissions")
            .select("user_id")
            .where("assignment_id", "in", ids),
        )
        .as("work"),
    )
    .select(sql<number>`count(*)::int`.as("count"))
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * The lessons whose lab list shows the exercise (a placement only in the
 * notes is not one); deleted lessons left out.
 */
export async function countExerciseLessons(
  database: DatabaseExecutor,
  exerciseId: string,
): Promise<number> {
  const row = await database
    .selectFrom("coding_assignments as a")
    .innerJoin("course_lessons as l", "l.id", "a.lesson_id")
    .select(sql<number>`count(distinct a.lesson_id)::int`.as("count"))
    .where("a.exercise_id", "=", exerciseId)
    .where("a.note_only", "=", false)
    .where("l.deleted_at", "is", null)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/** Exercises, not deleted, in the lab list of any of these lessons. */
export async function countLessonExercises(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<number> {
  if (lessonIds.length === 0) return 0;
  const row = await database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select(sql<number>`count(distinct a.exercise_id)::int`.as("count"))
    .where("a.lesson_id", "in", [...lessonIds])
    .where("a.note_only", "=", false)
    .where("e.deleted_at", "is", null)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/** A lesson whether or not it was deleted: what a restore checks a link against. */
/**
 * Whether the lecture is still there and not deleted, taking its row so a
 * delete of it that starts meanwhile waits until this transaction ends.
 */
export async function lockLiveLesson(
  database: DatabaseExecutor,
  lessonId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("course_lessons")
    .select("id")
    .where("id", "=", lessonId)
    .where("deleted_at", "is", null)
    .forShare()
    .executeTakeFirst();
  return Boolean(row);
}

export function findLessonWithDeleted(
  database: DatabaseExecutor,
  lessonId: string,
) {
  return database
    .selectFrom("course_lessons")
    .select(["id", "course_id", "deleted_at"])
    .where("id", "=", lessonId)
    .executeTakeFirst();
}

/**
 * Moves one assignment between the lesson's lab list and its notes only, and
 * makes it not required. Turning note-only on happens only while nobody has
 * submitted it, checked in the same statement so a submit cannot slip in
 * between. Returns whether a row changed.
 */
export async function updateAssignmentPlacement(
  database: DatabaseExecutor,
  id: string,
  noteOnly: boolean,
  now: Date,
) {
  const result = await database
    .updateTable("coding_assignments")
    .set({ note_only: noteOnly, required: false, updated_at: now })
    .where("id", "=", id)
    .$if(noteOnly, (query) =>
      query.where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("coding_submissions")
              .select("coding_submissions.id")
              .whereRef(
                "coding_submissions.assignment_id",
                "=",
                "coding_assignments.id",
              ),
          ),
        ),
      ),
    )
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

/** The draft and published note of every lesson of a course that has notes. */
export function listCourseNoteDocs(
  database: DatabaseExecutor,
  courseId: string,
) {
  return database
    .selectFrom("course_lesson_notes as n")
    .innerJoin("course_lessons as l", "l.id", "n.lesson_id")
    .select(["n.lesson_id", "n.doc", "n.published_doc"])
    .where("l.course_id", "=", courseId)
    .where("n.deleted_at", "is", null)
    .execute();
}

/* ------------------------------------------------------------------ learner */

export function findLearnerState(
  database: DatabaseExecutor,
  userId: string,
  assignmentId: string,
) {
  return database
    .selectFrom("coding_learner_states")
    .selectAll()
    .where("user_id", "=", userId)
    .where("assignment_id", "=", assignmentId)
    .executeTakeFirst();
}

/**
 * The learner's newest code for the lesson: their draft or their latest
 * submission that kept its code, whichever is newer. One read.
 */
export async function findLatestCode(
  database: DatabaseExecutor,
  userId: string,
  assignmentId: string,
) {
  const [draft, submission] = await Promise.all([
    database
      .selectFrom("coding_drafts")
      .select(["exercise_version_id", "files", "updated_at"])
      .where("user_id", "=", userId)
      .where("assignment_id", "=", assignmentId)
      .executeTakeFirst(),
    database
      .selectFrom("coding_submissions")
      .select(["exercise_version_id", "files", "created_at as updated_at"])
      .where("user_id", "=", userId)
      .where("assignment_id", "=", assignmentId)
      .where("files", "is not", null)
      .orderBy("created_at", "desc")
      .limit(1)
      .executeTakeFirst(),
  ]);
  if (!draft) return submission ?? null;
  if (!submission) return draft;
  return submission.updated_at > draft.updated_at ? submission : draft;
}

export async function upsertDraft(
  database: DatabaseExecutor,
  input: {
    userId: string;
    assignmentId: string;
    versionId: string;
    files: unknown;
    now: Date;
  },
) {
  await database
    .insertInto("coding_drafts")
    .values({
      user_id: input.userId,
      assignment_id: input.assignmentId,
      exercise_version_id: input.versionId,
      files: toJson(input.files),
      updated_at: input.now,
    })
    .onConflict((conflict) =>
      conflict.columns(["user_id", "assignment_id"]).doUpdateSet({
        exercise_version_id: input.versionId,
        files: toJson(input.files),
        updated_at: input.now,
      }),
    )
    .execute();
}

export async function insertSubmission(
  database: DatabaseExecutor,
  values: {
    id: string;
    userId: string;
    assignmentId: string;
    versionId: string;
    suiteHash: string;
    passed: boolean;
    passedCount: number;
    totalCount: number;
    failedTestIds: string[];
    files: unknown;
    results: unknown;
    durationMs: number | null;
    solveSeconds: number | null;
    now: Date;
  },
) {
  await database
    .insertInto("coding_submissions")
    .values({
      id: values.id,
      user_id: values.userId,
      assignment_id: values.assignmentId,
      exercise_version_id: values.versionId,
      suite_hash: values.suiteHash,
      passed: values.passed,
      passed_count: values.passedCount,
      total_count: values.totalCount,
      failed_test_ids: values.failedTestIds,
      files: toJson(values.files),
      results: toJson(values.results),
      duration_ms: values.durationMs,
      solve_seconds: values.solveSeconds,
      created_at: values.now,
    })
    .execute();
}

/**
 * How long a "checking" row belongs to the process that stored it (and to the
 * sweep's claim): the sweep takes the row only if that process died or failed.
 */
export const CHECK_LEASE_MS = 120_000;

/**
 * Stores an attempt as "checking", leased to the caller for CHECK_LEASE_MS so
 * the sweep does not run the same check at once; a repeated attempt id returns the first row.
 * Null means this attempt id is already used by another learner or assignment.
 */
export async function insertCheckingSubmission(
  database: DatabaseExecutor,
  input: {
    id: string;
    userId: string;
    assignmentId: string;
    versionId: string;
    suiteHash: string;
    attemptId: string | null;
    source: "website" | "editor";
    files: unknown;
    clientPassed: boolean;
    clientResults: unknown;
    durationMs: number | null;
    solveSeconds: number | null;
    now: Date;
    /** When the learner made it, if earlier than `now` (an attempt sent late). */
    createdAt?: Date;
  },
): Promise<{ inserted: boolean; id: string } | null> {
  const row = await database
    .insertInto("coding_submissions")
    .values({
      id: input.id,
      user_id: input.userId,
      assignment_id: input.assignmentId,
      exercise_version_id: input.versionId,
      suite_hash: input.suiteHash,
      // Not a pass until the server's own check says so.
      passed: false,
      passed_count: 0,
      total_count: 0,
      failed_test_ids: [],
      files: toJson(input.files),
      results: null,
      duration_ms: input.durationMs,
      solve_seconds: input.solveSeconds,
      created_at: input.createdAt ?? input.now,
      status: "checking",
      attempt_id: input.attemptId,
      source: input.source,
      client_passed: input.clientPassed,
      client_results: toJson(input.clientResults),
      received_at: input.now,
      check_next_at: input.now,
      check_lease_until: new Date(input.now.getTime() + CHECK_LEASE_MS),
    })
    .onConflict((conflict) =>
      conflict
        .column("attempt_id")
        .where("attempt_id", "is not", null)
        .doNothing(),
    )
    .returning("id")
    .executeTakeFirst();
  if (row) return { inserted: true, id: row.id };
  const existing = await database
    .selectFrom("coding_submissions")
    .select("id")
    .where("attempt_id", "=", input.attemptId)
    .where("user_id", "=", input.userId)
    .where("assignment_id", "=", input.assignmentId)
    .executeTakeFirst();
  if (!existing) return null;
  return { inserted: false, id: existing.id };
}

export function findSubmissionById(database: DatabaseExecutor, id: string) {
  return database
    .selectFrom("coding_submissions")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export function findSubmissionByAttempt(
  database: DatabaseExecutor,
  input: { userId: string; attemptId: string },
) {
  return database
    .selectFrom("coding_submissions")
    .selectAll()
    .where("user_id", "=", input.userId)
    .where("attempt_id", "=", input.attemptId)
    .executeTakeFirst();
}

/** The server's verdict; false when the row is no longer "checking". */
export async function finishCheck(
  database: DatabaseExecutor,
  input: {
    id: string;
    passed: boolean;
    passedCount: number;
    totalCount: number;
    failedTestIds: string[];
    results: unknown;
    /** Null when no checker ran (the learner's own report was kept). */
    serverNodeVersion: string | null;
    /** Whether the server itself ran the checker for this verdict. */
    rerun: boolean;
    now: Date;
  },
): Promise<boolean> {
  const done = await database
    .updateTable("coding_submissions")
    .set({
      status: "checked",
      passed: input.passed,
      passed_count: input.passedCount,
      total_count: input.totalCount,
      failed_test_ids: input.failedTestIds,
      results: toJson(input.results),
      server_node_version: input.serverNodeVersion,
      server_rerun: input.rerun,
      checked_at: input.now,
      check_next_at: null,
      check_lease_until: null,
      check_error: null,
    })
    .where("id", "=", input.id)
    .where("status", "=", "checking")
    .returning("id")
    .executeTakeFirst();
  return done !== undefined;
}

/**
 * A check that could not run: retried at `nextAt`, or given up as "error".
 * Returns the row it changed, undefined when it was no longer "checking".
 */
export async function failCheck(
  database: DatabaseExecutor,
  input: { id: string; error: string; giveUp: boolean; nextAt: Date },
) {
  return await database
    .updateTable("coding_submissions")
    .set({
      check_error: input.error.slice(0, 500),
      check_lease_until: null,
      // An error is as final as a verdict: it gets a time too, so a client
      // that missed its signal can be told (listCheckedSince).
      ...(input.giveUp
        ? { status: "error", check_next_at: null, checked_at: input.nextAt }
        : { check_next_at: input.nextAt }),
    })
    .where("id", "=", input.id)
    .where("status", "=", "checking")
    .returning(["id", "user_id", "assignment_id", "attempt_id"])
    .executeTakeFirst();
}

/**
 * Checks that ended (a verdict, or given up as "error") since `since` for
 * these learners: one page in id order, `limit` rows after the id `after`.
 */
export function listCheckedSince(
  database: DatabaseExecutor,
  input: { userIds: string[]; since: Date; after?: string; limit?: number },
) {
  return database
    .selectFrom("coding_submissions")
    .select(["id", "user_id", "assignment_id", "attempt_id"])
    .where("user_id", "in", input.userIds)
    .where("status", "in", ["checked", "error"])
    .where("checked_at", ">=", input.since)
    .$if(input.after !== undefined, (query) =>
      query.where("id", ">", input.after!),
    )
    .orderBy("id")
    .limit(input.limit ?? 500)
    .execute();
}

/** Takes the oldest due "checking" row for `leaseMs`; undefined when none. */
export async function claimCheckingSubmission(
  database: DatabaseExecutor,
  input: { leaseMs: number; now: Date },
) {
  const result = await sql<{
    id: string;
    check_tries: number;
    received_at: Date;
  }>`
    update coding_submissions
    set check_lease_until = ${new Date(input.now.getTime() + input.leaseMs)},
        check_tries = check_tries + 1
    where id = (
      select id from coding_submissions
      where status = 'checking'
        and check_next_at <= ${input.now}
        and (check_lease_until is null or check_lease_until < ${input.now})
      order by check_next_at asc
      limit 1
      for update skip locked
    )
    returning id, check_tries, received_at
  `.execute(database);
  return result.rows[0];
}

/**
 * Editor attempts keep their code and results only for the newest `keep`
 * failed ones; older ones keep their counts and failed test ids.
 */
export async function pruneEditorAttempts(
  database: DatabaseExecutor,
  input: { userId: string; assignmentId: string; keep: number },
) {
  await sql`
    update coding_submissions
    set files = null, results = null, client_results = null
    where user_id = ${input.userId}::uuid
      and assignment_id = ${input.assignmentId}::uuid
      and source = 'editor'
      and passed = false
      and status <> 'checking'
      and files is not null
      and id not in (
        select id from coding_submissions
        where user_id = ${input.userId}::uuid
          and assignment_id = ${input.assignmentId}::uuid
          and source = 'editor'
          and passed = false
          and status <> 'checking'
        order by created_at desc
        limit ${input.keep}
      )
  `.execute(database);
}

/** Counts the attempt; the first pass (and the submission that set it) is kept, never moved. */
export function recordAttempt(
  database: DatabaseExecutor,
  input: {
    userId: string;
    assignmentId: string;
    versionId: string;
    submissionId: string;
    passed: boolean;
    /** The learner's timer at this submit; a pass keeps the fastest. */
    solveSeconds: number | null;
    now: Date;
  },
) {
  const failed = input.passed ? 0 : 1;
  const passedAt = input.passed ? input.now : null;
  const passedVersion = input.passed ? input.versionId : null;
  const passedSubmission = input.passed ? input.submissionId : null;
  const solve = input.passed ? input.solveSeconds : null;
  return database
    .insertInto("coding_learner_states")
    .values({
      user_id: input.userId,
      assignment_id: input.assignmentId,
      attempts_count: 1,
      failed_attempts_count: failed,
      first_opened_at: input.now,
      first_passed_at: passedAt,
      first_pass_submission_id: passedSubmission,
      passed_version_id: passedVersion,
      last_submitted_at: input.now,
      best_solve_seconds: solve,
      updated_at: input.now,
    })
    .onConflict((conflict) =>
      conflict.columns(["user_id", "assignment_id"]).doUpdateSet({
        attempts_count: sql`coding_learner_states.attempts_count + 1`,
        failed_attempts_count: sql`coding_learner_states.failed_attempts_count + ${failed}`,
        first_pass_submission_id: sql`case when coding_learner_states.first_passed_at is null then ${passedSubmission}::uuid else coding_learner_states.first_pass_submission_id end`,
        first_passed_at: sql`coalesce(coding_learner_states.first_passed_at, ${passedAt}::timestamptz)`,
        passed_version_id: sql`coalesce(coding_learner_states.passed_version_id, ${passedVersion}::uuid)`,
        best_solve_seconds: sql`least(coding_learner_states.best_solve_seconds, ${solve}::int)`,
        last_submitted_at: input.now,
        updated_at: input.now,
      }),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
}

/**
 * Failed attempts keep their code only for the newest `keep`; older ones
 * keep their counts and failed test ids, which analytics read.
 */
export async function pruneFailedSubmissions(
  database: DatabaseExecutor,
  input: { userId: string; assignmentId: string; keep: number },
) {
  await sql`
    update coding_submissions
    set files = null, results = null, client_results = null
    where user_id = ${input.userId}::uuid
      and assignment_id = ${input.assignmentId}::uuid
      and passed = false
      and source = 'website'
      and status <> 'checking'
      and files is not null
      and id not in (
        select id from coding_submissions
        where user_id = ${input.userId}::uuid
          and assignment_id = ${input.assignmentId}::uuid
          and passed = false
          and source = 'website'
          and status <> 'checking'
        order by created_at desc
        limit ${input.keep}
      )
  `.execute(database);
}

export function recordSolutionView(
  database: DatabaseExecutor,
  input: { userId: string; assignmentId: string; now: Date },
) {
  return database
    .insertInto("coding_learner_states")
    .values({
      user_id: input.userId,
      assignment_id: input.assignmentId,
      first_opened_at: input.now,
      solution_viewed_at: input.now,
      solution_viewed_before_pass: true,
      updated_at: input.now,
    })
    .onConflict((conflict) =>
      conflict.columns(["user_id", "assignment_id"]).doUpdateSet({
        solution_viewed_at: sql`coalesce(coding_learner_states.solution_viewed_at, ${input.now}::timestamptz)`,
        solution_viewed_before_pass: sql`coding_learner_states.solution_viewed_before_pass or (coding_learner_states.solution_viewed_at is null and coding_learner_states.first_passed_at is null)`,
        updated_at: input.now,
      }),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
}

export function listSubmissions(
  database: DatabaseExecutor,
  input: {
    userId: string;
    assignmentId: string;
    /** Only this source's submissions; the limit applies after this. */
    source?: "editor" | "website";
    limit: number;
  },
) {
  return database
    .selectFrom("coding_submissions as s")
    .innerJoin("coding_exercise_versions as v", "v.id", "s.exercise_version_id")
    .select([
      "s.id",
      "s.passed",
      "s.passed_count",
      "s.total_count",
      "s.failed_test_ids",
      "s.files",
      "s.results",
      "s.created_at",
      "s.duration_ms",
      "s.solve_seconds",
      "s.status",
      "s.attempt_id",
      "s.source",
      "s.server_rerun",
      "v.version_number",
    ])
    .where("s.user_id", "=", input.userId)
    .where("s.assignment_id", "=", input.assignmentId)
    .$if(input.source !== undefined, (query) =>
      query.where("s.source", "=", input.source!),
    )
    .orderBy("s.created_at", "desc")
    .limit(input.limit)
    .execute();
}

/* ---------------------------------------------------------------- analytics */

export function listLearnerStates(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  return database
    .selectFrom("coding_learner_states")
    .selectAll()
    .where("assignment_id", "=", assignmentId)
    .orderBy("updated_at", "desc")
    .limit(5_000)
    .execute();
}

export async function countDraftOnlyLearners(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  const row = await database
    .selectFrom("coding_drafts as d")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("d.assignment_id", "=", assignmentId)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom("coding_learner_states as s")
            .select("s.user_id")
            .whereRef("s.user_id", "=", "d.user_id")
            .whereRef("s.assignment_id", "=", "d.assignment_id"),
        ),
      ),
    )
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * Per learner: attempts up to and including their first pass. An editor
 * attempt is dated when it was made, so the cutoff is when the first passing
 * submission was made, not when the server settled it.
 */
export async function listAttemptsToPass(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  const result = await sql<{ attempts: number }>`
    select count(*)::int as attempts
    from coding_submissions sub
    join coding_learner_states st
      on st.user_id = sub.user_id and st.assignment_id = sub.assignment_id
    left join coding_submissions first_pass on first_pass.id = st.first_pass_submission_id
    where sub.assignment_id = ${assignmentId}::uuid
      and sub.status = 'checked'
      and st.first_passed_at is not null
      and sub.created_at <= coalesce(first_pass.created_at, st.first_passed_at)
    group by sub.user_id
  `.execute(database);
  return result.rows.map((row) => row.attempts);
}

/** How many learners' latest attempt failed each test. */
export async function countLatestFailuresByTest(
  database: DatabaseExecutor,
  assignmentId: string,
) {
  const result = await sql<{ test_id: string; failed_by: number }>`
    select test_id, count(*)::int as failed_by
    from (
      select distinct on (user_id) failed_test_ids
      from coding_submissions
      where assignment_id = ${assignmentId}::uuid
        and status = 'checked'
      order by user_id, created_at desc
    ) latest, unnest(latest.failed_test_ids) as test_id
    group by test_id
  `.execute(database);
  return new Map(result.rows.map((row) => [row.test_id, row.failed_by]));
}

/* ------------------------------------------------- solution policy, activity */

/** The editorial's rule, on every lecture the question is on. */
export async function updateSolutionPolicy(
  database: DatabaseExecutor,
  exerciseId: string,
  values: Updateable<CodingAssignmentTable>,
) {
  await database
    .updateTable("coding_assignments")
    .set(values)
    .where("exercise_id", "=", exerciseId)
    .execute();
}

/**
 * Adds coding seconds to the learner's state, at most the time since the
 * last credit (plus a little), and returns how many were added. Locks the
 * learner's row, so two tabs cannot both claim the same minutes.
 */
export async function addActiveSeconds(
  database: DatabaseExecutor,
  input: {
    userId: string;
    assignmentId: string;
    claimed: number;
    /** Allowed when nothing was credited before (a first save). */
    firstAllowance: number;
    maxGap: number;
    now: Date;
  },
): Promise<number> {
  const claimed = Math.max(0, Math.floor(input.claimed));
  const row = await sql<{ credited: number }>`
    with previous as (
      select last_activity_at
      from coding_learner_states
      where user_id = ${input.userId}::uuid
        and assignment_id = ${input.assignmentId}::uuid
      for update
    ),
    allowance as (
      select coalesce(
        (
          select least(
            greatest(extract(epoch from (${input.now}::timestamptz - last_activity_at)), 0),
            ${input.maxGap}
          ) + 5
          from previous where last_activity_at is not null
        ),
        ${input.firstAllowance}
      )::int as seconds
    ),
    credit as (
      select least(${claimed}::int, (select seconds from allowance)) as seconds
    )
    insert into coding_learner_states
      (user_id, assignment_id, first_opened_at, updated_at, active_seconds, last_activity_at)
    select ${input.userId}::uuid, ${input.assignmentId}::uuid, ${input.now}::timestamptz,
      ${input.now}::timestamptz, credit.seconds, ${input.now}::timestamptz
    from credit
    on conflict (user_id, assignment_id) do update set
      active_seconds = coding_learner_states.active_seconds + EXCLUDED.active_seconds,
      last_activity_at = EXCLUDED.last_activity_at
    returning (select seconds from credit) as credited
  `.execute(database);
  return Number(row.rows[0]?.credited ?? 0);
}

/* ------------------------------------------------------------ learner stats */

/** Published questions on lectures, per course (what a learner may solve). */
export function listPublishedAssignments(
  database: DatabaseExecutor,
  courseIds: readonly string[] | null,
) {
  let query = database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select(["a.id", "a.course_id", "a.lesson_id", "e.difficulty", "e.title"])
    .where("a.lesson_id", "is not", null)
    .where("a.exercise_version_id", "is not", null)
    .where("a.note_only", "=", false)
    .where("e.deleted_at", "is", null)
    .$narrowType<{ lesson_id: string }>();
  if (courseIds) {
    if (courseIds.length === 0) return Promise.resolve([]);
    query = query.where("a.course_id", "in", [...courseIds]);
  }
  return query.execute();
}

/** The courses that have published practice. */
export async function listCoursesWithPractice(database: DatabaseExecutor) {
  const rows = await database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select("a.course_id")
    .distinct()
    .where("a.lesson_id", "is not", null)
    .where("a.exercise_version_id", "is not", null)
    .where("a.note_only", "=", false)
    .where("e.deleted_at", "is", null)
    .execute();
  return rows.map((row) => row.course_id);
}

/**
 * Which of these courses have a published lab on a lecture, note-only ones
 * too (staff see those). Who may open it is not asked, so it can only say
 * yes too often, never no wrongly.
 */
export async function listCoursesWithAnyLab(
  database: DatabaseExecutor,
  courseIds: readonly string[],
) {
  if (courseIds.length === 0) return [];
  const rows = await database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select("a.course_id")
    .distinct()
    .where("a.course_id", "in", [...courseIds])
    .where("a.lesson_id", "is not", null)
    .where("a.exercise_version_id", "is not", null)
    .where("e.deleted_at", "is", null)
    .execute();
  return rows.map((row) => row.course_id);
}

/** The learner's state on each question they touched. */
export function listMyStates(database: DatabaseExecutor, userId: string) {
  return database
    .selectFrom("coding_learner_states as s")
    .innerJoin("coding_assignments as a", "a.id", "s.assignment_id")
    .select([
      "s.assignment_id",
      "a.course_id",
      "s.attempts_count",
      "s.first_passed_at",
      "s.active_seconds",
      "s.last_activity_at",
      "s.last_submitted_at",
    ])
    .where("s.user_id", "=", userId)
    .execute();
}

/** Submits per local day in the last year. */
export async function listSubmissionDays(
  database: DatabaseExecutor,
  input: { userId: string; timeZone: string; courseId: string | null },
) {
  const course = input.courseId
    ? sql`and a.course_id = ${input.courseId}::uuid`
    : sql``;
  const result = await sql<{
    day: string;
    submissions: string;
    solved: string;
  }>`
    select
      to_char((s.created_at at time zone ${input.timeZone})::date, 'YYYY-MM-DD') as day,
      count(*) as submissions,
      count(distinct s.assignment_id) filter (where s.passed) as solved
    from coding_submissions s
    join coding_assignments a on a.id = s.assignment_id
    where s.user_id = ${input.userId}::uuid
      and s.status = 'checked'
      and s.created_at > now() - interval '366 days'
      ${course}
    group by 1
    order by 1
  `.execute(database);
  return result.rows.map((row) => ({
    date: row.day,
    submissions: Number(row.submissions),
    solved: Number(row.solved),
  }));
}

export function listRecentSubmissions(
  database: DatabaseExecutor,
  input: { userId: string; courseId: string | null; limit: number },
) {
  let query = database
    .selectFrom("coding_submissions as s")
    .innerJoin("coding_assignments as a", "a.id", "s.assignment_id")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .select([
      "s.assignment_id",
      "a.course_id",
      "e.title",
      "e.difficulty",
      "s.passed",
      "s.created_at",
    ])
    .where("s.user_id", "=", input.userId)
    .where("s.status", "=", "checked")
    .where("a.note_only", "=", false)
    .where("e.deleted_at", "is", null)
    .orderBy("s.created_at", "desc")
    .limit(input.limit);
  if (input.courseId) query = query.where("a.course_id", "=", input.courseId);
  return query.execute();
}

/** Extra fields the learner's practice list shows. */
export function listPracticeDetails(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
) {
  if (assignmentIds.length === 0) return Promise.resolve([]);
  return database
    .selectFrom("coding_assignments as a")
    .innerJoin("coding_exercises as e", "e.id", "a.exercise_id")
    .innerJoin("coding_exercise_versions as v", "v.id", "a.exercise_version_id")
    .select(["a.id", "e.topics", "v.settings"])
    .where("a.id", "in", [...assignmentIds])
    .execute();
}

/**
 * The newest code that passed: checked and passed, or still being checked
 * after the learner's own run passed.
 */
export function findPassingCode(
  database: DatabaseExecutor,
  userId: string,
  assignmentId: string,
) {
  return database
    .selectFrom("coding_submissions")
    .select("files")
    .where("user_id", "=", userId)
    .where("assignment_id", "=", assignmentId)
    .where("files", "is not", null)
    .where(({ eb, and, or }) =>
      or([
        and([eb("status", "=", "checked"), eb("passed", "=", true)]),
        and([eb("status", "=", "checking"), eb("client_passed", "=", true)]),
      ]),
    )
    .orderBy("received_at", "desc")
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
}

/**
 * Of these placements, the challenge ones whose pattern this learner may not
 * be told yet, so their topics stay blank. The same rule as patternSecret():
 * a Part 2 is its Part 1's problem.
 */
export function listHiddenTopicAssignments(
  database: DatabaseExecutor,
  userId: string,
  assignmentIds: readonly string[],
) {
  if (assignmentIds.length === 0) return Promise.resolve([]);
  return database
    .selectFrom("coding_challenge_items as i")
    .innerJoin("coding_challenges as c", "c.id", "i.challenge_id")
    .leftJoin(
      "coding_challenge_items as one",
      "one.assignment_id",
      "i.part_one_assignment_id",
    )
    .leftJoin("coding_learner_states as s", (join) =>
      join
        .onRef("s.assignment_id", "=", "i.assignment_id")
        .on("s.user_id", "=", userId),
    )
    .leftJoin("coding_learner_states as os", (join) =>
      join
        .onRef("os.assignment_id", "=", "i.part_one_assignment_id")
        .on("os.user_id", "=", userId),
    )
    .select("i.assignment_id")
    .where("i.assignment_id", "in", [...assignmentIds])
    .where((eb) =>
      eb.or([
        eb("i.hide_pattern", "=", true),
        eb("one.hide_pattern", "=", true),
      ]),
    )
    .where("c.status", "=", "published")
    .where("s.first_passed_at", "is", null)
    .where("os.first_passed_at", "is", null)
    .execute();
}
