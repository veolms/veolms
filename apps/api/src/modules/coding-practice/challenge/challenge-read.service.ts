import type {
  AssignmentChallengeResponse,
  ChallengeBasicsResponse,
  ChallengeMeResponse,
  ChallengeOverviewResponse,
  ChallengePatternsResponse,
  CourseChallengeResponse,
  MyChallengesResponse,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { systemClock, type Clock } from "../../../lib/clock.ts";
import { AppError } from "../../../lib/errors.ts";
import type { AccessService } from "../../access/access.service.ts";
import type { CourseService } from "../../courses/course/course.service.ts";
import type { LearningDays } from "../../learning-progress/index.ts";
import { createLessonAccess } from "../learner/lesson-access.ts";
import * as codingRepo from "../shared/coding.repository.ts";
import type { CodingActor } from "../shared/coding.types.ts";
import {
  buildBoard,
  presentAssignment,
  presentBasics,
  presentContext,
  presentCourseLink,
  presentDayStatus,
  presentMe,
  presentOverview,
  presentPatterns,
  presentPatternsFound,
} from "./challenge.presenters.ts";
import {
  loadLearnerProgress,
  loadPrerequisite,
  readDefinition,
} from "./challenge.progress.ts";
import * as repo from "./challenge.repository.ts";
import { addDays } from "./challenge.rules.ts";

type Challenge = NonNullable<
  Awaited<ReturnType<typeof repo.findChallengeById>>
>;

const notFound = () =>
  new AppError(404, "CHALLENGE_NOT_FOUND", "This challenge was not found.");

export function createChallengeRead({
  database,
  courseService,
  accessService,
  learningDays,
  clock = systemClock,
}: {
  database: Kysely<Database>;
  courseService: Pick<CourseService, "findCourseById" | "getCourseContent">;
  accessService: AccessService;
  learningDays: LearningDays;
  clock?: Clock;
}) {
  const access = createLessonAccess({ database, courseService, accessService });

  async function liveCourse(courseId: string) {
    const course = await courseService.findCourseById(courseId);
    return course && !course.deleted_at ? course : null;
  }

  /** Everything one request needs; null when the course is gone. */
  async function load(userId: string, challenge: Challenge) {
    const course = await liveCourse(challenge.course_id);
    if (!course) return null;
    const def = readDefinition(challenge);
    const progress = await loadLearnerProgress(database, challenge.id, userId);
    const prerequisite = await loadPrerequisite(
      database,
      courseService,
      userId,
      { id: challenge.id, definition: def },
      progress,
    );
    // One read covers today in any zone, this week and every started day.
    const utcToday = clock.now().toISOString().slice(0, 10);
    const learning = await learningDays.read(userId, {
      from: [
        addDays(utcToday, -8),
        ...progress.enrolments.map((row) => row.started_on),
      ].sort()[0],
      to: addDays(utcToday, 8),
    });
    const board = buildBoard({
      def,
      progress,
      prerequisiteMet: prerequisite?.state.met ?? true,
      today: learning.today,
    });
    return { board, course, learning, prerequisite };
  }

  /** Null when they may not read it: a draft is for whoever manages it. */
  async function readerOf(actor: CodingActor, challenge: Challenge) {
    const open = await access.practisableLessons(actor, challenge.course_id);
    const isManager = open === null;
    return challenge.status === "published" || isManager ? { isManager } : null;
  }

  async function loadForLearner(actor: CodingActor, slug: string) {
    const challenge = await repo.findChallengeBySlug(database, slug);
    const reader = challenge && (await readerOf(actor, challenge));
    if (!reader) throw notFound();
    const loaded = await load(actor.id, challenge);
    if (!loaded) throw notFound();
    return { challenge, ...reader, ...loaded };
  }

  async function overview(slug: string): Promise<ChallengeOverviewResponse> {
    const challenge = await repo.findChallengeBySlug(database, slug);
    if (challenge?.status !== "published") throw notFound();
    const course = await liveCourse(challenge.course_id);
    if (course?.status !== "published") throw notFound();
    const def = readDefinition(challenge);
    const before = def.prerequisite
      ? await liveCourse(def.prerequisite.courseId)
      : null;
    return presentOverview({
      id: challenge.id,
      slug: challenge.slug,
      def,
      course,
      // Signed-out visitors are never told of a course still being written.
      prerequisiteCourse: before?.status === "published" ? before : null,
    });
  }

  async function me(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengeMeResponse> {
    const { challenge, board, course, learning, prerequisite, isManager } =
      await loadForLearner(actor, slug);
    const [completions, mockStarts] = await Promise.all([
      repo.listCompletions(database, actor.id, challenge.id),
      repo.listMockStarts(database, actor.id, challenge.id),
    ]);
    return presentMe(board, {
      challenge,
      courseSlug: course.slug,
      goalSeconds: learning.goalSeconds,
      streak: learning.streak,
      learning: learning.days,
      timeZone: learning.timeZone,
      prerequisite,
      isManager,
      completions,
      mockStarts,
      now: clock.now(),
    });
  }

  /** The course before Day 1, laid out as the challenge's first stage. */
  async function basics(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengeBasicsResponse> {
    const { board, prerequisite } = await loadForLearner(actor, slug);
    const course = prerequisite?.course;
    // Null: they manage it. A course nobody may open yet is not told of.
    const lessons = course
      ? await access.practisableLessons(actor, course.id).catch((error) => {
          if (error instanceof AppError) return new Set<string>();
          throw error;
        })
      : new Set<string>();
    const hidden = course?.status !== "published" && lessons !== null;
    // A free preview is open to everybody, so it does not say that this
    // learner has the course, unless there is nothing else in it.
    const planned = [...(prerequisite?.lessons ?? [])];
    const own = planned.filter(([, { preview }]) => !preview);
    return presentBasics(
      board.def,
      prerequisite && hidden ? { ...prerequisite, course: null } : prerequisite,
      lessons === null ||
        (own.length > 0 ? own : planned).some(([id]) => lessons.has(id)),
    );
  }

  async function patterns(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengePatternsResponse> {
    const { board, course } = await loadForLearner(actor, slug);
    return presentPatterns(board, course.slug);
  }

  async function assignmentChallenge(
    actor: CodingActor,
    assignmentId: string,
  ): Promise<AssignmentChallengeResponse> {
    const challenge = await repo.findChallengeOfAssignment(
      database,
      assignmentId,
    );
    const assignment = challenge
      ? await codingRepo.findAssignmentRow(database, assignmentId)
      : undefined;
    if (!challenge || !assignment) return { challenge: null };
    const { isManager } = await access.requireLessonAccess(actor, assignment);
    if (challenge.status !== "published" && !isManager)
      return { challenge: null };
    const loaded = await load(actor.id, challenge);
    if (!loaded) return { challenge: null };
    const { lessons } = await courseService.getCourseContent(loaded.course);
    return {
      challenge: presentAssignment(loaded.board, {
        slug: challenge.slug,
        assignmentId,
        mockStarts: await repo.listMockStarts(database, actor.id, challenge.id),
        now: clock.now(),
        lessons: new Map(
          lessons
            .filter((lesson) => lesson.is_published)
            .map((lesson) => [lesson.id, lesson]),
        ),
      }),
    };
  }

  async function courseLink(
    userId: string,
    challenge: Challenge,
    today: string,
  ) {
    return presentCourseLink(
      challenge.slug,
      readDefinition(challenge),
      await repo.listEnrolments(database, userId, challenge.id),
      today,
    );
  }

  async function courseChallenge(
    actor: CodingActor,
    courseId: string,
  ): Promise<CourseChallengeResponse> {
    const challenge = await repo.findChallengeByCourse(database, courseId);
    // The link leads to the overview, which a draft does not have.
    if (
      challenge?.status !== "published" ||
      !(await readerOf(actor, challenge))
    )
      return { challenge: null };
    const { today } = await learningDays.read(actor.id);
    return { challenge: await courseLink(actor.id, challenge, today) };
  }

  async function myChallenges(
    actor: CodingActor,
  ): Promise<MyChallengesResponse> {
    const [rows, { today }] = await Promise.all([
      repo.listPublishedChallengesOfLearner(database, actor.id),
      learningDays.read(actor.id),
    ]);
    const links = await Promise.all(
      rows.map(async (challenge) => {
        const course = await liveCourse(challenge.course_id);
        return course &&
          (await accessService.isCourseOpenToLearner(
            database,
            actor.id,
            course,
          ))
          ? await courseLink(actor.id, challenge, today)
          : null;
      }),
    );
    return { challenges: links.filter((link) => link !== null) };
  }

  /* Reads for later features (buddies, profile, certificates, proof card). */

  async function dayStatus(userId: string, challengeId: string) {
    const challenge = await repo.findChallengeById(database, challengeId);
    const loaded = challenge ? await load(userId, challenge) : null;
    if (!loaded) return [];
    const solves = await repo.listSolves(database, userId, challengeId);
    return presentDayStatus(loaded.board, {
      timeZone: loaded.learning.timeZone,
      learning: loaded.learning.days,
      confirmedAt: new Map(
        solves.map((row) => [row.assignment_id, row.earned_at]),
      ),
    });
  }

  /** Over every published challenge the learner has started. */
  async function patternsFound(userId: string) {
    const rows = await repo.listPublishedChallengesOfLearner(database, userId);
    const each = await Promise.all(
      rows.map(async (challenge) => {
        const loaded = await load(userId, challenge);
        return loaded ? presentPatternsFound(loaded.board) : null;
      }),
    );
    const all = each.filter((one) => one !== null);
    return {
      found: all.reduce((sum, one) => sum + one.found, 0),
      total: all.reduce((sum, one) => sum + one.total, 0),
      byPhase: all.flatMap((one) => one.byPhase),
    };
  }

  async function completions(userId: string) {
    const rows = await repo.listCompletions(database, userId);
    const challenges = new Map(
      await Promise.all(
        [...new Set(rows.map((row) => row.challenge_id))].map(
          async (id) =>
            [id, await repo.findChallengeById(database, id)] as const,
        ),
      ),
    );
    return rows.flatMap((row) => {
      const challenge = challenges.get(row.challenge_id);
      if (!challenge) return [];
      const def = readDefinition(challenge);
      return [
        {
          challengeId: row.challenge_id,
          challengeTitle: def.title,
          phaseKey: row.phase_key,
          phaseTitle:
            def.phases.find((p) => p.key === row.phase_key)?.title ??
            row.phase_key,
          completedAt: row.completed_at.toISOString(),
        },
      ];
    });
  }

  async function challengeContext(userId: string, assignmentId: string) {
    const challenge = await repo.findChallengeOfAssignment(
      database,
      assignmentId,
    );
    if (challenge?.status !== "published") return null;
    const loaded = await load(userId, challenge);
    return loaded
      ? presentContext(loaded.board, assignmentId, loaded.learning.streak)
      : null;
  }

  return {
    overview,
    me,
    basics,
    patterns,
    assignmentChallenge,
    courseChallenge,
    myChallenges,
    dayStatus,
    patternsFound,
    completions,
    challengeContext,
  };
}

export type ChallengeRead = ReturnType<typeof createChallengeRead>;
