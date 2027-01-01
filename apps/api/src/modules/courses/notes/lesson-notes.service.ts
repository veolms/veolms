import { cacheTags, invalidateCache } from "@veolms/api-core";
import {
  isLessonContentMimeType,
  LESSON_NOTE_MAX_BYTES,
  RESTORE_REFUSALS,
  type ImportNotionImageRequest,
  type ImportNotionImageResponse,
  type LearnerLessonNote,
  type LessonMediaLinkResponse,
  type LessonNoteDoc,
  type LessonNoteDraftResponse,
  type NoteLinkOptions,
  type NoteLinkProblem,
  type NoteLinks,
  type ValidationIssue,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import {
  checkNoteDoc,
  LESSON_NOTE_MAX_DEPTH,
  noteLinkRefs,
  noteMediaIds,
  notePlainText,
  type NoteLinkRef,
} from "@veolms/lesson-notes";
import type { Kysely } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import { cleanNoteDocSvgs } from "../../../lib/note-svg-clean.ts";
import { getAcademyId } from "../../auth/index.ts";
import {
  listNoteLabs,
  noteLabDetails,
  noteLabProblem,
} from "../../coding-practice/learner/learner.service.ts";
import type { AppServices } from "../../../services/index.ts";
import { createMediaService, inlineLinkOptions } from "../../media/index.ts";
import {
  listNoteQuizOptions,
  noteQuizLinks,
  noteQuizProblem,
} from "../../quizzes/index.ts";
import type { CurriculumService } from "../curriculum/curriculum.service.ts";
import {
  getCourseAndVerifyOwner,
  getCourseForRestore,
} from "../shared/courses.utils.ts";
import { importNotionImage } from "./lesson-notes.image-import.ts";
import * as notesRepo from "./lesson-notes.repository.ts";

/** How long a learner's address of a note's picture works. */
const NOTE_MEDIA_LINK_SECONDS = 15 * 60;

/** More pictures than any note needs; each one is checked on save. */
const MAX_NOTE_MEDIA = 500;

export interface LessonNotesServiceOptions {
  database: Kysely<Database>;
  services: AppServices;
  /** Finds a live lesson of a course (the curriculum feature owns lessons). */
  lessons: Pick<CurriculumService, "findLessonById">;
  /** Replaced in tests; the network otherwise. */
  fetch?: typeof fetch;
}

type NoteRow = NonNullable<Awaited<ReturnType<typeof notesRepo.findNote>>>;

function presentDraft(row: NoteRow): LessonNoteDraftResponse {
  return {
    status: row.status,
    doc: row.doc,
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

function notesInvalid(message: string, issues?: ValidationIssue[]) {
  return new AppError(400, "NOTES_INVALID", message, issues);
}

/**
 * A document from the client, checked in an order a hostile one cannot
 * exploit: nesting first (the schema, `JSON.stringify` and the size count
 * all recurse), then size, then the strict schema. The schema refuses
 * unknown blocks and marks, unsafe links, embeds off the list, SVG that is
 * not SVG, and pictures still waiting to be fetched (`pending:` ids).
 */
export function parseNoteDoc(input: unknown): LessonNoteDoc {
  const check = checkNoteDoc(input, LESSON_NOTE_MAX_BYTES);
  if (check.ok) {
    // SVG pictures lose script, handlers and outside links before saving.
    const doc = cleanNoteDocSvgs(check.doc);
    if (doc) return doc;
    throw notesInvalid(
      "A picture in these notes is not an SVG that can be read.",
    );
  }
  switch (check.problem) {
    case "too-deep":
      throw notesInvalid(
        `Notes can nest blocks up to ${LESSON_NOTE_MAX_DEPTH} levels deep.`,
      );
    case "missing":
      throw notesInvalid("The notes are missing.");
    case "too-large":
      throw new AppError(
        413,
        "NOTES_TOO_LARGE",
        "Notes can be up to 1.5 MB. Split them across lessons, or use fewer pictures drawn as SVG.",
      );
    case "invalid":
      throw notesInvalid(
        "These notes cannot be saved as they are.",
        check.issues,
      );
  }
}

/**
 * Lesson notes: the owner's draft, publishing it, and the copy learners
 * read. Owner methods check the course may be managed with
 * `lesson.content.update` and the lesson is the course's. Learner reads
 * are gated by the course service (`findReadableLesson`), which calls
 * `findPublishedNote` and `publishedMediaLink` only once the viewer may
 * open the lesson.
 */
export function createLessonNotesService({
  database,
  services,
  lessons,
  fetch: fetchImpl = globalThis.fetch,
}: LessonNotesServiceOptions) {
  const mediaService = createMediaService({ database, services });

  async function ownedLesson(
    courseId: string,
    lessonId: string,
    userId: string,
    userRoles: readonly string[] | undefined,
  ) {
    await getCourseAndVerifyOwner(
      database,
      courseId,
      userId,
      userRoles,
      "lesson.content.update",
    );
    const lesson = await lessons.findLessonById(lessonId, courseId);
    if (!lesson) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }
    return lesson;
  }

  /**
   * Every picture in the document is an image, uploaded and of a type
   * learners can open, read through `executor` (the save's or publish's
   * transaction). A picture new to the lesson's notes must also be one the
   * saver may use (theirs, or anyone's for whoever manages every course's
   * media); one the notes already hold is not asked about again, since
   * another editor may have added it, but must still exist. `saver` null
   * (publish) checks only that every picture still exists and is usable.
   */
  async function assertNoteMedia(
    executor: Kysely<Database>,
    doc: LessonNoteDoc,
    existing: NoteRow | undefined,
    saver: { userId: string; userRoles: readonly string[] | undefined } | null,
  ) {
    const ids = noteMediaIds(doc);
    if (ids.length > MAX_NOTE_MEDIA) {
      throw notesInvalid(`Notes can hold up to ${MAX_NOTE_MEDIA} pictures.`);
    }
    const known = new Set([
      ...(existing ? noteMediaIds(existing.doc) : []),
      ...(existing?.published_doc ? noteMediaIds(existing.published_doc) : []),
    ]);
    const media = createMediaService({ database: executor, services });
    for (const id of ids) {
      const asset =
        saver && !known.has(id)
          ? await media.getMediaAsset(id, saver.userId, saver.userRoles)
          : await media.getMediaAsset(id);
      if (
        !asset ||
        asset.type !== "image" ||
        (asset.status !== "uploaded" && asset.status !== "ready") ||
        !isLessonContentMimeType("image", asset.mime_type)
      ) {
        throw new AppError(
          400,
          "INVALID_MEDIA",
          saver
            ? "A picture in these notes is not one of your uploaded images."
            : "A picture in these notes no longer exists. Save the notes again without it.",
        );
      }
    }
  }

  async function getDraft(
    courseId: string,
    lessonId: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<LessonNoteDraftResponse> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    const row = await notesRepo.findNote(database, lessonId);
    if (!row) {
      throw new AppError(
        404,
        "NOTES_NOT_FOUND",
        "This lesson has no notes yet.",
      );
    }
    return presentDraft(row);
  }

  /**
   * Saves the draft. With `expectedUpdatedAt`, a draft saved since (in
   * another tab) is not overwritten: 409 `NOTES_CHANGED`; `null` says the
   * saver saw no notes, so any notes now there were saved since. Learners keep
   * reading the published copy until `publish`.
   */
  async function saveDraft(
    courseId: string,
    lessonId: string,
    body: { doc: unknown; expectedUpdatedAt?: string | null },
    userId: string,
    userRoles?: readonly string[],
  ): Promise<LessonNoteDraftResponse> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    const doc = parseNoteDoc(body.doc);
    const plainText = notePlainText(doc);
    const changed = () =>
      new AppError(
        409,
        "NOTES_CHANGED",
        "These notes were changed somewhere else. Reload them before saving.",
      );

    return await database.transaction().execute(async (trx) => {
      const existing = await notesRepo.findNoteForUpdate(trx, lessonId);
      const expected = body.expectedUpdatedAt;
      if (
        expected === null
          ? existing
          : expected !== undefined &&
            (!existing ||
              existing.updated_at.getTime() !== Date.parse(expected))
      ) {
        throw changed();
      }
      await assertNoteMedia(trx, doc, existing, { userId, userRoles });

      // Milliseconds, as the client is told: `expectedUpdatedAt` compares.
      let updatedAt = new Date();
      if (existing && updatedAt.getTime() <= existing.updated_at.getTime()) {
        updatedAt = new Date(existing.updated_at.getTime() + 1);
      }
      const values = { lessonId, doc, plainText, updatedBy: userId, updatedAt };
      if (existing) {
        await notesRepo.updateDraft(trx, values);
      } else if (!(await notesRepo.insertDraft(trx, values))) {
        throw changed();
      }
      const row = await notesRepo.findNote(trx, lessonId);
      return presentDraft(row!);
    });
  }

  async function requireAcademyId() {
    const id = await getAcademyId(database);
    if (!id) {
      throw new AppError(
        503,
        "ACADEMY_NOT_CONFIGURED",
        "The academy is not configured.",
      );
    }
    return id;
  }

  /**
   * Every quiz and lab the note links to must be usable now, and linked
   * once. One issue per broken block, at the block's path.
   */
  async function assertNoteLinks(
    db: Kysely<Database>,
    doc: LessonNoteDoc,
    lessonId: string,
  ) {
    const seen = new Set<string>();
    const issues: ValidationIssue[] = [];
    for (const ref of noteLinkRefs(doc)) {
      const key = `${ref.kind}:${ref.id}`;
      let problem: NoteLinkProblem | null;
      if (seen.has(key)) {
        problem = "duplicate";
      } else {
        problem =
          ref.kind === "quiz"
            ? await noteQuizProblem(db, ref.id)
            : await noteLabProblem(db, ref.id, lessonId);
      }
      seen.add(key);
      if (problem) issues.push({ path: ref.path, message: problem });
    }
    if (issues.length > 0) {
      throw new AppError(
        400,
        "NOTE_LINK_INVALID",
        "Some quizzes or labs in these notes cannot be shown to learners.",
        issues,
      );
    }
  }

  /** Learners' copy becomes the draft. Clears the course's cached content. */
  async function publish(
    courseId: string,
    lessonId: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<LessonNoteDraftResponse> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    const row = await database.transaction().execute(async (trx) => {
      const existing = await notesRepo.findNoteForUpdate(trx, lessonId);
      if (!existing) {
        throw new AppError(
          404,
          "NOTES_NOT_FOUND",
          "This lesson has no notes yet.",
        );
      }
      // Checked again: the draft was saved under the rules of its day.
      const doc = parseNoteDoc(existing.doc);
      // A picture deleted since the save must not be published as a dead id.
      await assertNoteMedia(trx, doc, existing, null);
      await assertNoteLinks(trx, doc, lessonId);
      await notesRepo.publishNote(trx, {
        lessonId,
        doc,
        publishedAt: new Date(),
      });
      return await notesRepo.findNote(trx, lessonId);
    });
    invalidateCache([cacheTags.course(courseId)]);
    return presentDraft(row!);
  }

  /** What the editor's pickers offer: usable quizzes and this lesson's labs. */
  async function linkOptions(
    courseId: string,
    lessonId: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<NoteLinkOptions> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    return {
      quizzes: await listNoteQuizOptions(database, await requireAcademyId()),
      labs: await listNoteLabs(database, lessonId, userId),
    };
  }

  /** The editor's cards for the ids in the draft, each with its problem. */
  async function links(
    courseId: string,
    lessonId: string,
    ids: { quizIds: readonly string[]; assignmentIds: readonly string[] },
    userId: string,
    userRoles?: readonly string[],
  ): Promise<NoteLinks> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    const details = await noteLabDetails(database, lessonId, ids.assignmentIds);
    const seen = new Set<string>();
    const labs: NoteLinks["labs"] = [];
    for (const assignmentId of ids.assignmentIds) {
      const duplicate = seen.has(assignmentId);
      seen.add(assignmentId);
      const found = details.get(assignmentId);
      labs.push({
        assignmentId,
        title: found?.title ?? null,
        kind: found?.kind ?? null,
        ...(found ? { noteOnly: found.noteOnly } : {}),
        problem: duplicate
          ? "duplicate"
          : await noteLabProblem(database, assignmentId, lessonId),
      });
    }
    return {
      quizzes: await noteQuizLinks(
        database,
        { id: userId, roles: userRoles ?? [] },
        await requireAcademyId(),
        ids.quizIds,
      ),
      labs,
    };
  }

  /**
   * Removes the notes, draft and published copy, so Restore can bring them
   * back. `deletedAt` is when (null when there were none).
   */
  async function deleteNotes(
    courseId: string,
    lessonId: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<{ success: true; deletedAt: string | null }> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    const { deletedAt, wasPublished } = await notesRepo.deleteNote(
      database,
      lessonId,
      new Date(),
    );
    if (wasPublished) invalidateCache([cacheTags.course(courseId)]);
    return { success: true, deletedAt: deletedAt?.toISOString() ?? null };
  }

  /**
   * Brings back the notes removed at `deletedAt`. Notes written since are
   * new notes: they are not restored over (409 `CHANGED_SINCE`).
   */
  async function restoreNotes(
    courseId: string,
    lessonId: string,
    deletedAt: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<{ success: true }> {
    await getCourseForRestore(
      database,
      courseId,
      userId,
      userRoles,
      "lesson.content.update",
    );
    const parent = await database
      .selectFrom("course_lessons as lesson")
      .innerJoin(
        "course_sections as section",
        "section.id",
        "lesson.section_id",
      )
      .select([
        "lesson.deleted_at as lessonDeletedAt",
        "section.deleted_at as sectionDeletedAt",
      ])
      .where("lesson.id", "=", lessonId)
      .where("lesson.course_id", "=", courseId)
      .executeTakeFirst();
    if (!parent) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }
    if (parent.lessonDeletedAt || parent.sectionDeletedAt) {
      throw new AppError(
        409,
        RESTORE_REFUSALS.parentDeleted,
        "This lesson was deleted, so its notes cannot be restored.",
      );
    }
    const restored = await notesRepo.restoreNote(
      database,
      lessonId,
      new Date(deletedAt),
    );
    if (!restored) {
      const row = await notesRepo.findRemovedNote(database, lessonId);
      if (!row) {
        throw new AppError(
          404,
          "NOTES_NOT_FOUND",
          "This lesson has no notes to restore.",
        );
      }
      throw new AppError(
        409,
        RESTORE_REFUSALS.changedSince,
        "These notes were changed since they were removed.",
      );
    }
    if (restored.wasPublished) invalidateCache([cacheTags.course(courseId)]);
    return { success: true };
  }

  /**
   * Fetches a picture from Notion for a paste: SVG as text, any other
   * picture stored as the owner's protected media.
   */
  async function importImage(
    courseId: string,
    lessonId: string,
    request: ImportNotionImageRequest,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<ImportNotionImageResponse> {
    await ownedLesson(courseId, lessonId, userId, userRoles);
    return await importNotionImage(request, {
      fetch: fetchImpl,
      storeImage: (image) => mediaService.storeImageBytes(userId, image),
    });
  }

  /** The published copy, for a viewer the caller has let open the lesson. */
  async function findPublishedNote(
    lessonId: string,
  ): Promise<LearnerLessonNote | null> {
    const row = await notesRepo.findPublishedNote(database, lessonId);
    if (!row?.published_doc || !row.published_at) return null;
    return {
      doc: row.published_doc,
      publishedAt: row.published_at.toISOString(),
    };
  }

  /** The quizzes and labs the published notes link to; none without notes. */
  async function publishedLinkRefs(lessonId: string): Promise<NoteLinkRef[]> {
    const row = await notesRepo.findPublishedNote(database, lessonId);
    return row?.published_doc ? noteLinkRefs(row.published_doc) : [];
  }

  /**
   * A short-lived address of a picture the lesson's published notes show,
   * for a viewer the caller has let open the lesson. Any other id, a
   * draft's picture included, is not found.
   */
  async function publishedMediaLink(
    lessonId: string,
    mediaId: string,
  ): Promise<LessonMediaLinkResponse> {
    const notFound = () =>
      new AppError(
        404,
        "NOTE_MEDIA_NOT_FOUND",
        "These notes have no such picture.",
      );
    const note = await findPublishedNote(lessonId);
    if (!note || !noteMediaIds(note.doc).includes(mediaId)) throw notFound();
    const media = await mediaService.getMediaAsset(mediaId);
    if (
      !media ||
      media.type !== "image" ||
      (media.status !== "uploaded" && media.status !== "ready")
    ) {
      throw notFound();
    }
    const url = await services.storage.getPresignedGetUrl(
      media.storage_key,
      NOTE_MEDIA_LINK_SECONDS,
      inlineLinkOptions(media.mime_type),
    );
    return {
      url,
      mimeType: media.mime_type,
      expiresAt: new Date(
        Date.now() + NOTE_MEDIA_LINK_SECONDS * 1000,
      ).toISOString(),
    };
  }

  /** Of these lessons, the ones with published notes (`hasNotes`). */
  async function listLessonIdsWithPublishedNotes(lessonIds: readonly string[]) {
    return await notesRepo.listLessonIdsWithPublishedNotes(database, lessonIds);
  }

  return {
    getDraft,
    saveDraft,
    publish,
    linkOptions,
    links,
    deleteNotes,
    restoreNotes,
    importImage,
    findPublishedNote,
    publishedLinkRefs,
    publishedMediaLink,
    listLessonIdsWithPublishedNotes,
  };
}

export type LessonNotesService = ReturnType<typeof createLessonNotesService>;
