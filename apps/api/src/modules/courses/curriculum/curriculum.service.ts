import { cacheTags, invalidateCache } from "@veolms/api-core";
import {
  RESTORE_REFUSALS,
  type Permission,
  type RestoreResult,
} from "@veolms/contracts";
import crypto from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely, Transaction } from "kysely";
import type { Database, DatabaseExecutor } from "@veolms/database";
import {
  isLessonContentMimeType,
  LESSON_CONTENT_MEDIA_TYPE,
  LESSON_DOCUMENT_MAX_BYTES,
  type CreateCourseLessonRequest,
  type UpdateCourseLessonRequest,
  type CreateLessonResourceRequest,
  type LessonContentKind,
  type LessonContentsResponse,
  type LessonMediaLinkResponse,
  type SetLessonContentRequest,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import type { AppServices } from "../../../services/index.ts";
import * as curriculumRepo from "./curriculum.repository.ts";
import * as courseRepo from "../course/course.repository.ts";
import {
  cancelLessonYoutubeImports,
  createMediaService,
  inlineLinkOptions,
} from "../../media/index.ts";
import { createLessonProgressResetService } from "../../learning-progress/index.ts";
import { createChapterSyncService } from "../chapters/chapters.service.ts";
import {
  assertOptimisticUpdate,
  getCourseForRestore,
  mayManageCourse,
  getCourseAndVerifyOwner as verifyCourseOwner,
} from "../shared/courses.utils.ts";

/**
 * A lesson's PATCH changes up to four things, each its own permission:
 * its details, its content, its picture, and whether learners see it.
 * A free preview is watched by everyone, so it is part of the last.
 */
export function lessonUpdatePermissions(
  body: UpdateCourseLessonRequest,
): Permission[] {
  const keys: Permission[] = [];
  if (body.title !== undefined || body.description !== undefined) {
    keys.push("lesson.details.update");
  }
  if (body.contentType !== undefined || body.contentMediaId !== undefined) {
    keys.push("lesson.content.update");
  }
  if (body.thumbnailMediaId !== undefined) {
    keys.push("lesson.thumbnail.update");
  }
  if (body.isPublished !== undefined || body.isPreview !== undefined) {
    keys.push("lesson.publish");
  }
  return keys.length > 0 ? keys : ["lesson.details.update"];
}
import { givesLessonItsFirstMedia } from "./lesson-first-media.ts";
import { isPictureAsset } from "../shared/picture-asset.ts";
import {
  findLessonContent,
  listLessonContents,
  saveLessonContent,
} from "./lesson-contents.repository.ts";
import { presentLessonContent } from "../shared/courses.presenters.ts";

/** How long the editor's address of a lesson's file works. */
const LESSON_CONTENT_LINK_SECONDS = 15 * 60;

export interface CurriculumServiceOptions {
  database: Kysely<Database>;
  services: AppServices;
}

export function createCurriculumService({
  database,
  services,
}: CurriculumServiceOptions) {
  const mediaService = createMediaService({ database, services });
  const chapterSyncService = createChapterSyncService({ database, services });
  const lessonProgressResetService = createLessonProgressResetService({
    database,
  });

  /**
   * Re-derives a lesson's chapters from its description. Chapters are a
   * convenience on top of the lesson, so a failure here never fails the save.
   */
  async function syncLessonChapters(
    lessonId: string,
    description: string | null,
    videoMediaId: string | null,
    logger?: FastifyBaseLogger,
  ) {
    try {
      const media = videoMediaId
        ? await mediaService.getMediaAsset(videoMediaId)
        : undefined;
      await chapterSyncService.syncLessonChapters({
        lessonId,
        description,
        media: media
          ? {
              id: media.id,
              status: media.status,
              durationSeconds:
                media.duration_seconds === null ||
                media.duration_seconds === undefined
                  ? null
                  : Number(media.duration_seconds),
              storageKey: media.storage_key,
            }
          : null,
        logger,
      });
    } catch (err) {
      logger?.warn({ err, lessonId }, "Failed to sync lesson chapters");
    }
  }

  /**
   * A restore's last look at its course, under a lock held to the end of the
   * transaction: a course delete in flight is waited for, and then seen.
   */
  async function requireLiveCourse(trx: Kysely<Database>, courseId: string) {
    if (!(await curriculumRepo.lockLiveCourse(trx, courseId)))
      throw new AppError(
        409,
        RESTORE_REFUSALS.parentDeleted,
        "This course was deleted, so nothing in it can be restored.",
      );
  }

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

  /**
   * Checks a file may be a lesson's content of `kind`: the creator's (an
   * admin may use anyone's), stored as that kind, and, when it is newly
   * attached, a file learners can open (`isLessonContentMimeType`), fully
   * uploaded, and a PDF small enough for the reader.
   */
  async function assertLessonContentMedia({
    kind,
    mediaId,
    isNewFile,
    creatorId,
    userRoles,
  }: {
    kind: LessonContentKind;
    mediaId: string;
    isNewFile: boolean;
    creatorId: string;
    userRoles: readonly string[] | undefined;
  }) {
    const media = await mediaService.getMediaAsset(
      mediaId,
      creatorId,
      userRoles,
    );
    if (!media) {
      throw new AppError(400, "INVALID_MEDIA", "Media asset not found.");
    }
    if (media.type !== LESSON_CONTENT_MEDIA_TYPE[kind]) {
      throw new AppError(
        400,
        "TYPE_MISMATCH",
        `Media asset type '${media.type}' does not match lesson content type '${kind}'.`,
      );
    }
    if (!isNewFile || kind === "video") return media;

    if (!isLessonContentMimeType(kind, media.mime_type)) {
      throw new AppError(
        400,
        "UNSUPPORTED_FILE",
        kind === "document"
          ? "A document lesson takes a PDF file."
          : kind === "audio"
            ? "An audio lesson takes an MP3, M4A, AAC, WAV, OGG or WebM file."
            : "An image lesson takes a JPEG, PNG, WebP or GIF file.",
      );
    }
    if (
      kind === "document" &&
      Number(media.size_bytes) > LESSON_DOCUMENT_MAX_BYTES
    ) {
      throw new AppError(
        400,
        "FILE_TOO_LARGE",
        "A document lesson's PDF can be up to 50 MB.",
      );
    }
    if (media.status !== "uploaded" && media.status !== "ready") {
      throw new AppError(
        400,
        "UPLOAD_INCOMPLETE",
        "The file has not finished uploading.",
      );
    }
    return media;
  }

  /**
   * Counts a save of the lesson's details, refusing one made from an older
   * copy than `expected` (409 `LESSON_CHANGED`). Returns the new count.
   */
  async function bumpLessonDetails(
    trx: Transaction<Database>,
    courseId: string,
    lessonId: string,
    expected: number | undefined,
  ): Promise<number> {
    const version = await curriculumRepo.bumpDetailsVersion(
      trx,
      lessonId,
      courseId,
      expected,
    );
    if (version === null) {
      throw new AppError(
        409,
        "LESSON_CHANGED",
        "This lesson was changed in another tab or by someone else. Reload to see it.",
      );
    }
    return version;
  }

  /**
   * Locks the lesson's row for the rest of the transaction and checks it
   * still shows the type and file it was read with: two changes at once
   * (an upload's attach while a save switches the type) would otherwise
   * leave its file of one type on a lesson of another. The later one is
   * refused, to be tried again.
   */
  async function assertLessonUnchanged(
    trx: Transaction<Database>,
    lesson: {
      id: string;
      content_type: string;
      content_media_id: string | null;
    },
  ) {
    const current = await trx
      .selectFrom("course_lessons")
      .select(["content_type", "content_media_id"])
      .where("id", "=", lesson.id)
      .forUpdate()
      .executeTakeFirst();
    if (
      !current ||
      current.content_type !== lesson.content_type ||
      current.content_media_id !== lesson.content_media_id
    ) {
      throw new AppError(
        409,
        "LESSON_CHANGED",
        "This lesson was changed at the same time. Try again.",
      );
    }
  }

  // --- Sections ---

  async function createCourseSection(
    courseId: string,
    creatorId: string,
    title: string,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    const maxPos = await curriculumRepo.findMaxSectionPosition(
      database,
      courseId,
    );
    const position = (maxPos?.max ?? -1) + 1;
    const sectionId = crypto.randomUUID();
    const now = new Date();

    await curriculumRepo.insertSection(database, {
      id: sectionId,
      course_id: courseId,
      title,
      position,
      created_at: now,
      updated_at: now,
    });

    return { id: sectionId, title };
  }

  async function updateCourseSection(
    courseId: string,
    sectionId: string,
    creatorId: string,
    title?: string,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    const section = await curriculumRepo.findSectionById(
      database,
      sectionId,
      courseId,
    );
    if (!section) {
      throw new AppError(404, "SECTION_NOT_FOUND", "Section not found.");
    }

    await curriculumRepo.updateSection(database, sectionId, courseId, {
      title,
      updated_at: new Date(),
    });

    return { success: true };
  }

  async function deleteCourseSection(
    courseId: string,
    sectionId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    const section = await curriculumRepo.findSectionById(
      database,
      sectionId,
      courseId,
    );
    if (!section) {
      throw new AppError(404, "SECTION_NOT_FOUND", "Section not found.");
    }

    await database.transaction().execute(async (trx) => {
      const now = new Date();
      // Already deleted by a delete that has just finished: nothing more to do,
      // and its time stays, so a restore finds what that delete took.
      if (
        !(await curriculumRepo.softDeleteSection(trx, sectionId, courseId, now))
      )
        return;

      const lessons = await curriculumRepo.findLessonsBySectionId(
        trx,
        sectionId,
      );
      const lessonIds = lessons.map((l) => l.id);

      if (lessonIds.length > 0) {
        await curriculumRepo.softDeleteLessonsBySectionId(trx, sectionId, now);
        await curriculumRepo.softDeleteResourcesByLessonIds(
          trx,
          lessonIds,
          now,
        );
      }
    });

    return { success: true };
  }

  /**
   * Brings a deleted section back with the lessons (and their resources)
   * deleted together with it, not ones removed before. A section that is not
   * deleted is left as it is.
   */
  async function restoreCourseSection(
    courseId: string,
    sectionId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ): Promise<RestoreResult> {
    await getCourseForRestore(
      database,
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    await database.transaction().execute(async (trx) => {
      // Course, then the section itself, read under its lock: the delete time
      // it shows is the current one, so what is restored with it matches.
      await requireLiveCourse(trx, courseId);
      const section = await curriculumRepo.findSectionIncludingDeleted(
        trx,
        sectionId,
        courseId,
        true,
      );
      if (!section) {
        throw new AppError(404, "SECTION_NOT_FOUND", "Section not found.");
      }
      const deletedAt = section.deleted_at;
      if (!deletedAt) return;

      const now = new Date();
      const lessonIds = await curriculumRepo.findLessonIdsDeletedAt(
        trx,
        sectionId,
        deletedAt,
      );
      await curriculumRepo.restoreSection(trx, sectionId, courseId, now);
      await curriculumRepo.restoreLessonsDeletedAt(
        trx,
        sectionId,
        deletedAt,
        now,
      );
      await curriculumRepo.restoreResourcesDeletedAt(trx, lessonIds, deletedAt);
    });

    return { success: true };
  }

  async function reorderCourseSections(
    courseId: string,
    creatorId: string,
    orderedSectionIds: string[],
    version: number,
    userRoles?: readonly string[],
  ) {
    const course = await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );
    if (course.version !== version) {
      throw new AppError(
        409,
        "OPTIMISTIC_LOCK_CONFLICT",
        "Course state is out of sync. Please reload.",
      );
    }

    const currentSections = await curriculumRepo.findSectionsByCourseId(
      database,
      courseId,
    );
    const currentSectionIds = new Set(currentSections.map((s) => s.id));
    if (
      currentSections.length !== orderedSectionIds.length ||
      !orderedSectionIds.every((id) => currentSectionIds.has(id))
    ) {
      throw new AppError(
        400,
        "INVALID_SECTION_LIST",
        "Ordered section IDs list does not match this course's sections.",
      );
    }

    await database.transaction().execute(async (trx) => {
      const now = new Date();
      const updateResult = await courseRepo.updateCourse(
        trx,
        courseId,
        version,
        {
          version: version + 1,
          updated_at: now,
        },
      );
      assertOptimisticUpdate(updateResult);

      for (let i = 0; i < orderedSectionIds.length; i++) {
        await curriculumRepo.updateSectionPosition(
          trx,
          orderedSectionIds[i]!,
          courseId,
          i,
          now,
        );
      }
    });

    return { success: true };
  }

  // --- Lessons ---

  async function createCourseLesson(
    courseId: string,
    sectionId: string,
    creatorId: string,
    payload: CreateCourseLessonRequest,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "lesson.create",
    );

    const section = await curriculumRepo.findSectionById(
      database,
      sectionId,
      courseId,
    );
    if (!section) {
      throw new AppError(404, "SECTION_NOT_FOUND", "Section not found.");
    }

    const maxPos = await curriculumRepo.findMaxLessonPosition(
      database,
      sectionId,
    );
    const position = (maxPos?.max ?? -1) + 1;
    const lessonId = crypto.randomUUID();
    const now = new Date();

    await curriculumRepo.insertLesson(database, {
      id: lessonId,
      course_id: courseId,
      section_id: sectionId,
      title: payload.title,
      description: payload.description ?? null,
      content_type: payload.contentType,
      position,
      is_preview: false,
      is_published: payload.isPublished ?? true,
      created_at: now,
      updated_at: now,
    });

    return { id: lessonId };
  }

  async function updateCourseLesson(
    courseId: string,
    lessonId: string,
    creatorId: string,
    payload: UpdateCourseLessonRequest,
    logger: FastifyBaseLogger,
    userRoles?: readonly string[],
  ) {
    // Each change the request makes, on this course: the course was checked
    // for the details permission alone, so a role reaching every course
    // with it also published or replaced the content of courses its other
    // permissions reach only when they are the holder's own.
    const [first, ...others] = lessonUpdatePermissions(payload);
    const course = await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      first!,
    );
    for (const permission of others) {
      if (
        !(await mayManageCourse(
          database,
          course,
          creatorId,
          userRoles,
          permission,
        ))
      ) {
        throw new AppError(403, "FORBIDDEN", "Unauthorized course access.");
      }
    }

    const lesson = await curriculumRepo.findLessonById(
      database,
      lessonId,
      courseId,
    );
    if (!lesson) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }

    const effectiveContentType = payload.contentType ?? lesson.content_type;
    const kind = effectiveContentType === "quiz" ? null : effectiveContentType;
    const typeChanged =
      payload.contentType !== undefined &&
      payload.contentType !== lesson.content_type;

    // The lesson shows the selected kind's content. Media given is that
    // kind's new content; a switch with none given brings back what the
    // kind already holds (nothing, for a kind never filled), so the content
    // of the kind switched away from is kept, never carried across.
    const effectiveMediaId =
      kind === null
        ? null
        : payload.contentMediaId !== undefined
          ? payload.contentMediaId
          : typeChanged
            ? ((await findLessonContent(database, lessonId, kind))?.media_id ??
              null)
            : lesson.content_media_id;
    const mediaChanged = effectiveMediaId !== lesson.content_media_id;

    if (kind && effectiveMediaId && (mediaChanged || typeChanged)) {
      await assertLessonContentMedia({
        kind,
        mediaId: effectiveMediaId,
        // A file already held by the kind was checked when it was attached.
        isNewFile: payload.contentMediaId !== undefined,
        creatorId,
        userRoles,
      });
    }

    // Same rule as the course's picture: an image the caller may use. A
    // media asset attached to a lesson is served publicly from the CDN, so
    // an unchecked id could expose someone else's file.
    if (payload.thumbnailMediaId) {
      const picture = await mediaService.getMediaAsset(
        payload.thumbnailMediaId,
        creatorId,
        userRoles,
      );
      if (!isPictureAsset(picture)) {
        throw new AppError(
          400,
          "INVALID_THUMBNAIL",
          "Thumbnail must be a valid image asset.",
        );
      }
    }

    const now = new Date();
    const lessonUpdate = {
      title: payload.title,
      description: payload.description,
      content_type: payload.contentType,
      content_media_id:
        mediaChanged || kind === null ? effectiveMediaId : undefined,
      thumbnail_media_id: payload.thumbnailMediaId,
      is_preview: payload.isPreview,
      is_published: payload.isPublished,
      updated_at: now,
    };
    // A reading from before kinds keeps its text in its description, which
    // is everyone's to read once the lesson is not a document: switched
    // away, the text moves to the document kind it now belongs to.
    const movesLegacyReading =
      typeChanged &&
      lesson.content_type === "document" &&
      !lesson.content_media_id &&
      payload.description === undefined &&
      Boolean(lesson.description?.trim());
    // A picture alone is saved at once, apart from the lesson's other
    // changes, so like a file it is not a save of the details: an open Edit
    // lesson page's copy stays current and its next save goes through.
    const pictureOnly = Object.entries(payload).every(
      ([field, value]) =>
        value === undefined ||
        field === "thumbnailMediaId" ||
        field === "expectedDetailsVersion",
    );
    const detailsVersion = await database.transaction().execute(async (trx) => {
      const version = pictureOnly
        ? lesson.details_version
        : await bumpLessonDetails(
            trx,
            courseId,
            lessonId,
            payload.expectedDetailsVersion,
          );
      await assertLessonUnchanged(trx, lesson);
      // The kind switched away from keeps its file, even one attached
      // without passing here (an import, a lesson older than kinds).
      if (
        typeChanged &&
        lesson.content_type !== "quiz" &&
        lesson.content_media_id
      ) {
        await saveLessonContent(trx, {
          lessonId,
          contentType: lesson.content_type,
          mediaId: lesson.content_media_id,
          now,
        });
      }
      if (movesLegacyReading) {
        const document = await findLessonContent(trx, lessonId, "document");
        if (!document?.body?.trim()) {
          await saveLessonContent(trx, {
            lessonId,
            contentType: "document",
            body: lesson.description,
            now,
          });
        }
      }
      await curriculumRepo.updateLesson(trx, lessonId, courseId, {
        ...lessonUpdate,
        ...(movesLegacyReading ? { description: null } : {}),
      });
      if (kind && payload.contentMediaId !== undefined) {
        await saveLessonContent(trx, {
          lessonId,
          contentType: kind,
          mediaId: payload.contentMediaId,
          now,
        });
      }
      if (
        payload.contentMediaId !== undefined &&
        givesLessonItsFirstMedia(lesson.content_media_id, effectiveMediaId)
      ) {
        // A lesson with no media is finished by opening it. Now that it has
        // some, nobody has seen it: learners' progress on the lesson is
        // cleared together with the change, or neither happens. Learners
        // who passed the lesson's quiz keep theirs (see the reset service).
        // Only a file newly attached does so: a switch back to a type's
        // own file (a video, after a text reading) brings back what
        // learners had already seen, and keeps their progress.
        await lessonProgressResetService.clearLessonProgress(trx, lessonId);
      }
      return version;
    });

    if (payload.description !== undefined || mediaChanged || typeChanged) {
      await syncLessonChapters(
        lessonId,
        payload.description !== undefined
          ? payload.description
          : lesson.description,
        effectiveContentType === "video" ? (effectiveMediaId ?? null) : null,
        logger,
      );
    }

    let transcodeJobInfo: {
      should202: boolean;
      jobId: string | null;
    } | null = null;
    // Only a video newly attached is processed: one brought back by a
    // switch was processed when it was attached.
    if (
      effectiveMediaId &&
      payload.contentMediaId !== undefined &&
      mediaChanged &&
      effectiveContentType === "video"
    ) {
      transcodeJobInfo = await mediaService.queueTranscodeJob(
        effectiveMediaId,
        creatorId,
        logger,
        userRoles,
      );
    }

    return { accepted: Boolean(transcodeJobInfo?.should202), detailsVersion };
  }

  /**
   * A short-lived address of one kind's file, for the lesson's editor to
   * preview it (also a kind learners are not shown). Signed by storage
   * itself, as a learner's audio or image is: a lesson's files are stored
   * privately and are not on the CDN.
   */
  async function getLessonContentLink(
    courseId: string,
    lessonId: string,
    kind: LessonContentKind,
    creatorId: string,
    userRoles?: readonly string[],
  ): Promise<LessonMediaLinkResponse> {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "lesson.content.update",
    );
    const lesson = await curriculumRepo.findLessonById(
      database,
      lessonId,
      courseId,
    );
    if (!lesson) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }
    const mediaId =
      (await findLessonContent(database, lessonId, kind))?.media_id ??
      (lesson.content_type === kind ? lesson.content_media_id : null);
    const media = mediaId
      ? await mediaService.getMediaAsset(mediaId, creatorId, userRoles)
      : undefined;
    if (!media || media.status === "uploading" || media.status === "failed") {
      throw new AppError(
        404,
        "LESSON_MEDIA_NOT_FOUND",
        "This lesson has no such file.",
      );
    }
    const url = await services.storage.getPresignedGetUrl(
      media.storage_key,
      LESSON_CONTENT_LINK_SECONDS,
      inlineLinkOptions(media.mime_type),
    );
    return {
      url,
      mimeType: media.mime_type,
      expiresAt: new Date(
        Date.now() + LESSON_CONTENT_LINK_SECONDS * 1000,
      ).toISOString(),
    };
  }

  /** Every kind's content of one lesson, as the editor shows it. */
  async function getLessonContents(lesson: {
    id: string;
    content_type: LessonContentsResponse["contentType"];
    content_media_id: string | null;
    details_version: number;
  }): Promise<LessonContentsResponse> {
    const rows = await listLessonContents(database, [lesson.id]);
    return {
      lessonId: lesson.id,
      contentType: lesson.content_type,
      contentMediaId: lesson.content_media_id,
      contents: rows.map(presentLessonContent),
      detailsVersion: lesson.details_version,
    };
  }

  /**
   * Sets what one kind of a lesson holds: its file, and for a document its
   * text. The kind need not be the selected one: a creator fills every
   * kind they like and learners see the one selected. When it is the
   * selected one, the lesson's media follows in the same transaction.
   */
  async function setLessonContent(
    courseId: string,
    lessonId: string,
    kind: LessonContentKind,
    payload: SetLessonContentRequest,
    creatorId: string,
    logger: FastifyBaseLogger,
    userRoles?: readonly string[],
  ): Promise<LessonContentsResponse & { accepted: boolean }> {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "lesson.content.update",
    );
    const lesson = await curriculumRepo.findLessonById(
      database,
      lessonId,
      courseId,
    );
    if (!lesson) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }
    if (payload.body !== undefined && kind !== "document") {
      throw new AppError(
        400,
        "BODY_ONLY_DOCUMENT",
        "Only a document holds text.",
      );
    }
    if (payload.mediaId) {
      await assertLessonContentMedia({
        kind,
        mediaId: payload.mediaId,
        isNewFile: true,
        creatorId,
        userRoles,
      });
    }

    const isSelected = lesson.content_type === kind;
    const now = new Date();
    const result = await database.transaction().execute(async (trx) => {
      // Only a text save counts as a save of the details: a file alone does
      // not, so attaching one never makes an open editor's copy older.
      const detailsVersion =
        payload.body !== undefined
          ? await bumpLessonDetails(
              trx,
              courseId,
              lessonId,
              payload.expectedDetailsVersion,
            )
          : lesson.details_version;
      await assertLessonUnchanged(trx, lesson);
      // The selected kind's file attached before kinds existed becomes its
      // kind's content, so the editor lists it beside the one set here.
      if (
        !isSelected &&
        lesson.content_type !== "quiz" &&
        lesson.content_media_id &&
        !(await findLessonContent(trx, lessonId, lesson.content_type))
      ) {
        await saveLessonContent(trx, {
          lessonId,
          contentType: lesson.content_type,
          mediaId: lesson.content_media_id,
          now,
        });
      }
      const existing = await findLessonContent(trx, lessonId, kind);
      // A reading lesson from before kinds kept its text in its
      // description. Written here, the text moves to the document, so the
      // description no longer repeats it.
      const movesLegacyReading =
        kind === "document" &&
        payload.body !== undefined &&
        !existing?.body &&
        isSelected &&
        !lesson.content_media_id &&
        Boolean(lesson.description?.trim());
      // A selected kind's file held only on the lesson (attached before
      // kinds existed) is the kind's file until replaced.
      const saved = await saveLessonContent(trx, {
        lessonId,
        contentType: kind,
        mediaId:
          payload.mediaId !== undefined
            ? payload.mediaId
            : existing
              ? undefined
              : isSelected
                ? lesson.content_media_id
                : undefined,
        body: payload.body,
        now,
      });
      const mediaId = saved?.media_id ?? null;
      const pointerChanges = isSelected && mediaId !== lesson.content_media_id;
      if (pointerChanges || movesLegacyReading) {
        await curriculumRepo.updateLesson(trx, lessonId, courseId, {
          ...(pointerChanges ? { content_media_id: mediaId } : {}),
          ...(movesLegacyReading ? { description: null } : {}),
          updated_at: now,
        });
      }
      if (
        pointerChanges &&
        givesLessonItsFirstMedia(lesson.content_media_id, mediaId)
      ) {
        await lessonProgressResetService.clearLessonProgress(trx, lessonId);
      }
      return { mediaId, pointerChanges, movesLegacyReading, detailsVersion };
    });

    let accepted = false;
    if (kind === "video" && result.mediaId && payload.mediaId) {
      const job = await mediaService.queueTranscodeJob(
        result.mediaId,
        creatorId,
        logger,
        userRoles,
      );
      accepted = Boolean(job?.should202);
    }
    if (kind === "video" && result.pointerChanges) {
      await syncLessonChapters(
        lessonId,
        lesson.description,
        result.mediaId,
        logger,
      );
    }

    const contents = await getLessonContents({
      id: lesson.id,
      content_type: lesson.content_type,
      content_media_id: result.pointerChanges
        ? result.mediaId
        : lesson.content_media_id,
      details_version: result.detailsVersion,
    });
    return { ...contents, accepted };
  }

  async function deleteCourseLesson(
    courseId: string,
    lessonId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "lesson.delete",
    );

    const lesson = await curriculumRepo.findLessonById(
      database,
      lessonId,
      courseId,
    );
    if (!lesson) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }

    await database.transaction().execute(async (trx) => {
      const now = new Date();
      // As with a section: a lesson already deleted keeps its time.
      if (
        !(await curriculumRepo.softDeleteLesson(trx, lessonId, courseId, now))
      )
        return;
      await curriculumRepo.softDeleteResourcesByLessonId(trx, lessonId, now);
    });
    // An unfinished YouTube import into the lesson has nowhere to go now.
    // The lesson is already deleted, so a failure here does not undo that.
    await cancelLessonYoutubeImports(database, services, lessonId).catch(
      () => undefined,
    );

    return { success: true };
  }

  /**
   * Brings a deleted lesson back with the resources deleted together with it,
   * not ones removed before. Refused while its section is deleted. A lesson
   * that is not deleted is left as it is. A YouTube import cancelled by the
   * delete stays cancelled.
   */
  async function restoreCourseLesson(
    courseId: string,
    lessonId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ): Promise<RestoreResult> {
    await getCourseForRestore(
      database,
      courseId,
      creatorId,
      userRoles,
      "lesson.delete",
    );

    await database.transaction().execute(async (trx) => {
      const lesson = await curriculumRepo.findLessonIncludingDeleted(
        trx,
        lessonId,
        courseId,
      );
      if (!lesson) {
        throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
      }
      if (!lesson.deleted_at) return;

      // Course, then section: held until this commits, so a delete of either
      // that is in flight is waited for and then seen.
      await requireLiveCourse(trx, courseId);
      if (
        !(await curriculumRepo.lockLiveSection(
          trx,
          lesson.section_id,
          courseId,
        ))
      ) {
        throw new AppError(
          409,
          RESTORE_REFUSALS.parentDeleted,
          "This lesson's section was deleted, so the lesson cannot be restored.",
        );
      }

      // The lesson itself last, under its lock: the delete time it shows is
      // the current one, so the resources restored with it match.
      const current = await curriculumRepo.findLessonIncludingDeleted(
        trx,
        lessonId,
        courseId,
        true,
      );
      const deletedAt = current?.deleted_at;
      if (!deletedAt) return;
      await curriculumRepo.restoreLesson(trx, lessonId, courseId, new Date());
      await curriculumRepo.restoreResourcesDeletedAt(
        trx,
        [lessonId],
        deletedAt,
      );
    });

    return { success: true };
  }

  async function reorderSectionLessons(
    courseId: string,
    sectionId: string,
    creatorId: string,
    orderedLessonIds: string[],
    version: number,
    userRoles?: readonly string[],
  ) {
    const course = await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "lesson.reorder",
    );
    if (course.version !== version) {
      throw new AppError(
        409,
        "OPTIMISTIC_LOCK_CONFLICT",
        "Course state is out of sync. Please reload.",
      );
    }

    const section = await curriculumRepo.findSectionById(
      database,
      sectionId,
      courseId,
    );
    if (!section) {
      throw new AppError(404, "SECTION_NOT_FOUND", "Section not found.");
    }

    // The list holds every lesson of the section, in its new order. A lesson
    // of another section of this course may be in it too: that lesson moves
    // into this section, and the section it left closes the gap.
    const currentLessons = await curriculumRepo.findLessonsBySection(
      database,
      sectionId,
    );
    const currentLessonIds = new Set(currentLessons.map((l) => l.id));
    const incomingIds = orderedLessonIds.filter(
      (id) => !currentLessonIds.has(id),
    );
    const incomingLessons = await curriculumRepo.findCourseLessonSections(
      database,
      courseId,
      incomingIds,
    );
    if (
      new Set(orderedLessonIds).size !== orderedLessonIds.length ||
      !currentLessons.every((lesson) => orderedLessonIds.includes(lesson.id)) ||
      incomingLessons.length !== incomingIds.length
    ) {
      throw new AppError(
        400,
        "INVALID_LESSON_LIST",
        "Ordered lesson IDs list does not match this section's lessons.",
      );
    }
    const leftSectionIds = [
      ...new Set(incomingLessons.map((lesson) => lesson.section_id)),
    ];

    await database.transaction().execute(async (trx) => {
      const now = new Date();
      const updateResult = await courseRepo.updateCourse(
        trx,
        courseId,
        version,
        {
          version: version + 1,
          updated_at: now,
        },
      );
      assertOptimisticUpdate(updateResult);

      for (let i = 0; i < orderedLessonIds.length; i++) {
        await curriculumRepo.moveLessonToSection(
          trx,
          orderedLessonIds[i]!,
          courseId,
          sectionId,
          i,
          now,
        );
      }

      for (const leftSectionId of leftSectionIds) {
        const remaining = await curriculumRepo.findLessonsBySection(
          trx,
          leftSectionId,
        );
        for (let i = 0; i < remaining.length; i++) {
          if (remaining[i]!.position === i) continue;
          await curriculumRepo.updateLessonPosition(
            trx,
            remaining[i]!.id,
            leftSectionId,
            i,
            now,
          );
        }
      }
    });

    return { success: true };
  }

  // --- Resources ---

  async function addLessonResource(
    courseId: string,
    lessonId: string,
    creatorId: string,
    payload: CreateLessonResourceRequest,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    const lesson = await curriculumRepo.findLessonById(
      database,
      lessonId,
      courseId,
    );
    if (!lesson) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }

    const media = await mediaService.getMediaAsset(
      payload.mediaAssetId,
      creatorId,
      userRoles,
    );
    if (!media) {
      throw new AppError(400, "INVALID_MEDIA", "Media asset not found.");
    }
    if (media.status === "uploading") {
      throw new AppError(
        409,
        "MEDIA_NOT_READY",
        "Media upload is still in progress.",
      );
    }
    if (media.status === "failed") {
      throw new AppError(
        409,
        "MEDIA_NOT_READY",
        "Media asset is not available.",
      );
    }

    const maxPos = await curriculumRepo.findMaxResourcePosition(
      database,
      lessonId,
    );
    const position = (maxPos?.max ?? -1) + 1;
    const resourceId = crypto.randomUUID();
    const now = new Date();

    await curriculumRepo.insertResource(database, {
      id: resourceId,
      lesson_id: lessonId,
      media_asset_id: payload.mediaAssetId,
      title: payload.title,
      description: payload.description ?? null,
      position,
      created_at: now,
    });

    return {
      id: resourceId,
      mediaAssetId: payload.mediaAssetId,
      title: payload.title,
      mediaAsset: {
        originalFilename: media.original_filename,
        mimeType: media.mime_type,
        sizeBytes: Number(media.size_bytes),
        status: media.status,
      },
    };
  }

  async function removeLessonResource(
    courseId: string,
    resourceId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    const resource = await curriculumRepo.findResourceById(
      database,
      resourceId,
      courseId,
    );
    if (!resource) {
      throw new AppError(404, "RESOURCE_NOT_FOUND", "Resource not found.");
    }

    await curriculumRepo.softDeleteResource(
      database,
      resourceId,
      resource.lesson_id,
      new Date(),
    );
    return { success: true };
  }

  /**
   * Brings a removed resource back. Refused while its lesson is deleted. A
   * resource that is not removed is left as it is.
   */
  async function restoreLessonResource(
    courseId: string,
    resourceId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ): Promise<RestoreResult> {
    await getCourseForRestore(
      database,
      courseId,
      creatorId,
      userRoles,
      "course.curriculum.update",
    );

    await database.transaction().execute(async (trx) => {
      const resource = await curriculumRepo.findResourceIncludingDeleted(
        trx,
        resourceId,
        courseId,
      );
      if (!resource) {
        throw new AppError(404, "RESOURCE_NOT_FOUND", "Resource not found.");
      }
      if (!resource.deleted_at) return;
      // Course, then lesson: held until this commits (see the lesson restore).
      await requireLiveCourse(trx, courseId);
      if (
        !(await curriculumRepo.lockLiveLesson(
          trx,
          resource.lesson_id,
          courseId,
        ))
      ) {
        throw new AppError(
          409,
          RESTORE_REFUSALS.parentDeleted,
          "This resource's lesson was deleted, so the resource cannot be restored.",
        );
      }
      await curriculumRepo.restoreResource(trx, resourceId);
    });
    return { success: true };
  }

  // --- Curriculum Read/Query Methods ---

  async function findSectionsByCourseId(courseId: string) {
    return await curriculumRepo.findSectionsByCourseId(database, courseId);
  }

  async function findLessonsByCourseId(courseId: string) {
    return await curriculumRepo.findLessonsByCourseId(database, courseId);
  }

  async function listResourcesByCourseId(courseId: string) {
    return await curriculumRepo.listResourcesByCourseId(database, courseId);
  }

  /**
   * Live lessons of live sections in learner order (section, lesson, id),
   * with only what a lesson list shows.
   */
  async function listOrderedLessonsByCourseId(courseId: string) {
    return await curriculumRepo.listOrderedLessonsByCourseId(
      database,
      courseId,
    );
  }

  async function findLessonById(
    lessonId: string,
    courseId: string,
    executor: DatabaseExecutor = database,
  ) {
    return await curriculumRepo.findLessonById(executor, lessonId, courseId);
  }

  /**
   * Attaches a video that finished processing in the background (a YouTube
   * import) to the lesson it was made for. The author was authorized when
   * the import started; this only checks the lesson still holds the video it
   * had then, so an edit made meanwhile wins. Learners' progress is cleared
   * when this gives the lesson its first video, as `updateCourseLesson` does.
   * Chapters are left to the caller, which syncs them for the media.
   */
  async function attachProcessedLessonVideo(input: {
    courseId: string;
    lessonId: string;
    expectedMediaId: string | null;
    mediaId: string;
  }): Promise<boolean> {
    const attached = await database.transaction().execute(async (trx) => {
      // The editor may have attached it already (it attaches a lesson's
      // first video when it is closed during processing).
      const current = await curriculumRepo.findLessonById(
        trx,
        input.lessonId,
        input.courseId,
      );
      if (current?.content_media_id === input.mediaId) return true;
      const now = new Date();
      const attached = await curriculumRepo.swapLessonMediaIfUnchanged(
        trx,
        input.lessonId,
        input.courseId,
        input.expectedMediaId,
        input.mediaId,
        now,
      );
      // The lesson's video is its video kind's content, also when the
      // creator has since selected another kind: it waits there for them.
      const videoContent = current
        ? await findLessonContent(trx, input.lessonId, "video")
        : undefined;
      const videoKindUnchanged =
        (videoContent?.media_id ?? null) === input.expectedMediaId ||
        (current?.content_type === "video" &&
          current.content_media_id === input.expectedMediaId) ||
        // Another kind is shown and the video kind is empty: the import
        // was for it (its expected media named the shown kind's file).
        (current !== undefined &&
          current.content_type !== "video" &&
          !videoContent?.media_id);
      if (current && (attached || videoKindUnchanged)) {
        await saveLessonContent(trx, {
          lessonId: input.lessonId,
          contentType: "video",
          mediaId: input.mediaId,
          now,
        });
      }
      if (
        attached &&
        givesLessonItsFirstMedia(input.expectedMediaId, input.mediaId)
      ) {
        await lessonProgressResetService.clearLessonProgress(
          trx,
          input.lessonId,
        );
      }
      return attached;
    });
    // The lesson's video changed outside a request to the course: its
    // cached content is cleared in every process.
    if (attached) invalidateCache([cacheTags.course(input.courseId)]);
    return attached;
  }

  /**
   * A live lesson of a live section: its description, publish state and
   * whether it is a preview.
   */
  async function findLiveLessonDescription(lessonId: string, courseId: string) {
    return await curriculumRepo.findLiveLessonDescription(
      database,
      lessonId,
      courseId,
    );
  }

  return {
    getCourseAndVerifyOwner,
    createCourseSection,
    updateCourseSection,
    deleteCourseSection,
    restoreCourseSection,
    reorderCourseSections,
    createCourseLesson,
    updateCourseLesson,
    setLessonContent,
    getLessonContentLink,
    getLessonContents,
    listLessonContents: (lessonIds: readonly string[]) =>
      listLessonContents(database, lessonIds),
    deleteCourseLesson,
    restoreCourseLesson,
    reorderSectionLessons,
    addLessonResource,
    removeLessonResource,
    restoreLessonResource,
    findSectionsByCourseId,
    findLessonsByCourseId,
    listResourcesByCourseId,
    listOrderedLessonsByCourseId,
    findLessonById,
    findLiveLessonDescription,
    attachProcessedLessonVideo,
  };
}

export type CurriculumService = ReturnType<typeof createCurriculumService>;
