import type { Database } from "@veolms/database";
import type { GamificationLeaderboardPeriod } from "@veolms/contracts";
import type { Kysely } from "kysely";

import { localDateInZone, type Clock } from "../../../lib/clock.ts";
import { AppError } from "../../../lib/errors.ts";
import type { UserCardService } from "../../auth/index.ts";
import type { LearningRewardSource } from "../../learning-progress/index.ts";

import type { AchievementService } from "../achievements/achievement.service.ts";
import type { PointsService } from "../points/points.service.ts";
import { periodWindow } from "../points/points-rules.ts";
import * as repository from "../points/points.repository.ts";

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

function kindOf(
  period: GamificationLeaderboardPeriod,
): "week" | "month" | "all_time" {
  if (period === "weekly") return "week";
  if (period === "monthly") return "month";
  return "all_time";
}

function labelOf(period: GamificationLeaderboardPeriod, today: string): string {
  if (period === "weekly") return periodWindow("weekly", today).start!;
  if (period === "monthly") return periodWindow("monthly", today).start!;
  return "all";
}

/**
 * Ranking reads only the derived totals table, never the ledger or the
 * learning tables. Only learners who opted in appear; a learner who has not
 * opted in gets `me: null` (no hidden rank is leaked).
 */
export function createLeaderboardService({
  database,
  clock,
  learning,
  achievements,
  points,
  users,
}: {
  database: Kysely<Database>;
  clock: Clock;
  learning: LearningRewardSource;
  achievements: AchievementService;
  points: PointsService;
  users: UserCardService;
}) {
  async function presentRows(rows: repository.LeaderboardTotalRow[]): Promise<{
    entries: {
      rank: number;
      userId: string;
      username: string;
      displayName: string;
      avatarDataUrl: string | null;
      points: number;
      achievements: { key: string; name: string }[];
    }[];
  }> {
    const profiles = await users.listByIds(rows.map((row) => row.userId));
    const profileById = new Map(
      profiles.map((profile) => [profile.id, profile]),
    );
    // A learner's achievements are their own choice: only users who opted
    // in with `show_achievements` get badges in leaderboard entries.
    const showBadges = new Set<string>();
    for (const row of rows) {
      if (showBadges.has(row.userId)) continue;
      const settings = await repository.findUserGamificationSettings(
        database,
        row.userId,
      );
      if (settings.showAchievements) showBadges.add(row.userId);
    }
    const badges = await achievements.badgesForUsers([...showBadges]);

    return {
      entries: rows
        .filter((row) => profileById.has(row.userId))
        .map((row) => {
          const profile = profileById.get(row.userId)!;
          return {
            rank: row.rank,
            userId: row.userId,
            username: profile.username,
            displayName: profile.display_name,
            avatarDataUrl: profile.avatar_data_url,
            points: row.points,
            achievements: showBadges.has(row.userId)
              ? (badges.get(row.userId) ?? [])
              : [],
          };
        }),
    };
  }

  async function get(options: {
    viewerId: string;
    period: GamificationLeaderboardPeriod;
    cursor?: string;
    limit: number;
  }) {
    const timeZone = await learning.findTimeZone(options.viewerId);
    const today = localDateInZone(clock.now(), timeZone);
    const kind = kindOf(options.period);
    const label = labelOf(options.period, today);
    const window = periodWindow(options.period, label);

    const cursor = decodeCursor<{ points: number; userId: string }>(
      options.cursor,
    );
    if (
      cursor !== undefined &&
      (typeof cursor.points !== "number" || typeof cursor.userId !== "string")
    ) {
      throw new AppError(400, "INVALID_CURSOR", "The cursor is not valid.");
    }
    const rows = await repository.listLeaderboardPage(database, kind, label, {
      cursor,
      limit: options.limit + 1,
    });
    const pageRows = rows.slice(0, options.limit);
    const page = await presentRows(pageRows);
    const nextCursor =
      rows.length > options.limit && pageRows.length > 0
        ? encodeCursor({
            points: pageRows.at(-1)!.points,
            userId: pageRows.at(-1)!.userId,
          })
        : null;

    const own = await repository.findOwnRank(
      database,
      kind,
      label,
      options.viewerId,
    );

    let me: Awaited<ReturnType<typeof buildMe>> | null = null;
    if (own) {
      me = await buildMe({
        viewerId: options.viewerId,
        kind,
        label,
        own,
      });
    }

    return {
      period: options.period,
      periodKey: label,
      periodStart: window.start,
      periodEnd: window.end,
      entries: page.entries,
      nextCursor,
      me,
    };
  }

  async function buildMe(options: {
    viewerId: string;
    kind: "week" | "month" | "all_time";
    label: string;
    own: { rank: number; points: number };
  }) {
    const above = await repository.findNeighbour(
      database,
      options.kind,
      options.label,
      {
        points: options.own.points,
        userId: options.viewerId,
        direction: "above",
      },
    );
    const below = await repository.findNeighbour(
      database,
      options.kind,
      options.label,
      {
        points: options.own.points,
        userId: options.viewerId,
        direction: "below",
      },
    );

    const abovePage = above ? await presentRows([above]) : { entries: [] };
    const belowPage = below ? await presentRows([below]) : { entries: [] };

    return {
      rank: options.own.rank,
      points: options.own.points,
      above: abovePage.entries[0] ?? null,
      below: belowPage.entries[0] ?? null,
    };
  }

  async function getPublicProfile(userId: string) {
    const settings = await repository.findUserGamificationSettings(
      database,
      userId,
    );
    if (!settings.leaderboardVisible && !settings.showAchievements) {
      return null;
    }

    const authProfile = await users.listByIds([userId]);
    const profile = authProfile[0];
    if (!profile) return null;

    const totals = settings.leaderboardVisible
      ? await points.publicTotals(userId)
      : { totalPoints: 0, rank: null };
    const awards = settings.showAchievements
      ? await achievements.userAwards(userId)
      : { active: [], history: [], counts: [] };
    const monthlyChampionCount = awards.history.filter(
      (award) => award.achievementKey === "monthly_champion",
    ).length;
    const weeklyEliteActive = awards.active.some(
      (award) => award.achievementKey === "weekly_elite",
    );

    return {
      id: profile.id,
      username: profile.username,
      displayName: profile.display_name,
      avatarDataUrl: profile.avatar_data_url,
      avatarSrcSet: profile.avatar_data_url
        ? [{ url: profile.avatar_data_url, descriptor: "1x" }]
        : [],
      totalPoints: totals.totalPoints,
      rank: totals.rank,
      monthlyChampionCount,
      weeklyEliteActive,
      achievements: awards.active,
    };
  }

  return { get, getPublicProfile };
}

export type LeaderboardService = ReturnType<typeof createLeaderboardService>;
