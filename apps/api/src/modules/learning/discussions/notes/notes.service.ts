import crypto from "node:crypto";
import { createOnce } from "../shared/create-once.ts";
import { Readable } from "node:stream";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Transaction } from "kysely";
import type {
  CourseNotesOverviewResponse,
  ImportLearnerNoteImageRequest,
  ImportLearnerNoteImageResponse,
  LearningNote,
  LearningNotesListResponse,
  LearningThreadAttachmentSummary,
  LessonNoteDoc,
  LessonNotesOverviewItem,
  ListLearningNotesQuery,
  UpdateLearningNoteRequest,
} from "@veolms/contracts";
import { LEARNING_NOTE_MAX_ATTACHMENTS } from "@veolms/contracts";
import { noteMediaIds } from "@veolms/lesson-notes";
import type { S3StorageService } from "@veolms/storage";
import { httpError } from "../../../../lib/errors.ts";
import { hasAcademyPermission } from "../../../authorization/index.ts";
import {
  decodeDiscussionCursor,
  encodeDiscussionCursor,
  extractPlainText,
  resolveAcademyId,
  takePage,
  toDate,
} from "../shared/discussion.utils.ts";
import {
  createDiscussionAccess,
  type DiscussionActor,
} from "../shared/discussion.access.ts";
import {
  createDiscussionOutbox,
  syncMentionsAndNotify,
  withWriteTransaction,
} from "../shared/discussion.mentions.ts";
import { getAttachmentDimensionFields } from "../shared/discussion-attachment-metadata.ts";
import { getCdnDeliveryUrl } from "../../../../services/cdn-delivery.ts";
import { createDiscussionRepository } from "../shared/discussion.repository.ts";
import type { AttachmentsService } from "../attachments/attachments.service.ts";
import type {
  NoteAttachmentRow,
  NoteRow,
  NotesRepository,
} from "./notes.repository.ts";
import {
  noteDocColumns,
  noteEmptyError,
  parseLearnerNoteDoc,
} from "./note-doc.ts";
import { importLearnerNoteImage } from "./notes.image-import.ts";

type NoteAttachmentItem = NoteAttachmentRow;

/**
 * A new note: Markdown `content`, or a `doc` written in the notes editor
 * (the route lets exactly one through). `doc` is as the client sent it;
 * the service checks it.
 */
export interface CreateNoteInput {
  id?: string;
  userId: string;
  roles: readonly string[];
  courseId: string;
  lessonId: string;
  title?: string;
  content?: string;
  doc?: unknown;
  timestampSeconds?: number | null;
  visibility?: "public" | "unlisted" | "private";
  tags?: string[];
  attachmentIds?: string[];
}

/** A note's change; `doc` is as the client sent it, checked by the service. */
export type UpdateNoteInput = Omit<UpdateLearningNoteRequest, "doc"> & {
  doc?: unknown;
};

/** A note written in the notes editor: its document and what is kept beside it. */
function writtenDoc(input: unknown): {
  doc: LessonNoteDoc;
  content: string;
  plainText: string;
  pictureIds: string[];
} {
  const doc = parseLearnerNoteDoc(input);
  return { doc, ...noteDocColumns(doc) };
}

const OTHER_VERSION =
  "The other version of a note that was changed in two places:";

/** What a kept version is stored as: it says itself what it is. */
function asOtherVersion(version: {
  doc: LessonNoteDoc | null;
  content: string;
}): { doc: LessonNoteDoc | null; content: string; plainText: string } {
  if (version.doc) {
    const doc: LessonNoteDoc = {
      ...version.doc,
      blocks: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: OTHER_VERSION, marks: [{ type: "italic" }] },
          ],
        },
        ...version.doc.blocks,
      ],
    };
    const { content, plainText } = noteDocColumns(doc);
    return { doc, content, plainText };
  }
  const content = `*${OTHER_VERSION}*\n\n${version.content}`;
  return { doc: null, content, plainText: extractPlainText(content) };
}

/** A note written in Markdown, stored as it always was. */
function writtenMarkdown(content: string | undefined): {
  doc: null;
  content: string;
  plainText: string;
} {
  // The route lets no note through without content or a document.
  if (content === undefined) throw noteEmptyError();
  return { doc: null, content, plainText: extractPlainText(content) };
}

// Links caller-owned, ready attachments to a note in two batched queries
// (one lookup + one update) instead of one round trip per attachment id.
// An attachment that already belongs to a thread, reply or note stays there:
// linking it again would silently take it away from that post.
async function linkOwnedAttachments(
  notesRepo: NotesRepository,
  trx: Transaction<Database>,
  attachmentIds: string[],
  ownerId: string,
  noteId: string,
): Promise<void> {
  if (attachmentIds.length === 0) return;

  const attachments = await notesRepo.listAttachmentLinkCandidates(
    trx,
    attachmentIds,
  );

  const validIds = attachments
    .filter(
      (a) =>
        a.owner_id === ownerId && a.status === "ready" && a.target_id === null,
    )
    .map((a) => a.id);

  if (validIds.length === 0) return;

  await notesRepo.linkAttachmentsToNote(trx, validIds, noteId);
}

const NOTE_PICTURE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
];

function tooManyPicturesError() {
  return httpError(
    400,
    "NOTE_TOO_MANY_PICTURES",
    `A note can hold ${LEARNING_NOTE_MAX_ATTACHMENTS} pictures and files.`,
  );
}

// Links the raster pictures a note's document names. Each must be the
// learner's own, ready, still unlinked image upload; `keepIds` (pictures the
// note already holds) are accepted as they are, whatever their status now.
// One bad picture throws, which rolls the whole write back.
async function linkNotePictures(
  notesRepo: NotesRepository,
  trx: Transaction<Database>,
  input: {
    pictureIds: readonly string[];
    keepIds: ReadonlySet<string>;
    ownerId: string;
    noteId: string;
  },
): Promise<void> {
  const newIds = [...new Set(input.pictureIds)].filter(
    (id) => !input.keepIds.has(id),
  );
  if (newIds.length === 0) return;

  const candidates = new Map(
    (await notesRepo.listAttachmentLinkCandidates(trx, newIds)).map((a) => [
      a.id,
      a,
    ]),
  );
  for (const id of newIds) {
    const a = candidates.get(id);
    if (
      !a ||
      a.owner_id !== input.ownerId ||
      a.status !== "ready" ||
      !NOTE_PICTURE_MIME_TYPES.includes(a.mime_type) ||
      a.target_id !== null
    ) {
      throw httpError(
        400,
        "NOTE_PICTURE_INVALID",
        "A picture in this note is not one you added. Paste it again.",
      );
    }
  }
  await notesRepo.linkAttachmentsToNote(trx, newIds, input.noteId);
}

export interface NotesService {
  createNote(
    db: DatabaseExecutor,
    input: CreateNoteInput,
  ): Promise<LearningNote>;

  getNote(
    db: DatabaseExecutor,
    noteId: string,
    actor: DiscussionActor,
  ): Promise<LearningNote>;

  listNotes(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    query: ListLearningNotesQuery,
  ): Promise<LearningNotesListResponse>;

  /**
   * Hydrates notes a caller has already selected and already authorised for
   * this lesson (the lesson feed). Unlike `listNotes` it does not repeat the
   * course access check, page, or count.
   */
  listNotesByIds(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    input: {
      courseId: string;
      lessonId: string;
      ids: readonly string[];
      mine?: boolean;
    },
  ): Promise<LearningNote[]>;

  getCourseNotesOverview(
    db: DatabaseExecutor,
    courseId: string,
    actor: DiscussionActor,
  ): Promise<CourseNotesOverviewResponse>;

  updateNote(
    db: DatabaseExecutor,
    noteId: string,
    actor: DiscussionActor,
    updates: UpdateNoteInput,
  ): Promise<LearningNote>;

  deleteNote(
    db: DatabaseExecutor,
    noteId: string,
    actor: DiscussionActor,
  ): Promise<void>;

  /**
   * A picture of a Notion paste into a note, for a learner who may write
   * notes in the lesson (refused before anything is fetched otherwise):
   * SVG as text, any other picture stored as the learner's upload through
   * the discussion uploads (their quota, storage space and file types).
   */
  importImage(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    input: ImportLearnerNoteImageRequest,
  ): Promise<ImportLearnerNoteImageResponse>;
}

/** What only `importImage` uses; the lesson feed's notes service has none. */
export interface NotesServiceDeps {
  attachments?: Pick<AttachmentsService, "processUpload">;
  /** Replaced in tests; the network otherwise. */
  fetch?: typeof fetch;
}

export function createNotesService(
  notesRepo: NotesRepository,
  storage?: S3StorageService,
  deps: NotesServiceDeps = {},
): NotesService {
  const courseAccess = createDiscussionAccess();
  const outbox = createDiscussionOutbox();
  const discussionRepo = createDiscussionRepository();

  /** An attachment as a note response shows it, its address signed. */
  function presentNoteAttachment(
    row: NoteAttachmentRow,
  ): LearningThreadAttachmentSummary {
    return {
      id: row.id,
      kind: row.kind,
      fileName: row.file_name,
      fileUrl: storage
        ? getCdnDeliveryUrl(storage, row.storage_key).url
        : row.file_url,
      mimeType: row.mime_type,
      fileSize: Number(row.file_size || 0),
      ...getAttachmentDimensionFields(row.metadata),
    };
  }

  /**
   * The caller may write notes in this lesson: the course exists, they take
   * part in it and may open it, it has notes turned on, and the lesson is
   * one of its live lessons.
   */
  async function assertCanWriteNoteIn(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
    lessonId: string,
  ): Promise<void> {
    const course = await discussionRepo.findCourseId(db, courseId);

    if (!course) {
      throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
    }

    await courseAccess.assertCanParticipateInCourse(db, actor, courseId);
    await courseAccess.assertCanAccessCourse(db, actor, courseId);
    await courseAccess.assertNotesEnabled(db, courseId);

    // Not under a lesson that has been removed (see threads.service.ts).
    const lesson = await discussionRepo.findActiveLessonCourseId(db, lessonId);

    if (!lesson || lesson.course_id !== courseId) {
      throw httpError(
        400,
        "INVALID_LESSON",
        "Lesson does not belong to this course",
      );
    }
  }

  function mapNoteRow(
    row: NoteRow,
    currentUserId?: string,
    attachments: NoteAttachmentItem[] = [],
    isLiked = false,
    isBookmarked = false,
  ): LearningNote {
    const isOwn = currentUserId ? row.userId === currentUserId : false;
    return {
      id: row.id,
      userId: row.userId,
      authorName: row.authorName ?? null,
      authorUsername: row.authorUsername ?? null,
      authorAvatarUrl: row.authorAvatarUrl ?? null,
      courseId: row.courseId,
      lessonId: row.lessonId,
      timestampSeconds: row.timestampSeconds ?? null,
      title: row.title ?? null,
      content: row.content,
      plainText: row.plainText,
      doc: row.doc,
      visibility: row.visibility || "private",
      tags: row.tags || [],
      likesCount: Number(row.likesCount || 0),
      repliesCount: 0,
      isLiked,
      isBookmarked,
      isOwn,
      attachments: attachments.map(presentNoteAttachment),
      createdAt:
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : String(row.createdAt),
      updatedAt:
        row.updatedAt instanceof Date
          ? row.updatedAt.toISOString()
          : String(row.updatedAt),
    };
  }

  // The viewer's likes and bookmarks plus each note's attachments, in three
  // batched reads, for every response that returns more than one note.
  async function presentNotes(
    db: DatabaseExecutor,
    userId: string,
    rows: readonly NoteRow[],
  ): Promise<LearningNote[]> {
    if (rows.length === 0) return [];

    const noteIds = rows.map((n) => n.id);
    const [likes, bookmarks, attachments] = await Promise.all([
      notesRepo.listNoteLikes(db, userId, noteIds),
      notesRepo.listNoteBookmarks(db, userId, noteIds),
      notesRepo.listReadyAttachmentsOfNotes(db, noteIds),
    ]);

    const likedNoteIds = new Set(likes.map((l) => l.target_id));
    const bookmarkedNoteIds = new Set(
      bookmarks.flatMap((b) => (b.note_id ? [b.note_id] : [])),
    );
    const attachmentsByNoteId = new Map<string, NoteAttachmentItem[]>();
    for (const att of attachments) {
      if (att.target_id) {
        const list = attachmentsByNoteId.get(att.target_id) || [];
        list.push(att);
        attachmentsByNoteId.set(att.target_id, list);
      }
    }

    return rows.map((row) =>
      mapNoteRow(
        row,
        userId,
        attachmentsByNoteId.get(row.id) || [],
        likedNoteIds.has(row.id),
        bookmarkedNoteIds.has(row.id),
      ),
    );
  }

  function assertOwnNote<T extends { userId: string } | null>(
    note: T,
    userId: string,
  ): asserts note is NonNullable<T> {
    if (!note || note.userId !== userId) {
      throw httpError(404, "NOTE_NOT_FOUND", "Learning note not found");
    }
  }

  async function createNewNote(
    db: DatabaseExecutor,
    id: string,
    input: CreateNoteInput,
  ): Promise<LearningNote> {
    const academyId = await resolveAcademyId(db);

    // Validate course and lesson hierarchy
    await assertCanWriteNoteIn(
      db,
      { userId: input.userId, roles: input.roles },
      input.courseId,
      input.lessonId,
    );

    const visibility = input.visibility ?? "private";
    // A shared note is posted to the course like a comment, so a learner
    // suspended from commenting cannot share one. Private notes are their
    // own study material and stay available.
    if (visibility !== "private") {
      await courseAccess.assertNotSuspended(
        db,
        input.userId,
        input.courseId,
        "comment",
      );
    }

    // A document is checked only once the caller may write here. Its
    // Markdown digest is the note's content, so mentions are read from it.
    const written =
      input.doc !== undefined
        ? writtenDoc(input.doc)
        : writtenMarkdown(input.content);
    const pictureIds = "pictureIds" in written ? written.pictureIds : [];
    if (
      new Set([...pictureIds, ...(input.attachmentIds ?? [])]).size >
      LEARNING_NOTE_MAX_ATTACHMENTS
    ) {
      throw tooManyPicturesError();
    }

    return withWriteTransaction(db, async (trx) => {
      await notesRepo.createNote(trx, {
        id,
        academyId,
        userId: input.userId,
        courseId: input.courseId,
        lessonId: input.lessonId,
        timestampSeconds: input.timestampSeconds ?? null,
        title: input.title || null,
        content: written.content,
        plainText: written.plainText,
        doc: written.doc,
        tags: input.tags || [],
        visibility,
      });

      await linkNotePictures(notesRepo, trx, {
        pictureIds,
        keepIds: new Set(),
        ownerId: input.userId,
        noteId: id,
      });

      if (visibility !== "private") {
        await syncMentionsAndNotify(trx, outbox, {
          sourceType: "note",
          sourceId: id,
          actorUserId: input.userId,
          content: written.content,
          courseId: input.courseId,
          lessonId: input.lessonId,
          plainText: written.plainText,
          visibility,
        });
      }

      // Link verified attachments owned by the caller
      if (input.attachmentIds && input.attachmentIds.length > 0) {
        await linkOwnedAttachments(
          notesRepo,
          trx,
          input.attachmentIds,
          input.userId,
          id,
        );
      }

      const created = await notesRepo.findNoteById(trx, id);
      if (!created) {
        throw httpError(
          500,
          "CREATE_FAILED",
          "Failed to retrieve created note",
        );
      }

      const attachments = await notesRepo.listReadyNoteAttachments(trx, id);

      return mapNoteRow(created, input.userId, attachments, false);
    });
  }

  /** Keeps the version of a note that is not shown, as a private note. */
  async function keepOtherVersion(
    trx: Transaction<Database>,
    id: string,
    note: NoteRow,
    version: { doc: LessonNoteDoc | null; content: string },
    attachmentIds: string[],
  ): Promise<void> {
    await notesRepo.createNote(trx, {
      id,
      academyId: await resolveAcademyId(trx),
      userId: note.userId,
      courseId: note.courseId,
      lessonId: note.lessonId,
      timestampSeconds: note.timestampSeconds ?? null,
      title: note.title ?? null,
      ...asOtherVersion(version),
      tags: note.tags || [],
      visibility: "private",
    });
    // shortcut: a picture both versions hold stays with the note, as an
    // upload belongs to one note; copy the upload if learners miss it.
    await linkOwnedAttachments(notesRepo, trx, attachmentIds, note.userId, id);
  }

  return {
    createNote(db, input) {
      return createOnce({
        id: input.id,
        userId: input.userId,
        find: (id) => notesRepo.findNoteById(db, id),
        present: async (row) =>
          mapNoteRow(
            row,
            input.userId,
            await notesRepo.listReadyNoteAttachments(db, row.id),
            false,
          ),
        create: (id) => createNewNote(db, id, input),
      });
    },

    async getNote(db, noteId, actor) {
      const note = await notesRepo.findNoteById(db, noteId);
      if (!note) {
        throw httpError(404, "NOTE_NOT_FOUND", "Learning note not found");
      }

      await courseAccess.assertCanAccessNote(db, actor, note);

      const [attachments, likeRow, bookmarkRow] = await Promise.all([
        notesRepo.listReadyNoteAttachments(db, noteId),
        notesRepo.findNoteLike(db, actor.userId, noteId),
        notesRepo.findNoteBookmark(db, actor.userId, noteId),
      ]);

      return mapNoteRow(
        note,
        actor.userId,
        attachments,
        Boolean(likeRow),
        Boolean(bookmarkRow),
      );
    },

    async listNotes(db, actor, query) {
      if (query.courseId) {
        await courseAccess.assertCanAccessCourse(db, actor, query.courseId);
      }

      const accessibleCourseIds = query.courseId
        ? undefined
        : await courseAccess.listAccessibleCourseIds(db, actor);

      if (
        accessibleCourseIds &&
        accessibleCourseIds !== "all" &&
        accessibleCourseIds.length === 0
      ) {
        return { notes: [], nextCursor: null, totalCount: 0 };
      }

      const pageCursor = decodeDiscussionCursor(query.cursor);
      const listOptions = {
        ...query,
        pageCursor,
        ...(accessibleCourseIds && accessibleCourseIds !== "all"
          ? { accessibleCourseIds }
          : {}),
      };

      const [rows, totalCount] = await Promise.all([
        notesRepo.listNotes(db, actor.userId, listOptions),
        notesRepo.countNotes(db, actor.userId, listOptions),
      ]);

      const { page, hasMore } = takePage(rows, query.limit);
      const notes = await presentNotes(db, actor.userId, page);
      const last = page.at(-1);

      return {
        notes,
        nextCursor:
          hasMore && last
            ? encodeDiscussionCursor({
                id: last.id,
                createdAt: toDate(last.createdAt),
              })
            : null,
        totalCount,
      };
    },

    async listNotesByIds(db, actor, input) {
      const rows = await notesRepo.listNotesByIds(db, actor.userId, input);
      return presentNotes(db, actor.userId, rows);
    },

    async getCourseNotesOverview(db, courseId, actor) {
      // Authorise before reading anything: a caller without access gets the
      // same answer whether or not the course exists, and no course data is
      // loaded for them.
      await courseAccess.assertCanAccessCourse(db, actor, courseId);

      const overview = await notesRepo.getCourseNotesOverview(
        db,
        courseId,
        actor.userId,
      );
      if (!overview.course) {
        throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
      }

      const allNotes = await presentNotes(db, actor.userId, overview.notes);
      const notesByLessonId = new Map<string, LearningNote[]>();

      for (const note of allNotes) {
        const list = notesByLessonId.get(note.lessonId) || [];
        list.push(note);
        notesByLessonId.set(note.lessonId, list);
      }

      const lessonsBySectionId = new Map<string, LessonNotesOverviewItem[]>();
      const unassignedLessons: LessonNotesOverviewItem[] = [];

      for (const lesson of overview.lessons) {
        const lessonNotes = notesByLessonId.get(lesson.id) || [];
        const lessonItem = {
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          lessonPosition: Number(lesson.position || 0),
          notesCount: lessonNotes.length,
          notes: lessonNotes,
        };

        if (lesson.sectionId) {
          const list = lessonsBySectionId.get(lesson.sectionId) || [];
          list.push(lessonItem);
          lessonsBySectionId.set(lesson.sectionId, list);
        } else {
          unassignedLessons.push(lessonItem);
        }
      }

      const sections = overview.sections.map((sec) => {
        const sectionLessons = lessonsBySectionId.get(sec.id) || [];
        const sectionNotesCount = sectionLessons.reduce(
          (sum, l) => sum + l.notesCount,
          0,
        );

        return {
          sectionId: sec.id,
          sectionTitle: sec.title,
          sectionPosition: Number(sec.position || 0),
          notesCount: sectionNotesCount,
          lessons: sectionLessons,
        };
      });

      if (unassignedLessons.length > 0) {
        const unassignedNotesCount = unassignedLessons.reduce(
          (sum, l) => sum + l.notesCount,
          0,
        );
        sections.push({
          sectionId: "00000000-0000-0000-0000-000000000000",
          sectionTitle: "General Lessons",
          sectionPosition: sections.length + 1,
          notesCount: unassignedNotesCount,
          lessons: unassignedLessons,
        });
      }

      return {
        courseId: overview.course.id,
        courseTitle: overview.course.title,
        totalNotesCount: allNotes.length,
        sections,
      };
    },

    async updateNote(db, noteId, actor, updates) {
      const note = await notesRepo.findNoteAccessTarget(db, noteId);
      assertOwnNote(note, actor.userId);
      await courseAccess.assertCanParticipateInCourse(db, actor, note.courseId);
      await courseAccess.assertNotesEnabled(db, note.courseId);

      const plainText =
        updates.content !== undefined
          ? extractPlainText(updates.content)
          : undefined;
      const finalVisibility = updates.visibility ?? note.visibility;
      if (finalVisibility !== "private") {
        await courseAccess.assertNotSuspended(
          db,
          actor.userId,
          note.courseId,
          "comment",
        );
        if (note.heldPrivate) {
          throw httpError(
            403,
            "NOTE_SHARING_DISABLED",
            "A moderator made this note private. It can no longer be shared.",
          );
        }
      }

      // A note stays in the format it was written in: old Markdown notes
      // are never turned into documents, nor documents back into Markdown.
      if (updates.doc !== undefined && !note.hasDoc) {
        throw httpError(
          409,
          "NOTE_FORMAT_MISMATCH",
          "This note was written in Markdown and stays Markdown.",
        );
      }
      if (updates.content !== undefined && note.hasDoc) {
        throw httpError(
          409,
          "NOTE_FORMAT_MISMATCH",
          "This note was written in the notes editor; send its document.",
        );
      }
      const { pictureIds = [], ...written } =
        updates.doc !== undefined ? writtenDoc(updates.doc) : {};

      const addsFiles = (updates.attachmentIds?.length ?? 0) > 0;
      return withWriteTransaction(db, async (trx) => {
        const { basedOn, otherVersionId, ageMs = 0 } = updates;
        const sentDoc = "doc" in written ? written.doc : null;
        const sentWords =
          "content" in written ? written.content : updates.content;
        // The version on the server this change was not made to, if any.
        let replaced: NoteRow | null = null;
        if (
          basedOn !== undefined &&
          otherVersionId !== undefined &&
          sentWords !== undefined
        ) {
          await notesRepo.lockNoteDoc(trx, noteId);
          const current = await notesRepo.findNoteById(trx, noteId);
          if (!current) {
            throw httpError(404, "NOTE_NOT_FOUND", "Learning note not found");
          }
          const kept = await notesRepo.findNoteById(trx, otherVersionId);
          if (kept && kept.userId !== actor.userId) {
            throw httpError(
              409,
              "ID_IN_USE",
              "This could not be saved. Try again.",
            );
          }
          const changedElsewhere =
            current.content !== basedOn && current.content !== sentWords;
          const isOlder =
            toDate(current.updatedAt).getTime() > Date.now() - ageMs;
          if (!kept && changedElsewhere && isOlder) {
            await keepOtherVersion(
              trx,
              otherVersionId,
              current,
              { doc: sentDoc, content: sentWords },
              [...pictureIds, ...(updates.attachmentIds ?? [])],
            );
          }
          // Sent again after a lost answer, or older than what is there.
          if (kept || (changedElsewhere && isOlder)) {
            const [saved] = await presentNotes(trx, actor.userId, [current]);
            return { ...saved!, otherVersionId };
          }
          if (changedElsewhere) replaced = current;
        }

        let letGo: string[] = [];
        if (updates.doc !== undefined || addsFiles) {
          // The row stays locked until this edit is saved: a second edit
          // of the note waits, then reads the pictures this one left.
          const previous = await notesRepo.lockNoteDoc(trx, noteId);
          // Pictures the note already holds stay, whatever their status
          // now; those the edit no longer names are let go.
          const keepIds = new Set(
            previous?.doc ? noteMediaIds(previous.doc) : [],
          );
          const removed =
            updates.doc !== undefined
              ? [...keepIds].filter((id) => !pictureIds.includes(id))
              : [];
          const linked = await notesRepo.listReadyNoteAttachments(trx, noteId);
          const counted = new Set([
            ...linked.map((a) => a.id).filter((id) => !removed.includes(id)),
            ...pictureIds,
            ...(updates.attachmentIds ?? []),
          ]);
          if (counted.size > LEARNING_NOTE_MAX_ATTACHMENTS) {
            throw tooManyPicturesError();
          }
          if (updates.doc !== undefined) {
            await notesRepo.unlinkAttachmentsFromNote(trx, removed, noteId);
            letGo = removed;
            await linkNotePictures(notesRepo, trx, {
              pictureIds,
              keepIds,
              ownerId: actor.userId,
              noteId,
            });
          }
        }

        if (replaced) {
          await keepOtherVersion(
            trx,
            otherVersionId!,
            replaced,
            replaced,
            letGo,
          );
        }

        await notesRepo.updateNote(trx, noteId, {
          title: updates.title,
          content: updates.content,
          timestampSeconds: updates.timestampSeconds,
          visibility: updates.visibility,
          tags: updates.tags,
          ...(plainText !== undefined ? { plainText } : {}),
          // The document, with its digest as content and its words.
          ...written,
        });

        // Read the saved note once: it supplies the content for the mention
        // sync below and is the row the response is built from. Neither the
        // mention sync nor attachment linking changes the note row itself.
        const updated = await notesRepo.findNoteById(trx, noteId);
        if (!updated) {
          throw httpError(404, "NOTE_NOT_FOUND", "Learning note not found");
        }

        const becamePublic =
          finalVisibility === "public" && note.visibility !== "public";
        if (finalVisibility === "private") {
          await discussionRepo.deleteMentionsBySource(trx, "note", noteId);
        } else if (
          updates.content !== undefined ||
          updates.doc !== undefined ||
          note.visibility === "private" ||
          becamePublic
        ) {
          await syncMentionsAndNotify(trx, outbox, {
            sourceType: "note",
            sourceId: noteId,
            actorUserId: actor.userId,
            content: updated.content,
            courseId: note.courseId,
            lessonId: note.lessonId,
            plainText: updated.plainText,
            visibility: finalVisibility,
            becamePublic,
          });
        }

        if (updates.attachmentIds && updates.attachmentIds.length > 0) {
          await linkOwnedAttachments(
            notesRepo,
            trx,
            updates.attachmentIds,
            actor.userId,
            noteId,
          );
        }

        const [attachments, likeRow, bookmarkRow] = await Promise.all([
          notesRepo.listReadyNoteAttachments(trx, noteId),
          notesRepo.findNoteLike(trx, actor.userId, noteId),
          notesRepo.findNoteBookmark(trx, actor.userId, noteId),
        ]);

        return {
          ...mapNoteRow(
            updated,
            actor.userId,
            attachments,
            Boolean(likeRow),
            Boolean(bookmarkRow),
          ),
          ...(replaced ? { otherVersionId } : {}),
        };
      });
    },

    async deleteNote(db, noteId, actor) {
      const note = await notesRepo.findNoteAccessTarget(db, noteId);
      // Moderators of every course may delete anyone's note; everyone else
      // only their own.
      if (
        !(await hasAcademyPermission(db, actor.userId, "discussion.moderate"))
      ) {
        assertOwnNote(note, actor.userId);
      }
      if (!note) {
        throw httpError(404, "NOTE_NOT_FOUND", "Learning note not found");
      }
      await courseAccess.assertCanParticipateInCourse(db, actor, note.courseId);
      await notesRepo.deleteNote(db, noteId);
    },

    async importImage(db, actor, input) {
      const { attachments } = deps;
      if (!attachments) {
        throw new Error("This notes service cannot store uploads.");
      }
      // Before anything is fetched: a learner who may not write notes here
      // never makes the server reach Notion.
      await assertCanWriteNoteIn(db, actor, input.courseId, input.lessonId);

      return importLearnerNoteImage(input, {
        fetch: deps.fetch ?? globalThis.fetch,
        storeAttachment: async (image) => {
          const uploaded = await attachments.processUpload(
            db,
            actor,
            { courseId: input.courseId, lessonId: input.lessonId },
            {
              filename: image.filename,
              mimetype: image.contentType,
              stream: Readable.from([image.bytes]),
              isTruncated: () => false,
            },
          );
          const row = await notesRepo.findReadyAttachment(db, uploaded.id);
          if (!row) {
            throw httpError(
              500,
              "UPLOAD_FAILED",
              "Failed to retrieve the stored picture",
            );
          }
          return presentNoteAttachment(row);
        },
      });
    },
  };
}
