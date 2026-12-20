import type { Permission } from "@veolms/contracts";
import crypto from "node:crypto";
import type { Kysely } from "kysely";
import type { Database } from "@veolms/database";
import {
  COURSE_INCLUDE_PALETTE,
  MAX_COURSE_INCLUDES,
  type CreateCourseIncludeRequest,
  type UpdateCourseIncludeRequest,
  type CourseIncludeItem,
  type RestoreResult,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import * as includesRepo from "./includes.repository.ts";
import {
  getCourseAndVerifyOwner as verifyCourseOwner,
  getCourseForRestore,
  getCourseForViewer,
} from "../shared/courses.utils.ts";

export interface IncludesServiceOptions {
  database: Kysely<Database>;
}

export function createIncludesService({ database }: IncludesServiceOptions) {
  function getCourseAndVerifyOwner(
    courseId: string,
    creatorId: string,
    userRoles: readonly string[] | undefined,
    permission: Permission,
  ) {
    return verifyCourseOwner(
      database,
      courseId,
      creatorId,
      userRoles,
      permission,
    );
  }

  function formatInclude(row: {
    id: string;
    text: string;
    position: number;
    detail: string | null;
    icon: string | null;
    color: string | null;
    kind: "custom" | "video" | "access";
  }): CourseIncludeItem {
    return {
      id: row.id,
      text: row.text,
      position: row.position,
      detail: row.detail,
      icon: row.icon,
      color: row.color,
      kind: row.kind,
    };
  }

  async function createCourseInclude(
    courseId: string,
    creatorId: string,
    payload: CreateCourseIncludeRequest,
    userRoles?: readonly string[],
  ): Promise<CourseIncludeItem> {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );

    // Count and add under one lock per course, so two adds at once cannot
    // go past the limit.
    return await database.transaction().execute(async (trx) => {
      await includesRepo.lockCourseIncludes(trx, courseId);
      if (
        (await includesRepo.countIncludes(trx, courseId)) >= MAX_COURSE_INCLUDES
      ) {
        throw new AppError(
          400,
          "TOO_MANY_INCLUDES",
          `A course can list at most ${MAX_COURSE_INCLUDES} things it includes.`,
        );
      }

      let position = payload.position;
      if (position === undefined) {
        const maxPos = await includesRepo.findMaxIncludePosition(trx, courseId);
        position = (maxPos?.max ?? -1) + 1;
      }

      const includeId = crypto.randomUUID();
      const now = new Date();
      const row = {
        id: includeId,
        text: payload.text,
        detail: payload.detail?.trim() || null,
        // Left out: the default. Sent as null (a line put back as it was):
        // kept null.
        icon: payload.icon === undefined ? "check-circle" : payload.icon,
        color:
          payload.color === undefined
            ? COURSE_INCLUDE_PALETTE[0]
            : payload.color,
        kind: payload.kind ?? "custom",
        position,
      };

      await includesRepo.insertInclude(trx, {
        ...row,
        course_id: courseId,
        created_at: now,
        updated_at: now,
      });

      return formatInclude(row);
    });
  }

  async function listCourseIncludes(
    courseId: string,
    viewer?: { id: string; roles?: readonly string[] } | null,
  ): Promise<CourseIncludeItem[]> {
    // This list is public for published courses, but the route had no check
    // at all, so the includes of any draft could be read by course id.
    await getCourseForViewer(database, courseId, viewer);
    return await listIncludesForAuthorizedCourse(courseId);
  }

  /**
   * The same list without the viewer check, for callers that have already
   * decided the viewer may see this course (the editor and the overview).
   * Going through listCourseIncludes there re-read the course and, with no
   * viewer to pass, answered 404 for every draft.
   */
  async function listIncludesForAuthorizedCourse(
    courseId: string,
  ): Promise<CourseIncludeItem[]> {
    const rows = await includesRepo.findIncludesByCourseId(database, courseId);
    return rows.map(formatInclude);
  }

  async function updateCourseInclude(
    courseId: string,
    includeId: string,
    creatorId: string,
    payload: UpdateCourseIncludeRequest,
    userRoles?: readonly string[],
  ): Promise<CourseIncludeItem> {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );

    const existing = await includesRepo.findIncludeById(
      database,
      includeId,
      courseId,
    );
    if (!existing) {
      throw new AppError(
        404,
        "INCLUDE_NOT_FOUND",
        "Course include item not found.",
      );
    }

    const now = new Date();
    await includesRepo.updateInclude(database, includeId, courseId, {
      text: payload.text,
      ...(payload.detail !== undefined
        ? { detail: payload.detail?.trim() || null }
        : {}),
      icon: payload.icon,
      color: payload.color,
      position: payload.position,
      updated_at: now,
    });

    const updated = await includesRepo.findIncludeById(
      database,
      includeId,
      courseId,
    );
    return formatInclude(updated!);
  }

  async function deleteCourseInclude(
    courseId: string,
    includeId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ): Promise<{ success: boolean }> {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );

    const existing = await includesRepo.findIncludeById(
      database,
      includeId,
      courseId,
    );
    if (!existing) {
      throw new AppError(
        404,
        "INCLUDE_NOT_FOUND",
        "Course include item not found.",
      );
    }

    await includesRepo.deleteInclude(database, includeId, courseId, new Date());
    return { success: true };
  }

  /**
   * Brings a deleted line back with its id, words and place. If another line
   * took its place meanwhile, later lines move down one. A line that is not
   * deleted is left as it is.
   */
  async function restoreCourseInclude(
    courseId: string,
    includeId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ): Promise<RestoreResult> {
    await getCourseForRestore(
      database,
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );

    await database.transaction().execute(async (trx) => {
      const line = await includesRepo.findIncludeIncludingDeleted(
        trx,
        includeId,
        courseId,
      );
      if (!line) {
        throw new AppError(
          404,
          "INCLUDE_NOT_FOUND",
          "Course include item not found.",
        );
      }
      if (!line.deleted_at) return;

      const now = new Date();
      const taken = await includesRepo.findShownIncludeAtPosition(
        trx,
        courseId,
        line.position,
      );
      if (taken) {
        await includesRepo.shiftIncludesDown(trx, courseId, line.position, now);
      }
      await includesRepo.restoreInclude(trx, includeId, courseId, now);
    });

    return { success: true };
  }

  async function reorderCourseIncludes(
    courseId: string,
    creatorId: string,
    orderedIds: string[],
    userRoles?: readonly string[],
  ): Promise<{ success: boolean }> {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );

    const currentItems = await includesRepo.findIncludesByCourseId(
      database,
      courseId,
    );
    const currentItemIds = new Set(currentItems.map((item) => item.id));

    if (
      currentItems.length !== orderedIds.length ||
      !orderedIds.every((id) => currentItemIds.has(id))
    ) {
      throw new AppError(
        400,
        "INVALID_INCLUDES_LIST",
        "Ordered include IDs list does not match this course's include items.",
      );
    }

    await database.transaction().execute(async (trx) => {
      const now = new Date();
      for (let i = 0; i < orderedIds.length; i++) {
        await includesRepo.updateIncludePosition(
          trx,
          orderedIds[i]!,
          courseId,
          i,
          now,
        );
      }
    });

    return { success: true };
  }

  return {
    createCourseInclude,
    listCourseIncludes,
    listIncludesForAuthorizedCourse,
    updateCourseInclude,
    deleteCourseInclude,
    restoreCourseInclude,
    reorderCourseIncludes,
  };
}

export type IncludesService = ReturnType<typeof createIncludesService>;
