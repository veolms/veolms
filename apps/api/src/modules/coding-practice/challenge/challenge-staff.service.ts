import crypto from "node:crypto";
import {
  challengeDefinitionSchema,
  type ChallengeDefinition,
  type ChallengeImportMessage,
  type ChallengeImportReport,
  type ImportChallengeResponse,
  type StaffChallengeResponse,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import type { CourseService } from "../../courses/course/course.service.ts";
import { mayManageCourse } from "../../courses/shared/courses.utils.ts";
import { readContent } from "../shared/coding.presenters.ts";
import {
  expectedTests,
  hasTests,
  learnerSupportFiles,
} from "../shared/coding.suite.ts";
import {
  assertCanManageCourse,
  type CodingActor,
} from "../shared/coding.types.ts";
import {
  checkChallengeDefinition,
  defaultPickOptions,
  type CourseFacts,
} from "./challenge.check.ts";
import { isServerGraded } from "./challenge.progress.ts";
import * as repo from "./challenge.repository.ts";

const MAX_SCHEMA_ERRORS = 100;

type Course = NonNullable<Awaited<ReturnType<CourseService["findCourseById"]>>>;

const notFound = () =>
  new AppError(404, "CHALLENGE_NOT_FOUND", "This course has no challenge.");

const changedMeanwhile = () =>
  new AppError(
    409,
    "CHALLENGE_CHANGED",
    "Somebody else changed this challenge at the same moment, so nothing was saved. Try again.",
  );

const slugTaken: ChallengeImportMessage = {
  path: "/slug",
  message: "Another course's challenge already uses this slug. Choose another.",
};
const labTaken = (path: string): ChallengeImportMessage => ({
  path,
  message: "This lab already belongs to another course's challenge.",
});

/** Every lab the file names, with where it names it. */
const namedLabs = (def: ChallengeDefinition) =>
  (["items", "patternChecks"] as const).flatMap((list) =>
    def[list].map(({ assignmentId }, i) => ({
      assignmentId,
      path: `/${list}/${i}/assignmentId`,
    })),
  );

/** And the questions a quick check may ask. */
const heldBackLabs = (def: ChallengeDefinition) => [
  ...namedLabs(def),
  ...(def.prerequisite?.questions ?? []).flatMap((question, i) =>
    question.quickCheck
      ? [
          {
            assignmentId: question.assignmentId,
            path: `/prerequisite/questions/${i}/assignmentId`,
          },
        ]
      : [],
  ),
];

function parseDefinition(body: unknown) {
  const parsed = challengeDefinitionSchema.safeParse(body, {
    reportInput: true,
  });
  if (parsed.success) return { definition: parsed.data };
  const errors = parsed.error.issues
    .slice(0, MAX_SCHEMA_ERRORS)
    .map((issue) => ({
      path: issue.path
        .map(
          (part) =>
            `/${String(part).replaceAll("~", "~0").replaceAll("/", "~1")}`,
        )
        .join(""),
      message:
        issue.code === "invalid_type" && issue.input === undefined
          ? "This is missing."
          : issue.message,
    }));
  return { report: { errors, warnings: [] } satisfies ChallengeImportReport };
}

/** The rows of a file that passed the check. */
function itemRows(def: ChallengeDefinition): repo.ChallengeItemRow[] {
  return [
    ...def.items.map((item) => ({
      assignment_id: item.assignmentId,
      phase_key: def.phases.find(
        (phase) => item.day >= phase.fromDay && item.day <= phase.toDay,
      )!.key,
      is_check: false,
      day: item.day,
      position: item.position,
      pattern_key: item.patternKey,
      part_key: item.partKey ?? null,
      stage: item.stage ?? null,
      problem_type: item.type,
      hide_pattern: item.hidePattern,
      pick_options:
        item.pickOptions ??
        (item.hidePattern ? defaultPickOptions(def, item) : []),
      part_one_assignment_id: item.partOneAssignmentId ?? null,
    })),
    ...def.patternChecks.map((check) => ({
      assignment_id: check.assignmentId,
      phase_key: check.phaseKey,
      is_check: true,
      day: null,
      position: check.position,
      pattern_key: check.patternKey,
      part_key: null,
      stage: null,
      problem_type: check.type,
      hide_pattern: true,
      pick_options: check.pickOptions ?? defaultPickOptions(def, check),
      part_one_assignment_id: null,
    })),
  ];
}

/** A clash the check could not see because another import saved just now. */
function raceError(
  error: unknown,
  def: ChallengeDefinition,
): ChallengeImportMessage {
  const { code, constraint, detail } = error as {
    code?: string;
    constraint?: string;
    detail?: string;
  };
  if (code === "23505") {
    if (constraint === "coding_challenges_slug_key") return slugTaken;
    const lab =
      constraint === "coding_challenge_items_pkey" &&
      namedLabs(def).find((entry) => detail?.includes(entry.assignmentId));
    if (lab) return labTaken(lab.path);
  }
  throw error;
}

export function createChallengeStaffService({
  database,
  courseService,
}: {
  database: Kysely<Database>;
  courseService: Pick<CourseService, "findCourseById" | "getCourseContent">;
}) {
  async function requireCourse(actor: CodingActor, courseId: string) {
    const course = await courseService.findCourseById(courseId);
    if (!course || course.deleted_at)
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    await assertCanManageCourse(database, actor, course, "coding.manage");
    return course;
  }

  async function requireChallenge(courseId: string) {
    const challenge = await repo.findChallengeByCourse(database, courseId);
    if (!challenge) throw notFound();
    return challenge;
  }

  async function prerequisiteFacts(
    actor: CodingActor,
    courseId: string,
  ): Promise<CourseFacts["prerequisite"]> {
    const course = await courseService.findCourseById(courseId);
    // Somebody else's course is not told of: the report names its lessons.
    if (
      !course ||
      course.deleted_at ||
      !(await mayManageCourse(
        database,
        course,
        actor.id,
        actor.roles,
        "coding.manage",
      ))
    )
      return null;
    const { lessons } = await courseService.getCourseContent(course);
    const labs = await repo.listCourseLabs(database, course.id);
    return {
      published: course.status === "published",
      lessons: new Map(
        lessons.map((lesson) => [
          lesson.id,
          { title: lesson.title, published: lesson.is_published },
        ]),
      ),
      labs: new Map(
        labs
          .filter((lab) => !lab.note_only)
          .map((lab) => [
            lab.assignment_id,
            {
              lessonId: lab.lesson_id,
              title: lab.title,
              published: lab.pinned_version_id !== null,
              serverGraded: isServerGraded({
                kind: lab.kind,
                has_tests: hasTests(readContent(lab).tests),
              }),
            },
          ]),
      ),
    };
  }

  async function courseFacts(
    actor: CodingActor,
    course: Course,
    def: ChallengeDefinition,
  ): Promise<CourseFacts> {
    const prerequisiteId = def.prerequisite?.courseId;
    const [content, labs, prerequisite] = await Promise.all([
      courseService.getCourseContent(course),
      repo.listCourseLabs(database, course.id),
      prerequisiteId ? prerequisiteFacts(actor, prerequisiteId) : null,
    ]);
    return {
      courseId: course.id,
      prerequisite,
      lessons: new Map(
        content.lessons.map((lesson) => [lesson.id, { title: lesson.title }]),
      ),
      assignments: new Map(
        labs.map((lab) => {
          const content = readContent(lab);
          const { statement, starterFiles, hints, editorial, entry, tests } =
            content;
          // The files a learner's device gets; never the solution.
          const files = [
            ...starterFiles.filter((file) => !file.hidden),
            ...learnerSupportFiles(content),
          ];
          return [
            lab.assignment_id,
            {
              lessonId: lab.lesson_id,
              title: lab.title,
              kind: lab.kind,
              status: lab.pinned_version_id ? "published" : "draft",
              entryFile: entry.file,
              entryName: entry.name ?? null,
              hasTests: hasTests(tests),
              hasGeneratedCases:
                tests.format === "cases" &&
                tests.cases.some((test) => test.generate),
              texts: [
                statement,
                ...hints.map((hint) => hint.body),
                editorial,
                ...expectedTests(tests).map((test) => test.name ?? ""),
                ...files.map((file) => `${file.path}\n${file.content}`),
              ],
            },
          ];
        }),
      ),
    };
  }

  async function check(
    actor: CodingActor,
    course: Course,
    def: ChallengeDefinition,
    options: { publishing: boolean },
  ): Promise<ChallengeImportReport> {
    const labs = namedLabs(def);
    const heldBack = heldBackLabs(def);
    const [facts, sameSlug, taken, started, picked, twice, chained] =
      await Promise.all([
        courseFacts(actor, course, def),
        repo.findChallengeBySlug(database, def.slug),
        repo.listTakenAssignments(
          database,
          course.id,
          labs.map((lab) => lab.assignmentId),
        ),
        repo.listStartedPhaseKeys(database, course.id),
        repo.listPickedPatternKeys(database, course.id),
        repo.listLabsPlacedTwice(
          database,
          heldBack.map((lab) => lab.assignmentId),
        ),
        options.publishing
          ? repo.findChainedChallenge(
              database,
              course.id,
              def.prerequisite?.courseId,
            )
          : undefined,
      ]);
    const report = checkChallengeDefinition(def, facts, options);
    for (const key of started)
      if (!def.phases.some((phase) => phase.key === key))
        report.errors.push({
          path: "/phases",
          message: `Learners have already started the phase "${key}", so it cannot be removed or renamed. Keep a phase with the key "${key}"; its title may change.`,
        });
    // Without its pattern a learner's find counts for nothing.
    for (const key of picked)
      if (!def.patterns.some((pattern) => pattern.key === key))
        report.errors.push({
          path: "/patterns",
          message: `Learners have already picked the pattern "${key}" right, so it cannot be removed or renamed. Keep a pattern with the key "${key}"; its name may change.`,
        });
    if (chained)
      report.errors.push(
        chained.course_id === def.prerequisite?.courseId
          ? {
              path: "/prerequisite/courseId",
              message:
                "This course has a published challenge of its own, so its hints and answers would stay open during the quick check. Unpublish that challenge first, or choose another course.",
            }
          : {
              path: "/",
              message:
                "Another published challenge starts with this course, so this course cannot have a published challenge of its own. Unpublish the other one first.",
            },
      );
    if (sameSlug && sameSlug.course_id !== course.id)
      report.errors.push(slugTaken);
    for (const lab of labs)
      if (taken.includes(lab.assignmentId))
        report.errors.push(labTaken(lab.path));
    // The other copy would show its hints and its answer.
    for (const lab of heldBack)
      if (twice.includes(lab.assignmentId))
        report.errors.push({
          path: lab.path,
          message:
            "This lab is in a second place too, and learners could read its hints and answer there. Keep it on one lesson only.",
        });
    return report;
  }

  async function present(courseId: string): Promise<StaffChallengeResponse> {
    const row = await repo.findChallengeByCourse(database, courseId);
    return {
      slug: row?.slug ?? null,
      status: row?.status ?? null,
      publishedAt: row?.published_at?.toISOString() ?? null,
      updatedAt: row?.updated_at.toISOString() ?? null,
      definition: (row?.definition ??
        null) as StaffChallengeResponse["definition"],
    };
  }

  async function getChallenge(actor: CodingActor, courseId: string) {
    const course = await requireCourse(actor, courseId);
    return await present(course.id);
  }

  /** Saves the file when it has no errors. Learner tables are never touched. */
  async function importChallenge(
    actor: CodingActor,
    courseId: string,
    body: unknown,
  ): Promise<ImportChallengeResponse> {
    const course = await requireCourse(actor, courseId);
    const { definition, report: unreadable } = parseDefinition(body);
    if (!definition) return { saved: false, report: unreadable };
    // A new file for a published challenge goes live at once.
    const stored = await repo.findChallengeByCourse(database, course.id);
    const publishing = stored?.status === "published";
    const report = await check(actor, course, definition, { publishing });
    if (report.errors.length > 0) return { saved: false, report };
    const rows = itemRows(definition);
    try {
      await database.transaction().execute(async (trx) => {
        // First: it locks the challenge, so two imports take turns.
        const challenge = await repo.upsertChallenge(trx, {
          id: crypto.randomUUID(),
          courseId: course.id,
          slug: definition.slug,
          definition,
          now: new Date(),
        });
        // Published since the check: this file was only checked as a draft.
        if (challenge.status === "published" && !publishing)
          throw changedMeanwhile();
        await repo.replaceItems(trx, challenge.id, rows);
      });
    } catch (error) {
      report.errors.push(raceError(error, definition));
      return { saved: false, report };
    }
    return { saved: true, report };
  }

  /** Checks the stored file again: its labs may have changed since. */
  async function publishChallenge(
    actor: CodingActor,
    courseId: string,
  ): Promise<ImportChallengeResponse> {
    const course = await requireCourse(actor, courseId);
    const challenge = await requireChallenge(course.id);
    const { definition, report: unreadable } = parseDefinition(
      challenge.definition,
    );
    if (!definition) return { saved: false, report: unreadable };
    const report = await check(actor, course, definition, {
      publishing: true,
    });
    if (report.errors.length > 0) return { saved: false, report };
    // Only the file that was checked goes live.
    if (
      !(await repo.setStatus(database, challenge.id, "published", new Date(), {
        updatedAt: challenge.updated_at,
      }))
    )
      throw changedMeanwhile();
    return { saved: true, report };
  }

  async function unpublishChallenge(actor: CodingActor, courseId: string) {
    const course = await requireCourse(actor, courseId);
    const challenge = await requireChallenge(course.id);
    await repo.setStatus(database, challenge.id, "draft", new Date());
    return await present(course.id);
  }

  return {
    getChallenge,
    importChallenge,
    publishChallenge,
    unpublishChallenge,
  };
}

export type ChallengeStaffService = ReturnType<
  typeof createChallengeStaffService
>;
