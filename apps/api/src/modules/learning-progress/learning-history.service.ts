import type {
  LearningCommunityResponse,
  LearningHistoryLearner,
  LearningHistoryQuery,
  LearningHistoryResponse,
  ProgressSharingResponse,
  PublicLearningGraphResponse,
  UpdateProgressSharingRequest,
} from "@veolms/contracts";
import {
  DEFAULT_DAILY_GOAL_MINUTES,
  LEARNING_HISTORY_MAX_DAYS,
  PUBLIC_LEARNING_GRAPH_WEEKS,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { systemClock, type Clock } from "../../lib/clock.ts";
import type { AppServices } from "../../services/index.ts";
import { ADMIN_ROLE, createAuthService } from "../auth/index.ts";
import { hasAcademyPermission } from "../authorization/index.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
import { createCourseService } from "../courses/index.ts";
import * as historyRepository from "./learning-history.repository.ts";
import {
  createLearningProgressService,
  type LearningProgressService,
} from "./learning-progress.service.ts";
import {
  createLearningStreakService,
  type LearningStreakService,
} from "./learning-streak.service.ts";

type Viewer = { id: string; roles: readonly string[] };

type AuthService = Pick<
  ReturnType<typeof createAuthService>,
  "listUserCardsByIds" | "findUserCardByUsername"
>;
type CourseService = Pick<
  ReturnType<typeof createCourseService>,
  "listCourseCardsByIds"
>;

/** How many members who share are listed. */
const COMMUNITY_LIMIT = 100;

/** A tile's width in the day's list of courses, at twice the density. */
const COURSE_THUMBNAIL_WIDTH = 240;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The moment a `YYYY-MM-DD` names in UTC, or null when it names no day. */
function parseDay(value: string): number | null {
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  // `Date` rolls 2026-02-31 over into March; a real day reads back the same.
  return new Date(time).toISOString().slice(0, 10) === value ? time : null;
}

/** The Monday that opens the public graph: 52 whole weeks before this one. */
function publicGraphStart(today: string): string {
  const time = parseDay(today);
  if (time === null) return today;
  const monday = time - ((new Date(time).getUTCDay() + 6) % 7) * DAY_MS;
  return new Date(monday - (PUBLIC_LEARNING_GRAPH_WEEKS - 1) * 7 * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

type UserCard = Awaited<ReturnType<AuthService["listUserCardsByIds"]>>[number];

function presentLearner(user: UserCard): LearningHistoryLearner {
  return {
    id: user.id,
    name: user.display_name,
    username: user.username,
    avatarUrl: displayAvatarUrl(user.avatar_data_url),
  };
}

/**
 * A learner's history, day by day, and who may read it.
 *
 * The history is the learner's own. An admin can read anyone's. Any other
 * member can read it only while the learner shares it, which they turn on
 * themselves and is off until they do.
 */
export function createLearningHistoryService({
  database,
  services,
  clock = systemClock,
  authService = createAuthService({ database }),
  courseService = createCourseService({ database, services }),
  progressService = createLearningProgressService({
    database,
    services,
    clock,
  }),
  streakService = createLearningStreakService({ database, clock }),
}: {
  database: Kysely<Database>;
  services: AppServices;
  clock?: Clock;
  authService?: AuthService;
  courseService?: CourseService;
  progressService?: Pick<LearningProgressService, "resolveSupportedTimeZone">;
  streakService?: Pick<LearningStreakService, "getSnapshot">;
}) {
  async function getHistory(
    viewer: Viewer,
    query: LearningHistoryQuery,
  ): Promise<LearningHistoryResponse> {
    const from = parseDay(query.from);
    const to = parseDay(query.to);
    if (from === null || to === null || from > to) {
      throw new AppError(
        400,
        "INVALID_DATE_RANGE",
        "Give a first and a last day, the first no later than the last.",
      );
    }
    if ((to - from) / DAY_MS + 1 > LEARNING_HISTORY_MAX_DAYS) {
      throw new AppError(
        400,
        "DATE_RANGE_TOO_LONG",
        `Ask for at most ${LEARNING_HISTORY_MAX_DAYS} days at a time.`,
      );
    }

    const user = query.username
      ? await authService.findUserCardByUsername(query.username)
      : (await authService.listUserCardsByIds([viewer.id]))[0];
    if (!user) {
      throw new AppError(
        404,
        "LEARNER_NOT_FOUND",
        "This learner could not be found.",
      );
    }
    const learnerId = user.id;
    const isOwn = learnerId === viewer.id;
    const calendar = await historyRepository.findLearnerCalendar(
      database,
      learnerId,
      clock.now(),
    );
    // Staff who see every student (admin, or student.read for every course)
    // see their progress whether or not it is shared.
    const isAdmin = viewer.roles.includes(ADMIN_ROLE);
    const seesEveryStudent =
      isAdmin ||
      (!isOwn &&
        !calendar.shared &&
        (await hasAcademyPermission(database, viewer.id, "student.read")));
    if (!isOwn && !seesEveryStudent && !calendar.shared) {
      throw new AppError(
        403,
        "PROGRESS_NOT_SHARED",
        "This learner has not shared their progress.",
      );
    }

    const goalMinutes = calendar.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES;
    const range = {
      userId: learnerId,
      from: query.from,
      to: query.to,
      defaultGoalMinutes: goalMinutes,
    };
    const [dayRows, courseRows] = await Promise.all([
      historyRepository.listDailyActivity(database, range),
      historyRepository.listDailyCourseActivity(database, range),
    ]);
    const cards = await courseService.listCourseCardsByIds(
      courseRows.map((row) => row.course_id),
    );
    // The learner, and an admin, are told of every course the time went to.
    // Anyone else is told only of courses that are published: a course
    // still being written is not announced by someone having studied it.
    const shownCourses = cards.filter(
      (course) => isOwn || isAdmin || course.status === "published",
    );
    const shownCourseIds = new Set(shownCourses.map((course) => course.id));

    const sharesByDay = new Map<
      string,
      LearningHistoryResponse["days"][number]["courses"]
    >();
    for (const row of courseRows) {
      if (!shownCourseIds.has(row.course_id)) continue;
      const shares = sharesByDay.get(row.activity_date) ?? [];
      shares.push({
        courseId: row.course_id,
        seconds: row.seconds,
        completions: row.completions,
      });
      sharesByDay.set(row.activity_date, shares);
    }

    return {
      learner: presentLearner(user),
      isOwn,
      shared: calendar.shared,
      today: calendar.today,
      goalMinutes,
      days: dayRows.map((row) => ({
        date: row.activity_date,
        seconds: row.seconds,
        completions: row.completions,
        // A row from before the day's goal was kept has the present one.
        goalMinutes: row.goal_minutes ?? goalMinutes,
        qualified: row.qualified,
        requiredSeconds: row.required_seconds,
        thresholdPercent: row.threshold_percent,
        qualifiedAt: row.qualified_at,
        qualificationRule: row.qualification_rule as
          "legacy_v1" | "percentage_v1",
        courses: sharesByDay.get(row.activity_date) ?? [],
      })),
      courses: shownCourses.map((course) => ({
        id: course.id,
        title: course.title,
        slug: course.slug,
        // The smallest picture that fills a tile, when there is a choice.
        thumbnailUrl:
          [...course.thumbnailSrcSet]
            .sort((left, right) => left.width - right.width)
            .find((variant) => variant.width >= COURSE_THUMBNAIL_WIDTH)?.url ??
          course.thumbnailUrl,
      })),
    };
  }

  /** The members who share their progress, with their current week so far. */
  async function listCommunity(
    viewer: Viewer,
  ): Promise<LearningCommunityResponse> {
    const rows = await historyRepository.listSharingLearners(database, {
      defaultGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
      limit: COMMUNITY_LIMIT,
      now: clock.now(),
    });
    const users = await authService.listUserCardsByIds(
      rows.map((row) => row.user_id),
    );
    const userById = new Map(users.map((user) => [user.id, user]));
    return {
      // A member whose account has gone is no longer listed.
      learners: rows.flatMap((row) => {
        const user = userById.get(row.user_id);
        if (!user) return [];
        return [
          {
            learner: presentLearner(user),
            isYou: row.user_id === viewer.id,
            goalMinutes: row.goal_minutes,
            todaySeconds: row.today_seconds,
            weekSeconds: row.week_seconds,
            weekGoalsMet: Math.min(7, row.week_goals_met),
          },
        ];
      }),
    };
  }

  /**
   * A member's learning for their public profile, for anyone to read.
   *
   * The profile's showcase is public, so this does not consult the member's
   * community-sharing choice: the same year of days and all-time streaks is
   * answered for every visitor. A member with nothing recorded answers with
   * no days and zero streaks.
   */
  async function getPublicGraph(
    username: string,
  ): Promise<PublicLearningGraphResponse> {
    const user = await authService.findUserCardByUsername(username);
    if (!user) {
      throw new AppError(
        404,
        "LEARNER_NOT_FOUND",
        "This learner could not be found.",
      );
    }
    const calendar = await historyRepository.findLearnerCalendar(
      database,
      user.id,
      clock.now(),
    );
    const goalMinutes = calendar.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES;

    const from = publicGraphStart(calendar.today);
    const [dayRows, streak] = await Promise.all([
      historyRepository.listDailyActivity(database, {
        userId: user.id,
        from,
        to: calendar.today,
        defaultGoalMinutes: goalMinutes,
      }),
      streakService.getSnapshot(user.id, { localToday: calendar.today }),
    ]);
    return {
      today: calendar.today,
      goalMinutes,
      currentStreakDays: streak.currentStreakDays,
      bestStreakDays: streak.bestStreakDays,
      days: dayRows.map((row) => ({
        date: row.activity_date,
        seconds: row.seconds,
        completions: row.completions,
        goalMinutes: row.goal_minutes ?? goalMinutes,
        qualified: row.qualified,
      })),
    };
  }

  async function updateSharing(
    viewer: Viewer,
    input: UpdateProgressSharingRequest,
  ): Promise<ProgressSharingResponse> {
    // Only used for a learner with nothing stored yet (see the repository).
    const timeZone =
      (input.timeZone
        ? await progressService.resolveSupportedTimeZone(input.timeZone)
        : null) ?? "UTC";
    const shared = await historyRepository.setProgressShared(database, {
      userId: viewer.id,
      shared: input.shared,
      timeZone,
    });
    return { shared };
  }

  return { getHistory, listCommunity, getPublicGraph, updateSharing };
}

export type LearningHistoryService = ReturnType<
  typeof createLearningHistoryService
>;
