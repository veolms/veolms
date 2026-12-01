import type {
  Database,
  DatabaseExecutor,
  LearningReportTable,
} from "@veolms/database";
import type {
  EngagementTargetType,
  ListAuditLogsQuery,
  ListReportsQuery,
  ReportReason,
  ReportStatus,
  SuspensionScope,
} from "@veolms/contracts";
import type { SelectQueryBuilder } from "kysely";
import { sql } from "kysely";
import {
  authorRoleSql,
  createdAtIdDescSql,
  type DiscussionListCursor,
} from "../shared/discussion.utils.ts";

// Kysely represents a `"learning_reports as rep"` aliased query with the
// alias added as its own entry on the DB generic, not the bare table name.
type ReportsAliasedDB = Database & { rep: LearningReportTable };

/** A report without the person who filed it: what a course moderator reads. */
export interface ReportRow {
  id: string;
  targetType: EngagementTargetType;
  targetId: string;
  courseId: string | null;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  reviewedByUserId: string | null;
  actionTaken: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The platform (administrator) read, which also identifies the reporter. */
export interface ReportRowWithReporter extends ReportRow {
  reporterId: string;
  reporterName: string | null;
  reporterUsername: string | null;
  authorRole: string | null;
}

export interface AuditLogRowWithActor {
  id: string;
  courseId: string | null;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details: unknown | null;
  /** Read only when the caller asked for it (platform scope). */
  ipAddress?: string | null;
  createdAt: Date;
  actorName: string | null;
  actorUsername: string | null;
  authorRole: string | null;
}

export interface ModerationRepository {
  createReport(
    db: DatabaseExecutor,
    report: {
      id: string;
      reporterId: string;
      targetType: EngagementTargetType;
      targetId: string;
      courseId?: string | null;
      reason: ReportReason;
      details?: string;
    },
  ): Promise<void>;

  findPendingReport(
    db: DatabaseExecutor,
    reporterId: string,
    targetType: EngagementTargetType,
    targetId: string,
  ): Promise<{ id: string } | null>;

  listReports(
    db: DatabaseExecutor,
    options: ListReportsQuery & { pageCursor?: DiscussionListCursor },
  ): Promise<ReportRow[]>;

  listReportsWithReporter(
    db: DatabaseExecutor,
    options: ListReportsQuery & { pageCursor?: DiscussionListCursor },
  ): Promise<ReportRowWithReporter[]>;

  countReports(
    db: DatabaseExecutor,
    options: ListReportsQuery,
  ): Promise<number>;

  updateReportStatus(
    db: DatabaseExecutor,
    reportId: string,
    status: ReportStatus,
    reviewedByUserId: string,
    actionTaken?: string,
  ): Promise<void>;

  createSuspension(
    db: DatabaseExecutor,
    suspension: {
      id: string;
      academyId: string;
      courseId?: string | null;
      userId: string;
      suspendedByUserId?: string | null;
      scope: SuspensionScope;
      reason: string;
      expiresAt: Date | null;
    },
  ): Promise<void>;

  /** Whether the person is already kept from all of `scope` in the course. */
  hasActiveSuspension(
    db: DatabaseExecutor,
    input: { userId: string; courseId: string | null; scope: SuspensionScope },
  ): Promise<boolean>;

  deactivateSuspension(
    db: DatabaseExecutor,
    userId: string,
    courseId?: string | null,
  ): Promise<number>;

  /** What a report is about and who filed it. */
  findReportTarget(
    db: DatabaseExecutor,
    reportId: string,
  ): Promise<
    | {
        course_id: string | null;
        target_type: EngagementTargetType;
        target_id: string;
        reporter_id: string;
      }
    | undefined
  >;

  listPendingReportsForTarget(
    db: DatabaseExecutor,
    targetType: EngagementTargetType,
    targetId: string,
  ): Promise<Array<{ id: string; reporter_id: string }>>;

  /** Closes every pending report on the target with the given outcome. */
  resolvePendingReportsForTarget(
    db: DatabaseExecutor,
    input: {
      targetType: EngagementTargetType;
      targetId: string;
      status: ReportStatus;
      reviewedByUserId: string;
      actionTaken: string;
    },
  ): Promise<void>;

  /** The user a suspension would apply to, with their highest role. */
  findSuspensionTarget(
    db: DatabaseExecutor,
    userId: string,
  ): Promise<{ id: string; authorRole: string | null } | null>;

  createAuditLog(
    db: DatabaseExecutor,
    log: {
      id: string;
      academyId: string;
      courseId?: string | null;
      actorUserId?: string | null;
      action: string;
      targetType: string;
      targetId: string;
      details?: Record<string, unknown> | null;
      ipAddress?: string | null;
    },
  ): Promise<void>;

  listAuditLogs(
    db: DatabaseExecutor,
    academyId: string,
    options: ListAuditLogsQuery & {
      pageCursor?: DiscussionListCursor;
      includeIpAddress?: boolean;
    },
  ): Promise<AuditLogRowWithActor[]>;
}

function applyReportFilters<O>(
  query: SelectQueryBuilder<ReportsAliasedDB, "rep", O>,
  options: ListReportsQuery,
): SelectQueryBuilder<ReportsAliasedDB, "rep", O> {
  let q = query;
  if (options.courseId) {
    q = q.where("rep.course_id", "=", options.courseId);
  }

  if (options.status) {
    q = q.where("rep.status", "=", options.status);
  }

  if (options.targetType) {
    q = q.where("rep.target_type", "=", options.targetType);
  }

  return q;
}

const reportSelect = [
  "rep.id as id",
  "rep.target_type as targetType",
  "rep.target_id as targetId",
  "rep.course_id as courseId",
  "rep.reason as reason",
  "rep.details as details",
  "rep.status as status",
  "rep.reviewed_by_user_id as reviewedByUserId",
  "rep.action_taken as actionTaken",
  "rep.created_at as createdAt",
  "rep.updated_at as updatedAt",
] as const;

function reportsPage(
  db: DatabaseExecutor,
  options: ListReportsQuery & { pageCursor?: DiscussionListCursor },
) {
  let filtered = db.selectFrom("learning_reports as rep");
  filtered = applyReportFilters(filtered, options);
  if (options.pageCursor) {
    filtered = filtered.where(
      createdAtIdDescSql("rep", options.pageCursor, "learning_reports"),
    );
  }
  return filtered
    .orderBy("rep.created_at", "desc")
    .orderBy("rep.id", "desc")
    .limit(options.limit + 1);
}

export function createModerationRepository(): ModerationRepository {
  return {
    async createReport(db, report) {
      await db
        .insertInto("learning_reports")
        .values({
          id: report.id,
          reporter_id: report.reporterId,
          target_type: report.targetType,
          target_id: report.targetId,
          course_id: report.courseId || null,
          reason: report.reason,
          details: report.details || null,
          status: "pending",
        })
        .execute();
    },

    async findPendingReport(db, reporterId, targetType, targetId) {
      const row = await db
        .selectFrom("learning_reports")
        .select("id")
        .where("reporter_id", "=", reporterId)
        .where("target_type", "=", targetType)
        .where("target_id", "=", targetId)
        .where("status", "=", "pending")
        .executeTakeFirst();

      return row ?? null;
    },

    async listReports(db, options) {
      const rows = await reportsPage(db, options)
        .select([...reportSelect])
        .execute();

      return rows as ReportRow[];
    },

    async listReportsWithReporter(db, options) {
      const rows = await reportsPage(db, options)
        .innerJoin("users as u", "u.id", "rep.reporter_id")
        .select([
          ...reportSelect,
          "rep.reporter_id as reporterId",
          "u.display_name as reporterName",
          "u.username as reporterUsername",
          authorRoleSql("rep.reporter_id"),
        ])
        .execute();

      return rows as ReportRowWithReporter[];
    },

    async countReports(db, options) {
      let query = db
        .selectFrom("learning_reports as rep")
        .select(sql<number>`count(*)::int`.as("count"));

      query = applyReportFilters(query, options);

      const row = await query.executeTakeFirst();
      return Number(row?.count ?? 0);
    },

    async updateReportStatus(
      db,
      reportId,
      status,
      reviewedByUserId,
      actionTaken,
    ) {
      await db
        .updateTable("learning_reports")
        .set({
          status,
          reviewed_by_user_id: reviewedByUserId,
          action_taken: actionTaken || null,
          updated_at: new Date(),
        })
        .where("id", "=", reportId)
        .execute();
    },

    async findReportTarget(db, reportId) {
      return db
        .selectFrom("learning_reports")
        .select(["course_id", "target_type", "target_id", "reporter_id"])
        .where("id", "=", reportId)
        .executeTakeFirst();
    },

    async listPendingReportsForTarget(db, targetType, targetId) {
      return db
        .selectFrom("learning_reports")
        .select(["id", "reporter_id"])
        .where("target_type", "=", targetType)
        .where("target_id", "=", targetId)
        .where("status", "=", "pending")
        .execute();
    },

    async resolvePendingReportsForTarget(db, input) {
      await db
        .updateTable("learning_reports")
        .set({
          status: input.status,
          reviewed_by_user_id: input.reviewedByUserId,
          action_taken: input.actionTaken,
          updated_at: new Date(),
        })
        .where("target_type", "=", input.targetType)
        .where("target_id", "=", input.targetId)
        .where("status", "=", "pending")
        .execute();
    },

    async createSuspension(db, suspension) {
      await db
        .insertInto("learning_suspensions")
        .values({
          id: suspension.id,
          academy_id: suspension.academyId,
          course_id: suspension.courseId || null,
          user_id: suspension.userId,
          suspended_by_user_id: suspension.suspendedByUserId || null,
          scope: suspension.scope,
          reason: suspension.reason,
          expires_at: suspension.expiresAt,
          is_active: true,
        })
        .execute();
    },

    async hasActiveSuspension(db, { userId, courseId, scope }) {
      const row = await db
        .selectFrom("learning_suspensions")
        .select("id")
        .where("user_id", "=", userId)
        .where("is_active", "=", true)
        .where("scope", "in", scope === "all" ? ["all"] : [scope, "all"])
        .where((eb) =>
          courseId
            ? eb.or([
                eb("course_id", "is", null),
                eb("course_id", "=", courseId),
              ])
            : eb("course_id", "is", null),
        )
        .where((eb) =>
          eb.or([
            eb("expires_at", "is", null),
            eb("expires_at", ">", new Date()),
          ]),
        )
        .executeTakeFirst();
      return Boolean(row);
    },

    async deactivateSuspension(db, userId, courseId) {
      let query = db
        .updateTable("learning_suspensions")
        .set({
          is_active: false,
          updated_at: new Date(),
        })
        .where("user_id", "=", userId)
        .where("is_active", "=", true);

      query = courseId
        ? query.where("course_id", "=", courseId)
        : query.where("course_id", "is", null);

      const result = await query.executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0);
    },

    async findSuspensionTarget(db, userId) {
      const row = await db
        .selectFrom("users")
        .select(["users.id as id", authorRoleSql("users.id")])
        .where("users.id", "=", userId)
        .executeTakeFirst();

      return row ?? null;
    },

    async createAuditLog(db, log) {
      await db
        .insertInto("learning_audit_logs")
        .values({
          id: log.id,
          academy_id: log.academyId,
          course_id: log.courseId || null,
          actor_user_id: log.actorUserId || null,
          action: log.action,
          target_type: log.targetType,
          target_id: log.targetId,
          details: log.details ? JSON.stringify(log.details) : null,
          ip_address: log.ipAddress || null,
        })
        .execute();
    },

    async listAuditLogs(db, academyId, options) {
      let query = db
        .selectFrom("learning_audit_logs as a")
        .leftJoin("users as u", "u.id", "a.actor_user_id")
        .select([
          "a.id as id",
          "a.course_id as courseId",
          "a.actor_user_id as actorUserId",
          "a.action as action",
          "a.target_type as targetType",
          "a.target_id as targetId",
          "a.details as details",
          "a.created_at as createdAt",
          "u.display_name as actorName",
          "u.username as actorUsername",
          authorRoleSql("a.actor_user_id"),
        ])
        .$if(Boolean(options.includeIpAddress), (qb) =>
          qb.select("a.ip_address as ipAddress"),
        )
        .where("a.academy_id", "=", academyId);

      if (options.courseId) {
        query = query.where("a.course_id", "=", options.courseId);
      }

      if (options.actorUserId) {
        query = query.where("a.actor_user_id", "=", options.actorUserId);
      }

      if (options.targetId) {
        query = query.where("a.target_id", "=", options.targetId);
      }

      if (options.action) {
        query = query.where("a.action", "=", options.action);
      }

      if (options.pageCursor) {
        query = query.where(
          createdAtIdDescSql("a", options.pageCursor, "learning_audit_logs"),
        );
      }

      const rows = await query
        .orderBy("a.created_at", "desc")
        .orderBy("a.id", "desc")
        .limit(options.limit + 1)
        .execute();

      return rows as AuditLogRowWithActor[];
    },
  };
}
