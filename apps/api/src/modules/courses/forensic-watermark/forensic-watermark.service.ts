import type { Kysely } from "kysely";
import type { ServerConfig } from "@veolms/config";
import type { Database } from "@veolms/database";
import type { CourseForensicWatermark } from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { isVeoMediaConnected } from "../../../services/veo-media.ts";
import { getCourseAndVerifyOwner } from "../shared/courses.utils.ts";
import * as watermarkRepo from "./forensic-watermark.repository.ts";

interface Actor {
  id: string;
  roles?: readonly string[];
}

const LOCKED_MESSAGE =
  "The forensic watermark is set when the course gets its first video and can't be changed after that.";

/**
 * A course's forensic watermark: off by default, turned on only with Veo
 * Media connected, and fixed once the course has its first video (that
 * video, and every one after it, is encoded with the course's setting).
 */
export function createForensicWatermarkService({
  database,
  config,
}: {
  database: Kysely<Database>;
  config: ServerConfig;
}) {
  function verifyEditor(courseId: string, actor: Actor) {
    return getCourseAndVerifyOwner(
      database,
      courseId,
      actor.id,
      actor.roles,
      "course.details.update",
    );
  }

  async function getForensicWatermark(
    courseId: string,
    actor: Actor,
  ): Promise<CourseForensicWatermark> {
    const course = await verifyEditor(courseId, actor);
    const [locked, available] = await Promise.all([
      watermarkRepo.findCourseHasVideo(database, courseId),
      isVeoMediaConnected(config),
    ]);
    return { enabled: course.forensic_watermark, locked, available };
  }

  async function setForensicWatermark(
    courseId: string,
    enabled: boolean,
    actor: Actor,
  ): Promise<CourseForensicWatermark> {
    const course = await verifyEditor(courseId, actor);
    const [locked, available] = await Promise.all([
      watermarkRepo.findCourseHasVideo(database, courseId),
      isVeoMediaConnected(config),
    ]);
    if (enabled === course.forensic_watermark) {
      return { enabled, locked, available };
    }
    if (locked) {
      throw new AppError(409, "FORENSIC_WATERMARK_LOCKED", LOCKED_MESSAGE);
    }
    if (enabled && !available) {
      throw new AppError(
        409,
        "FORENSIC_WATERMARK_NEEDS_VEO_MEDIA",
        "Forensic watermark needs Veo Media. Connect VeoLMS to Veo Media to turn it on.",
      );
    }
    const saved = await watermarkRepo.setForensicWatermarkWhileNoVideo(
      database,
      courseId,
      enabled,
    );
    if (!saved) {
      throw new AppError(409, "FORENSIC_WATERMARK_LOCKED", LOCKED_MESSAGE);
    }
    return { enabled, locked: false, available };
  }

  return { getForensicWatermark, setForensicWatermark };
}

export type ForensicWatermarkService = ReturnType<
  typeof createForensicWatermarkService
>;
