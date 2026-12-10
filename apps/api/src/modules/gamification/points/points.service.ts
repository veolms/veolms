import type { Database, DatabaseExecutor, Json } from "@veolms/database";
import type {
  GamificationPointCategory,
  GamificationPointsRules,
} from "@veolms/contracts";
import type { Kysely, Transaction } from "kysely";

import { localDateInZone, type Clock } from "../../../lib/clock.ts";
import { AppError } from "../../../lib/errors.ts";
import type {
  LearningRewardSource,
  LearningRewardActivityDay,
  LearningStreakRewardRow,
  ActivityDayCursor,
  StreakCursor,
} from "../../learning-progress/index.ts";
import type {
  QuizFirstAttemptAnswerRow,
  QuizParticipationRow,
  QuizRewardSource,
  QuizAnswerCursor,
  QuizAttemptCursor,
} from "../../quizzes/index.ts";

import { recordGamificationAudit } from "../gamification-audit.repository.ts";
import * as repository from "./points.repository.ts";
import {
  addDays,
  DAILY_LEARNING_DEDUPE,
  extraStudyBlocks,
  GAMIFICATION_STREAK_MILESTONES,
  MAX_UTC_OFFSET_HOURS,
  milestoneReward,
  monthEnd,
  periodWindow,
  truncatedPoints,
  weekEnd,
} from "./points-rules.ts";
import type { PointsRulesService } from "./points-rules.service.ts";

interface AwardSpec {
  userId: string;
  points: number;
  category: GamificationPointCategory;
  reason: string;
  sourceType: string;
  sourceId: string;
  activityDate: string;
  timeZone: string;
  ruleVersionId: string;
  dedupeKey: string;
  metadata: Json;
}

export interface AwardResult {
  id: string;
  points: number;
}

function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeCursor<T>(value: string | undefined): T | undefined {
  if (!value) return undefined;
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as T;
  } catch {
    throw new AppError(400, "INVALID_CURSOR", "The cursor is not valid.");
  }
}

/**
 * The points engine.
 *
 * Awards are written in one transaction per source event. The learner's
 * daily total row is locked first, so the daily cap and category caps see a
 * consistent day even when several workers process the same learner at once.
 * The ledger's unique dedupe key is the final guard: a duplicate event
 * inserts nothing and never changes the totals.
 */
export function createPointsService({
  database,
  clock,
  learning,
  quizzes,
  rules,
}: {
  database: Kysely<Database>;
  clock: Clock;
  learning: LearningRewardSource;
  quizzes: QuizRewardSource;
  rules: PointsRulesService;
}) {
  /**
   * Inserts one award inside an already-locked day. Returns null when the
   * event requested no points (for example a zero-worth extra-study tier),
   * so the ledger does not fill with meaningless rows.
   */
  async function insertAward(
    transaction: Transaction<Database>,
    rulesForDay: GamificationPointsRules,
    spec: AwardSpec,
  ): Promise<AwardResult | null> {
    if (spec.points <= 0) return null;

    const earnedToday = await repository.earnedToday(
      transaction,
      spec.userId,
      spec.activityDate,
    );
    const categoryEarned = await repository.earnedToday(
      transaction,
      spec.userId,
      spec.activityDate,
      spec.category,
    );

    const remainingDaily = rulesForDay.dailyPointsCap.enabled
      ? Math.max(0, rulesForDay.dailyPointsCap.points - earnedToday)
      : Number.MAX_SAFE_INTEGER;
    const categoryCap = rulesForDay.categoryCaps.find(
      (cap) => cap.category === spec.category,
    );
    const remainingCategory =
      categoryCap === undefined
        ? Number.MAX_SAFE_INTEGER
        : Math.max(0, categoryCap.points - categoryEarned);

    const points = truncatedPoints(
      spec.points,
      remainingDaily,
      remainingCategory,
    );

    const metadata: Json = {
      ...(typeof spec.metadata === "object" && spec.metadata !== null
        ? spec.metadata
        : {}),
      requestedPoints: spec.points,
      ...(points < spec.points ? { capped: true } : {}),
    };

    const inserted = await repository.insertLedgerEntry(transaction, {
      userId: spec.userId,
      points,
      category: spec.category,
      entryKind: "award",
      reason: spec.reason,
      sourceType: spec.sourceType,
      sourceId: spec.sourceId,
      activityDate: spec.activityDate,
      timeZone: spec.timeZone,
      ruleVersionId: spec.ruleVersionId,
      dedupeKey: spec.dedupeKey,
      adjustmentOfId: null,
      metadata,
      createdBy: null,
    });

    return inserted ? { id: inserted.id, points } : null;
  }

  /** Awards everything one learning day qualifies for, once. */
  async function processLearningDay(
    day: LearningRewardActivityDay,
  ): Promise<number> {
    const version = await rules.getForDate(day.activityDate);
    if (!version) return 0;
    const rulesForDay = version.rules;

    const specs: AwardSpec[] = [];
    const base = {
      userId: day.userId,
      activityDate: day.activityDate,
      timeZone: day.timeZone,
      ruleVersionId: version.id,
    };

    if (rulesForDay.dailyQualification.enabled && day.qualified) {
      specs.push({
        ...base,
        points: rulesForDay.dailyQualification.points,
        category: "DAILY_LEARNING",
        reason: "Daily learning qualification",
        sourceType: "learning_daily_activity",
        sourceId: `${day.userId}:${day.activityDate}`,
        dedupeKey: DAILY_LEARNING_DEDUPE.qualification(
          day.userId,
          day.activityDate,
        ),
        metadata: {
          seconds: day.seconds,
          qualificationRule: day.qualificationRule,
          streakThresholdPercent: day.streakThresholdPercent,
        },
      });
    }

    const goalSeconds = day.goalMinutes === null ? null : day.goalMinutes * 60;
    if (
      rulesForDay.dailyGoalCompletion.enabled &&
      goalSeconds !== null &&
      day.seconds >= goalSeconds
    ) {
      specs.push({
        ...base,
        points: rulesForDay.dailyGoalCompletion.points,
        category: "DAILY_LEARNING",
        reason: "Full daily goal completed",
        sourceType: "learning_daily_activity",
        sourceId: `${day.userId}:${day.activityDate}`,
        dedupeKey: DAILY_LEARNING_DEDUPE.goal(day.userId, day.activityDate),
        metadata: { seconds: day.seconds, goalMinutes: day.goalMinutes },
      });
    }

    if (rulesForDay.extraStudy.enabled) {
      const blocks = extraStudyBlocks({
        seconds: day.seconds,
        goalMinutes: day.goalMinutes,
        rules: rulesForDay,
      });
      for (const block of blocks) {
        specs.push({
          ...base,
          points: block.points,
          category: "EXTRA_STUDY",
          reason: `Extra study block ${block.blockIndex}`,
          sourceType: "learning_daily_activity",
          sourceId: `${day.userId}:${day.activityDate}`,
          dedupeKey: DAILY_LEARNING_DEDUPE.extraStudy(
            day.userId,
            day.activityDate,
            block.blockIndex,
          ),
          metadata: {
            blockIndex: block.blockIndex,
            thresholdSeconds: block.thresholdSeconds,
            seconds: day.seconds,
            goalMinutes: day.goalMinutes,
          },
        });
      }
    }

    if (specs.length === 0) return 0;

    const awarded = await database
      .transaction()
      .execute(async (transaction) => {
        // The rebuild takes the same lock, so a rebuild and an award cannot
        // deadlock or interleave their totals updates.
        await repository.lockPointsWrites(transaction);
        await repository.lockDailyTotal(
          transaction,
          day.userId,
          day.activityDate,
        );
        let total = 0;
        for (const spec of specs) {
          const result = await insertAward(transaction, rulesForDay, spec);
          if (result) total += result.points;
        }
        return total;
      });

    return awarded;
  }

  async function processQuizParticipation(
    row: QuizParticipationRow,
  ): Promise<number> {
    const timeZone = await learning.findTimeZone(row.userId);
    const activityDate = localDateInZone(new Date(row.submittedAt), timeZone);
    const version = await rules.getForDate(activityDate);
    if (!version || !version.rules.quizParticipation.enabled) return 0;

    return await database.transaction().execute(async (transaction) => {
      await repository.lockPointsWrites(transaction);
      await repository.lockDailyTotal(transaction, row.userId, activityDate);
      const result = await insertAward(transaction, version.rules, {
        userId: row.userId,
        points: version.rules.quizParticipation.points,
        category: "QUIZ_PARTICIPATION",
        reason: "Quiz attempt submitted",
        sourceType: "quiz_attempt",
        sourceId: row.attemptId,
        activityDate,
        timeZone,
        ruleVersionId: version.id,
        dedupeKey: DAILY_LEARNING_DEDUPE.quizParticipation(
          row.userId,
          row.assignmentId,
        ),
        metadata: {
          assignmentId: row.assignmentId,
          attemptId: row.attemptId,
          attemptNumber: row.attemptNumber,
        },
      });
      return result?.points ?? 0;
    });
  }

  async function processQuizAccuracy(
    row: QuizFirstAttemptAnswerRow,
  ): Promise<number> {
    const timeZone = await learning.findTimeZone(row.userId);
    const activityDate = localDateInZone(new Date(row.submittedAt), timeZone);
    const version = await rules.getForDate(activityDate);
    if (!version || !version.rules.quizAccuracy.enabled) return 0;

    return await database.transaction().execute(async (transaction) => {
      await repository.lockPointsWrites(transaction);
      await repository.lockDailyTotal(transaction, row.userId, activityDate);
      const result = await insertAward(transaction, version.rules, {
        userId: row.userId,
        points: version.rules.quizAccuracy.pointsPerCorrectAnswer,
        category: "QUIZ_ACCURACY",
        reason: "Correct answer on the first quiz attempt",
        sourceType: "quiz_attempt_answer",
        sourceId: row.answerId,
        activityDate,
        timeZone,
        ruleVersionId: version.id,
        dedupeKey: DAILY_LEARNING_DEDUPE.quizAccuracy(
          row.userId,
          row.assignmentId,
          row.questionId,
        ),
        metadata: {
          assignmentId: row.assignmentId,
          attemptId: row.attemptId,
          questionId: row.questionId,
          gradeSource: row.gradeSource,
        },
      });
      return result?.points ?? 0;
    });
  }

  async function processStreak(row: LearningStreakRewardRow): Promise<number> {
    const timeZone = await learning.findTimeZone(row.userId);
    const activityDate =
      row.lastQualifiedDate ?? localDateInZone(clock.now(), timeZone);
    const version = await rules.getForDate(activityDate);
    if (!version || !version.rules.streakMilestones.enabled) return 0;

    const specs: AwardSpec[] = [];
    for (const milestone of GAMIFICATION_STREAK_MILESTONES) {
      if (row.bestStreakDays < milestone) continue;
      const points = milestoneReward(version.rules, milestone);
      if (points <= 0) continue;
      specs.push({
        userId: row.userId,
        points,
        category: "STREAK_REWARD",
        reason: `${milestone}-day learning streak`,
        sourceType: "learning_streak_milestone",
        sourceId: String(milestone),
        activityDate,
        timeZone,
        ruleVersionId: version.id,
        dedupeKey: DAILY_LEARNING_DEDUPE.streak(row.userId, milestone),
        metadata: { milestone, bestStreakDays: row.bestStreakDays },
      });
    }
    if (specs.length === 0) return 0;

    return await database.transaction().execute(async (transaction) => {
      await repository.lockPointsWrites(transaction);
      await repository.lockDailyTotal(transaction, row.userId, activityDate);
      let total = 0;
      for (const spec of specs) {
        const result = await insertAward(transaction, version.rules, spec);
        if (result) total += result.points;
      }
      return total;
    });
  }

  async function summary(userId: string) {
    const timeZone = await learning.findTimeZone(userId);
    const today = localDateInZone(clock.now(), timeZone);
    const week = periodWindow("weekly", today);
    const month = periodWindow("monthly", today);
    const points = await repository.getPointsSummary(database, {
      userId,
      today,
      weekStart: week.start!,
      weekEnd: week.end!,
      monthStart: month.start!,
      monthEnd: month.end!,
    });
    const settings = await repository.findUserGamificationSettings(
      database,
      userId,
    );
    return { ...points, ...settings };
  }

  async function history(
    userId: string,
    options: {
      category?: GamificationPointCategory;
      from?: string;
      to?: string;
      cursor?: string;
      limit: number;
    },
  ) {
    const cursor = decodeCursor<repository.HistoryCursor>(options.cursor);
    if (
      cursor !== undefined &&
      (typeof cursor.createdAt !== "string" || typeof cursor.id !== "string")
    ) {
      throw new AppError(400, "INVALID_CURSOR", "The cursor is not valid.");
    }
    const rows = await repository.listPointsHistory(database, {
      userId,
      category: options.category,
      from: options.from,
      to: options.to,
      cursor,
      limit: options.limit + 1,
    });
    const page = rows.slice(0, options.limit);
    const last = page.at(-1);
    return {
      // `cursorCreatedAt` is internal: only the full-precision instant
      // goes into the next cursor.
      entries: page.map((row) => ({
        id: row.id,
        points: row.points,
        category: row.category,
        entryKind: row.entryKind,
        reason: row.reason,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        activityDate: row.activityDate,
        ruleVersion: row.ruleVersion,
        createdAt: row.createdAt,
      })),
      nextCursor:
        rows.length > options.limit && last
          ? // The full microsecond instant, not the display value, so rows
            // sharing a millisecond are not skipped.
            encodeCursor({ createdAt: last.cursorCreatedAt, id: last.id })
          : null,
    };
  }

  async function getSettings(userId: string) {
    return await repository.findUserGamificationSettings(database, userId);
  }

  async function updateSettings(
    userId: string,
    settings: repository.GamificationSettingsRow,
  ) {
    return await repository.upsertUserGamificationSettings(
      database,
      userId,
      settings,
    );
  }

  async function publicTotals(userId: string) {
    const summaryRow = await summary(userId);
    const allTime = await repository.findOwnRank(
      database,
      "all_time",
      "all",
      userId,
    );
    return {
      totalPoints: summaryRow.allTimePoints,
      rank: allTime?.rank ?? null,
    };
  }

  async function writeAdjustment(options: {
    actorId: string;
    userId: string;
    points: number;
    reason: string;
    activityDate?: string;
    timeZone?: string;
    idempotencyKey: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    const timeZone =
      options.timeZone ?? (await learning.findTimeZone(options.userId));
    const activityDate =
      options.activityDate ?? localDateInZone(clock.now(), timeZone);
    // Scoped to the learner: two admins reusing a key for different people
    // must not make the second correction disappear.
    const dedupeKey = `points:admin_adjustment:${options.userId}:${options.idempotencyKey}`;

    return await database.transaction().execute(async (transaction) => {
      await repository.lockPointsWrites(transaction);
      const inserted = await repository.insertLedgerEntry(transaction, {
        userId: options.userId,
        points: options.points,
        category: "ADMIN_ADJUSTMENT",
        entryKind: "adjustment",
        reason: options.reason,
        sourceType: "admin_adjustment",
        sourceId: options.idempotencyKey,
        activityDate,
        timeZone,
        ruleVersionId: null,
        dedupeKey,
        adjustmentOfId: null,
        metadata: { idempotencyKey: options.idempotencyKey },
        createdBy: options.actorId,
      });
      await recordGamificationAudit(transaction, {
        actorUserId: options.actorId,
        action: "gamification.adjustment",
        targetType: "user",
        targetId: options.userId,
        details: {
          points: options.points,
          reason: options.reason,
          activityDate,
          timeZone,
          idempotencyKey: options.idempotencyKey,
        },
        ipAddress: options.ipAddress,
        userAgent: options.userAgent,
      });
      return inserted;
    });
  }

  async function rebuildReadModels(options: {
    actorId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    await database.transaction().execute(async (transaction) => {
      await repository.rebuildPointsReadModels(transaction);
      await recordGamificationAudit(transaction, {
        actorUserId: options.actorId,
        action: "gamification.rebuild",
        details: {},
        ipAddress: options.ipAddress,
        userAgent: options.userAgent,
      });
    });
  }

  /**
   * One scan of every authoritative source. Called by the worker and by the
   * admin "process now" action. Idempotent by construction.
   */
  async function processRecent(options: {
    lookbackDays: number;
    pageSize?: number;
  }): Promise<{
    learningDays: number;
    points: number;
    quizAttempts: number;
    quizAnswers: number;
    streaks: number;
  }> {
    const pageSize = options.pageSize ?? 500;
    const active = await rules.getActive();
    if (!active) {
      return {
        learningDays: 0,
        points: 0,
        quizAttempts: 0,
        quizAnswers: 0,
        streaks: 0,
      };
    }

    const today = localDateInZone(clock.now(), "UTC");
    const fromDate = new Date(`${today}T00:00:00Z`);
    fromDate.setUTCDate(fromDate.getUTCDate() - options.lookbackDays);
    const from = fromDate.toISOString().slice(0, 10);
    const since = new Date(`${from}T00:00:00Z`);
    const effectiveFrom = new Date(active.effectiveFrom);
    const sinceDate = effectiveFrom > since ? effectiveFrom : since;

    let learningDays = 0;
    let points = 0;

    // A learner's local day can be ahead of UTC (for example in Kolkata),
    // so read one day past UTC today; the dedupe keys make the overlap free.
    const toDate = addDays(today, 1);
    let activityCursor: ActivityDayCursor | undefined;
    for (;;) {
      const rows = await learning.listActivityDays({
        fromDate: sinceDate.toISOString().slice(0, 10),
        toDate,
        cursor: activityCursor,
        limit: pageSize,
      });
      for (const row of rows) {
        learningDays += 1;
        points += await processLearningDay(row);
      }
      if (rows.length < pageSize) break;
      const last = rows.at(-1)!;
      activityCursor = {
        activityDate: last.activityDate,
        userId: last.userId,
      };
    }

    // A learner's local day can be ahead of UTC (at most UTC+14), so the
    // timestamped scans start 14 hours before the window's first instant;
    // dedupe keys make the overlap free.
    const timestampSince = new Date(
      `${sinceDate.toISOString().slice(0, 10)}T00:00:00Z`,
    );
    timestampSince.setTime(
      timestampSince.getTime() - MAX_UTC_OFFSET_HOURS * 60 * 60 * 1000,
    );

    let quizAttempts = 0;
    let attemptCursor: QuizAttemptCursor | undefined;
    for (;;) {
      const rows = await quizzes.listSubmittedAttempts({
        since: timestampSince,
        cursor: attemptCursor,
        limit: pageSize,
      });
      for (const row of rows) {
        quizAttempts += 1;
        points += await processQuizParticipation(row);
      }
      if (rows.length < pageSize) break;
      const last = rows.at(-1)!;
      attemptCursor = { updatedAt: last.updatedAt, attemptId: last.attemptId };
    }

    let quizAnswers = 0;
    let answerCursor: QuizAnswerCursor | undefined;
    for (;;) {
      const rows = await quizzes.listFirstAttemptCorrectAnswers({
        since: timestampSince,
        cursor: answerCursor,
        limit: pageSize,
      });
      for (const row of rows) {
        quizAnswers += 1;
        points += await processQuizAccuracy(row);
      }
      if (rows.length < pageSize) break;
      const last = rows.at(-1)!;
      answerCursor = { updatedAt: last.updatedAt, answerId: last.answerId };
    }

    let streaks = 0;
    let streakCursor: StreakCursor | undefined;
    for (;;) {
      const rows = await learning.listStreaksUpdatedSince({
        since: timestampSince,
        cursor: streakCursor,
        limit: pageSize,
      });
      for (const row of rows) {
        streaks += 1;
        points += await processStreak(row);
      }
      if (rows.length < pageSize) break;
      const last = rows.at(-1)!;
      streakCursor = { updatedAt: last.updatedAt, userId: last.userId };
    }

    return { learningDays, points, quizAttempts, quizAnswers, streaks };
  }

  return {
    processLearningDay,
    processQuizParticipation,
    processQuizAccuracy,
    processStreak,
    processRecent,
    summary,
    history,
    getSettings,
    updateSettings,
    publicTotals,
    writeAdjustment,
    rebuildReadModels,
    insertAward,
  };
}

export type PointsService = ReturnType<typeof createPointsService>;
export type { AwardSpec };
export type { DatabaseExecutor };
export { monthEnd, weekEnd };
