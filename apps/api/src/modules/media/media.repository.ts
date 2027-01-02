import { sql, type Kysely } from "kysely";
import type {
  Database,
  DatabaseExecutor,
  Json,
  MediaAssetStatus,
  MediaSourceProvider,
  MediaSourceRecordedVia,
} from "@veolms/database";
import type { VideoJobStatus, VideoQualityLevel } from "@veolms/contracts";

export async function findMediaAssetById(
  database: Kysely<Database>,
  mediaId: string,
  ownerId?: string,
) {
  let query = database
    .selectFrom("media_assets")
    .selectAll()
    .where("id", "=", mediaId);

  if (ownerId) {
    query = query.where("owner_id", "=", ownerId);
  }

  return await query.executeTakeFirst();
}

/**
 * The same lookup without the `metadata` JSON (image variants, probe
 * output), for callers that only need to locate, describe or authorize an
 * asset.
 */
export async function findMediaAssetSummaryById(
  database: Kysely<Database>,
  mediaId: string,
  ownerId?: string,
) {
  let query = database
    .selectFrom("media_assets")
    .select([
      "id",
      "owner_id",
      "type",
      "status",
      "storage_key",
      "original_filename",
      "mime_type",
      "size_bytes",
      "width",
      "height",
      "duration_seconds",
      "upload_id",
      "upload_part_size",
      "veo_media_video_id",
    ])
    .where("id", "=", mediaId);

  if (ownerId) {
    query = query.where("owner_id", "=", ownerId);
  }

  return await query.executeTakeFirst();
}

/**
 * True if `mediaId` is the thumbnail or trailer of a published, non-deleted
 * course — i.e. safe to serve without authentication (public course
 * marketing pages embed it directly as an <img>/<video> src). Queries the
 * `courses` table directly rather than importing the courses module, to
 * avoid a circular dependency (courses already depends on media).
 */
/**
 * Whether a media asset is the thumbnail or trailer of a published course,
 * which makes it publicly deliverable.
 *
 * The asset's own type has to match the slot: only an image counts as a
 * thumbnail, banner or cover art and only a video as a trailer. Matching on
 * the id alone meant any asset that ended up in `thumbnail_media_id` — a paid
 * lesson's source file, a private document — was served to anonymous callers.
 */
export async function isMediaAttachedToPublishedCourse(
  database: Kysely<Database>,
  mediaId: string,
) {
  const rows = await listCourseIdsShowingMedia(database, mediaId, "published");
  return rows.length > 0;
}

/**
 * The archived courses an asset is the thumbnail or trailer of, by the same
 * slot rule. Such an asset is not public; the caller decides who may be
 * given it.
 */
export async function listArchivedCourseIdsShowingMedia(
  database: Kysely<Database>,
  mediaId: string,
): Promise<string[]> {
  return listCourseIdsShowingMedia(database, mediaId, "archived");
}

async function listCourseIdsShowingMedia(
  database: Kysely<Database>,
  mediaId: string,
  status: "published" | "archived",
): Promise<string[]> {
  const rows = await database
    .selectFrom("courses as c")
    .select("c.id")
    .where("c.status", "=", status)
    .where("c.deleted_at", "is", null)
    .where((eb) => {
      const assetOfType = (type: string) =>
        eb.exists(
          eb
            .selectFrom("media_assets as m")
            .select("m.id")
            .where("m.id", "=", mediaId)
            .where("m.type", "=", type),
        );
      return eb.or([
        eb.and([
          eb("c.thumbnail_media_id", "=", mediaId),
          assetOfType("image"),
        ]),
        eb.and([eb("c.trailer_media_id", "=", mediaId), assetOfType("video")]),
        eb.and([eb("c.banner_media_id", "=", mediaId), assetOfType("image")]),
        eb.and([
          eb("c.cover_art_media_id", "=", mediaId),
          assetOfType("image"),
        ]),
      ]);
    })
    .execute();

  return rows.map((row) => row.id);
}

export async function findMediaAssetsByIds(
  database: Kysely<Database>,
  mediaIds: string[],
  ownerId?: string,
  lock = false,
) {
  if (mediaIds.length === 0) return [];
  let query = database
    .selectFrom("media_assets")
    .selectAll()
    .where("id", "in", mediaIds);

  if (ownerId) {
    query = query.where("owner_id", "=", ownerId);
  }

  if (lock) {
    query = query.forUpdate();
  }

  return await query.execute();
}

export async function deleteMediaAssets(
  database: Kysely<Database>,
  mediaIds: string[],
) {
  if (mediaIds.length === 0) {
    return;
  }

  await database
    .deleteFrom("media_assets")
    .where("id", "in", mediaIds)
    .execute();
}

/** Whether an asset other than these has its file, or a size of it, in this folder. */
export async function hasOtherMediaUnder(
  database: DatabaseExecutor,
  folder: string,
  excludedIds: string[],
) {
  const row = await database
    .selectFrom("media_assets")
    .select("id")
    .where("id", "not in", excludedIds)
    .where((eb) =>
      eb.or([
        eb("storage_key", "like", `${folder}%`),
        eb(sql<string>`metadata::text`, "like", `%${folder}%`),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

export async function insertMediaAsset(
  database: DatabaseExecutor,
  values: {
    id: string;
    owner_id: string;
    type: "image" | "video" | "audio" | "document";
    storage_provider: string;
    storage_key: string;
    original_filename: string;
    mime_type: string;
    size_bytes: number;
    status: MediaAssetStatus;
    metadata?: Json;
    upload_id?: string | null;
    upload_part_size?: number | null;
  },
) {
  await database.insertInto("media_assets").values(values).execute();
}

/** Ties an asset to the Veo Media video its file is uploaded to. */
export async function setMediaAssetVeoMediaVideo(
  database: Kysely<Database>,
  mediaId: string,
  values: { veoMediaVideoId: string; partSize: number | null },
) {
  await database
    .updateTable("media_assets")
    .set({
      veo_media_video_id: values.veoMediaVideoId,
      upload_part_size: values.partSize,
      updated_at: new Date(),
    })
    .where("id", "=", mediaId)
    .execute();
}

/** The asset a Veo Media video holds the file of. */
export async function findMediaAssetByVeoMediaVideoId(
  database: Kysely<Database>,
  veoMediaVideoId: string,
) {
  return await database
    .selectFrom("media_assets")
    .select(["id", "status", "storage_key", "duration_seconds"])
    .where("veo_media_video_id", "=", veoMediaVideoId)
    .executeTakeFirst();
}

/**
 * Videos at Veo Media whose job is not finished and has not changed since
 * `quietSince`. In random order, so ones that never finish cannot keep the
 * others out of the batch.
 */
export async function listWaitingVeoMediaVideos(
  database: Kysely<Database>,
  options: { quietSince: Date; createdAfter: Date; limit: number },
) {
  return await database
    .selectFrom("video_jobs")
    .innerJoin("media_assets", "media_assets.id", "video_jobs.video_id")
    .select([
      "media_assets.veo_media_video_id as videoId",
      "video_jobs.status as jobStatus",
    ])
    .where("media_assets.veo_media_video_id", "is not", null)
    .where("video_jobs.status", "in", [
      "queued",
      "provisioning",
      "processing",
      "ready",
    ])
    .where("video_jobs.updated_at", "<", options.quietSince)
    .where("video_jobs.created_at", ">", options.createdAfter)
    .orderBy(sql`random()`)
    .limit(options.limit)
    .$narrowType<{ videoId: string }>()
    .execute();
}

/** Where an asset's Veo Media video plays from, locked until the transaction ends. */
export async function lockMediaAssetVeoMediaPlayback(
  database: DatabaseExecutor,
  mediaId: string,
) {
  const row = await database
    .selectFrom("media_assets")
    .select("veo_media_playback")
    .where("id", "=", mediaId)
    .forUpdate()
    .executeTakeFirst();
  return row?.veo_media_playback ?? null;
}

export async function setMediaAssetVeoMediaPlayback(
  database: DatabaseExecutor,
  mediaId: string,
  playback: Json,
) {
  await database
    .updateTable("media_assets")
    .set({ veo_media_playback: playback, updated_at: new Date() })
    .where("id", "=", mediaId)
    .execute();
}

/** Records where a video came from (one source per video; a second is ignored). */
export async function insertMediaSource(
  database: DatabaseExecutor,
  source: {
    media_id: string;
    provider: MediaSourceProvider;
    external_id: string;
    source_url: string;
    title: string | null;
    channel: string | null;
    recorded_via: MediaSourceRecordedVia;
  },
): Promise<void> {
  await database
    .insertInto("media_sources")
    .values(source)
    .onConflict((conflict) => conflict.column("media_id").doNothing())
    .execute();
}

export async function findMediaSource(
  database: DatabaseExecutor,
  mediaId: string,
) {
  return await database
    .selectFrom("media_sources")
    .select(["provider", "external_id", "source_url", "title", "channel"])
    .where("media_id", "=", mediaId)
    .executeTakeFirst();
}

/**
 * Fills in the title and channel once they are known (an import learns
 * them only when its worker reads the video), keeping any already set.
 */
export async function fillMediaSourceDetails(
  database: DatabaseExecutor,
  mediaId: string,
  details: { title: string | null; channel: string | null },
): Promise<void> {
  await database
    .updateTable("media_sources")
    .set((eb) => ({
      title: eb.fn.coalesce("title", eb.val(details.title)),
      channel: eb.fn.coalesce("channel", eb.val(details.channel)),
    }))
    .where("media_id", "=", mediaId)
    .execute();
}

/** Records (or clears) the resumable upload handle for a media asset. */
export async function updateMediaAssetUploadSession(
  database: Kysely<Database>,
  mediaId: string,
  session: { uploadId: string | null; partSize: number | null },
) {
  await database
    .updateTable("media_assets")
    .set({
      upload_id: session.uploadId,
      upload_part_size: session.partSize,
      updated_at: new Date(),
    })
    .where("id", "=", mediaId)
    .execute();
}

export async function updateMediaAssetStatus(
  database: Kysely<Database>,
  mediaId: string,
  status: MediaAssetStatus,
  /** Only while the asset is still in this status. */
  onlyFrom?: MediaAssetStatus,
) {
  let query = database
    .updateTable("media_assets")
    .set({ status, updated_at: new Date() })
    .where("id", "=", mediaId);
  if (onlyFrom) query = query.where("status", "=", onlyFrom);
  await query.execute();
}

export async function updateMediaAssetDuration(
  database: Kysely<Database>,
  mediaId: string,
  durationSeconds: number,
) {
  await database
    .updateTable("media_assets")
    .set({ duration_seconds: durationSeconds, updated_at: new Date() })
    .where("id", "=", mediaId)
    .execute();
}

export async function updateMediaAssetProbedDetails(
  database: Kysely<Database>,
  mediaId: string,
  details: {
    size_bytes?: number | string;
    width?: number | null;
    height?: number | null;
    duration_seconds?: number | null;
    metadata?: Json;
  },
) {
  const updates: Record<string, unknown> = {
    updated_at: new Date(),
  };
  if (details.size_bytes !== undefined)
    updates["size_bytes"] = details.size_bytes;
  if (details.width !== undefined) updates["width"] = details.width;
  if (details.height !== undefined) updates["height"] = details.height;
  if (details.duration_seconds !== undefined)
    updates["duration_seconds"] = details.duration_seconds;
  if (details.metadata !== undefined) updates["metadata"] = details.metadata;

  await database
    .updateTable("media_assets")
    .set(updates)
    .where("id", "=", mediaId)
    .execute();
}

export async function insertVideoJob(
  database: Kysely<Database>,
  values: {
    id: string;
    video_id: string;
    video_key: string;
    output_prefix: string;
    video_size: number;
    qualities: VideoQualityLevel[];
    status?: VideoJobStatus;
    worker_id?: string | null;
    progress_percent?: number;
    error_message?: string | null;
    video_metadata?: Record<string, unknown> | null;
    created_at?: Date;
  },
) {
  const { video_metadata, ...rest } = values;
  await database
    .insertInto("video_jobs")
    .values({
      status: "queued",
      ...rest,
      // The time left is worked out from here (processing-estimate.ts).
      ...(rest.status === "processing" ? { started_at: new Date() } : {}),
      video_metadata: video_metadata
        ? JSON.stringify(video_metadata)
        : undefined,
    })
    .execute();
}

/** Keeps a job's first start, or makes it now. */
const startedByNow = () => sql<Date>`coalesce(started_at, ${new Date()})`;

export async function updateVideoJobStatus(
  database: Kysely<Database>,
  jobId: string,
  values: {
    status: VideoJobStatus;
    progress_percent?: number;
    error_message?: string | null;
    failed_at?: Date | null;
  },
) {
  await database
    .updateTable("video_jobs")
    .set({
      ...values,
      ...(values.status === "processing" ? { started_at: startedByNow() } : {}),
      // Queued again: its next run is timed from its own start.
      ...(values.status === "queued" ? { started_at: null } : {}),
      updated_at: new Date(),
    })
    .where("id", "=", jobId)
    .execute();
}

/**
 * Records transcoding progress, unless the job has already reached a
 * terminal status.
 */
export async function markVideoJobProcessing(
  database: Kysely<Database>,
  jobId: string,
  progressPercent: number,
) {
  await database
    .updateTable("video_jobs")
    .set({
      status: sql<VideoJobStatus>`case when status = 'ready' then 'ready' else 'processing' end`,
      progress_percent: progressPercent,
      started_at: startedByNow(),
      error_message: null,
      updated_at: new Date(),
    })
    .where("id", "=", jobId)
    .where("status", "not in", ["completed", "failed", "cancelled"])
    .execute();
}

/** Raises an encoding job's percentage; never lowers it or touches a finished job. */
export async function raiseVideoJobProgress(
  database: Kysely<Database>,
  jobId: string,
  progressPercent: number,
) {
  await database
    .updateTable("video_jobs")
    .set({ progress_percent: progressPercent, updated_at: new Date() })
    .where("id", "=", jobId)
    .where("status", "in", ["queued", "provisioning", "processing", "ready"])
    .where("progress_percent", "<", progressPercent)
    .execute();
}

/** Records a transient capacity warning only while the job is still queued. */
export async function markVideoJobWaitingForCapacity(
  database: Kysely<Database>,
  jobId: string,
) {
  await database
    .updateTable("video_jobs")
    .set({ error_message: "WAITING_FOR_CAPACITY", updated_at: new Date() })
    .where("id", "=", jobId)
    .where("status", "=", "queued")
    .execute();
}

/** Records the transcoding provider's own job id, captured at dispatch. */
export async function setVideoJobProviderJobId(
  database: Kysely<Database>,
  jobId: string,
  providerJobId: string,
) {
  await database
    .updateTable("video_jobs")
    .set({ provider_job_id: providerJobId, updated_at: new Date() })
    .where("id", "=", jobId)
    .execute();
}

const VIDEO_JOB_STATE_COLUMNS = [
  "id",
  "video_id",
  "status",
  "output_prefix",
  "updated_at",
] as const;

/** Identity and state of a job, without its dispatch details. */
export async function findVideoJobStateById(
  database: Kysely<Database>,
  jobId: string,
) {
  return await database
    .selectFrom("video_jobs")
    .select(VIDEO_JOB_STATE_COLUMNS)
    .where("id", "=", jobId)
    .executeTakeFirst();
}

/** Serialize lifecycle changes from concurrent provider webhooks. */
export async function lockVideoJobStateById(
  database: Kysely<Database>,
  jobId: string,
) {
  return await database
    .selectFrom("video_jobs")
    .select(VIDEO_JOB_STATE_COLUMNS)
    .where("id", "=", jobId)
    .forUpdate()
    .executeTakeFirst();
}

/** Identity and state of a video's latest job, without its dispatch details. */
/**
 * Whether Veo Media marks this video: true when the course it was uploaded
 * for (`metadata.courseId`, sent with the upload) or a course whose lesson
 * holds it has the forensic watermark on. A video for no course is never
 * marked. The lessons count for videos sent before uploads named a course.
 */
export async function findForensicWatermarkForMedia(
  database: Kysely<Database>,
  mediaId: string,
): Promise<boolean> {
  const { rows } = await sql<{ forensic_watermark: boolean | null }>`
    select bool_or(c.forensic_watermark) as forensic_watermark
    from courses c
    where c.id in (
        -- A uuid already: the upload's courseId is checked as one.
        select (m.metadata->>'courseId')::uuid from media_assets m
        where m.id = ${mediaId} and m.metadata ? 'courseId'
        union
        select l.course_id from course_lessons l
        where l.content_media_id = ${mediaId}
        union
        select l.course_id from course_lesson_contents k
        join course_lessons l on l.id = k.lesson_id
        where k.media_id = ${mediaId}
      )`.execute(database);
  return rows[0]?.forensic_watermark === true;
}

export async function findVideoJobStateByVideoId(
  database: Kysely<Database>,
  videoId: string,
) {
  return await database
    .selectFrom("video_jobs")
    .select(VIDEO_JOB_STATE_COLUMNS)
    .where("video_id", "=", videoId)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
}

/** A video's latest job with what re-dispatching or cancelling it needs. */
export async function findVideoJobByVideoId(
  database: Kysely<Database>,
  videoId: string,
) {
  return await database
    .selectFrom("video_jobs")
    .select([
      ...VIDEO_JOB_STATE_COLUMNS,
      "video_key",
      "video_size",
      "qualities",
      "video_metadata",
      "provider_job_id",
    ])
    .where("video_id", "=", videoId)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
}

/**
 * What the transcoding progress poll reads, in one query: the asset's
 * status and its latest job's state. No row means the asset does not exist
 * (or is not `ownerId`'s); a row without `job_id` means it has no job yet.
 */
export async function findVideoJobProgress(
  database: Kysely<Database>,
  videoId: string,
  ownerId?: string,
) {
  let query = database
    .selectFrom("media_assets")
    .leftJoin("video_jobs", "video_jobs.video_id", "media_assets.id")
    .select([
      "media_assets.status as media_status",
      "video_jobs.id as job_id",
      "video_jobs.status as job_status",
      "video_jobs.progress_percent as progress_percent",
      "video_jobs.started_at as started_at",
      "video_jobs.error_message as error_message",
      "media_assets.veo_media_video_id as veo_media_video_id",
      // Read when the upload was confirmed; null for a video not looked at.
      sql<
        boolean | null
      >`media_assets.metadata #>> '{probed,hasAudio}' = 'false'`.as(
        "without_sound",
      ),
    ])
    .where("media_assets.id", "=", videoId);

  if (ownerId) {
    query = query.where("media_assets.owner_id", "=", ownerId);
  }

  return await query
    .orderBy("video_jobs.created_at", "desc")
    .limit(1)
    .executeTakeFirst();
}

/** The course a playback request names by id, unless it has been deleted. */
export async function findPlaybackCourseById(
  database: Kysely<Database>,
  courseId: string,
) {
  return database
    .selectFrom("courses")
    .select(["id", "creator_id", "status"])
    .where("id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/** The course a playback request names by slug, unless it has been deleted. */
export async function findPlaybackCourseBySlug(
  database: Kysely<Database>,
  slug: string,
) {
  return database
    .selectFrom("courses")
    .select(["id", "creator_id", "status"])
    .where("slug", "=", slug)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * Whether the lesson is its course's first published one, in the same order
 * the lesson numbers use: section position, then lesson position.
 */
const isFirstPublishedLesson = sql<boolean>`not exists (
  select 1
  from course_lessons earlier
  join course_sections earlier_section
    on earlier_section.id = earlier.section_id
  where earlier.course_id = course_lessons.course_id
    and earlier.deleted_at is null
    and earlier.is_published = true
    and earlier_section.deleted_at is null
    and (earlier_section.position, earlier.position, earlier.id)
      < (course_sections.position, course_lessons.position, course_lessons.id)
)`;

/**
 * Resolves the public, sequential lesson number used by the learning route to
 * the canonical course/lesson/media records. The web app deliberately keeps
 * database UUIDs out of learner URLs, so the ordering must match the course
 * overview adapter: section position, then lesson position.
 *
 * With `lessonId`, that lesson of the course is resolved instead, whatever
 * number it has now.
 */
export async function findPlaybackLessonContext(
  database: Kysely<Database>,
  courseIdOrSlug: string,
  lessonNumber: number,
  options?: { includeUnpublished?: boolean; lessonId?: string },
) {
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      courseIdOrSlug,
    );
  let query = database
    .selectFrom("course_lessons")
    .innerJoin("courses", "courses.id", "course_lessons.course_id")
    .innerJoin(
      "course_sections",
      "course_sections.id",
      "course_lessons.section_id",
    )
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .leftJoin(
      "media_assets",
      "media_assets.id",
      "course_lessons.content_media_id",
    )
    .select([
      "courses.id as course_id",
      "courses.slug as course_slug",
      "courses.status as course_status",
      "courses.creator_id as course_creator_id",
      // Each signed-in viewer gets their own watermarked mix (CDN token).
      "courses.forensic_watermark as forensic_watermark",
      "course_pricing.pricing_type as pricing_type",
      "course_access_rules.access_type as access_type",
      "course_lessons.id as lesson_id",
      "course_lessons.title as lesson_title",
      "course_lessons.section_id as section_id",
      "course_lessons.content_media_id as content_media_id",
      "course_lessons.content_type as content_type",
      "course_lessons.is_preview as is_preview",
      "course_lessons.is_published as is_published",
      "course_lessons.created_at as lesson_created_at",
      "media_assets.created_at as media_created_at",
      // The lesson's media travels with it so playback does not read the
      // asset a second time.
      "media_assets.type as media_type",
      "media_assets.status as media_status",
      "media_assets.storage_key as media_storage_key",
      "media_assets.duration_seconds as duration_seconds",
      "media_assets.veo_media_video_id as veo_media_video_id",
      "media_assets.veo_media_playback as veo_media_playback",
    ])
    .where((eb) =>
      isUuid
        ? eb("courses.id", "=", courseIdOrSlug)
        : eb("courses.slug", "=", courseIdOrSlug),
    )
    .where("courses.deleted_at", "is", null)
    .where("course_sections.deleted_at", "is", null)
    .where("course_lessons.deleted_at", "is", null);

  if (!options?.includeUnpublished) {
    query = query.where("course_lessons.is_published", "=", true);
  }

  if (options?.lessonId) {
    return await query
      .where("course_lessons.id", "=", options.lessonId)
      .select(isFirstPublishedLesson.as("is_first_lesson"))
      .executeTakeFirst();
  }

  const lesson = await query
    .orderBy("course_sections.position", "asc")
    .orderBy("course_lessons.position", "asc")
    .orderBy("course_lessons.id", "asc")
    // The public lesson number is the ordered position across all sections.
    // Offset/limit keeps large courses from serializing every lesson for a
    // single playback bootstrap request.
    .offset(lessonNumber - 1)
    .limit(1)
    .executeTakeFirst();
  // Numbers count the published lessons in order for everyone the
  // first-lesson rule applies to.
  return lesson && { ...lesson, is_first_lesson: lessonNumber === 1 };
}

/** Resolves the lesson that owns a media asset for HLS request authorization. */
export async function findPlaybackMediaContext(
  database: Kysely<Database>,
  mediaId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .innerJoin("courses", "courses.id", "course_lessons.course_id")
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .leftJoin(
      "media_assets",
      "media_assets.id",
      "course_lessons.content_media_id",
    )
    .select([
      "courses.id as course_id",
      "courses.status as course_status",
      "courses.creator_id as course_creator_id",
      "course_pricing.pricing_type as pricing_type",
      "course_access_rules.access_type as access_type",
      "course_lessons.section_id as section_id",
      "course_lessons.is_preview as is_preview",
      "course_lessons.is_published as is_published",
      isFirstPublishedLesson.as("is_first_lesson"),
      "media_assets.type as media_type",
      "media_assets.status as media_status",
      "media_assets.storage_key as media_storage_key",
    ])
    .innerJoin(
      "course_sections",
      "course_sections.id",
      "course_lessons.section_id",
    )
    .where("course_lessons.content_media_id", "=", mediaId)
    .where("media_assets.id", "=", mediaId)
    .where("courses.deleted_at", "is", null)
    .where("course_lessons.deleted_at", "is", null)
    .executeTakeFirst();
}

export async function findVideoOutputsByVideoIds(
  database: Kysely<Database>,
  videoIds: string[],
) {
  if (videoIds.length === 0) {
    return [];
  }

  return await database
    .selectFrom("video_outputs")
    .select(["video_id", "master_playlist_path"])
    .where("video_id", "in", videoIds)
    .execute();
}

/** The master playlist of a video's most recent transcode, if it has one. */
export async function findLatestVideoOutput(
  database: Kysely<Database>,
  videoId: string,
) {
  return await database
    .selectFrom("video_outputs")
    .select(["id", "master_playlist_path"])
    .where("video_id", "=", videoId)
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
}

export async function insertVideoOutput(
  database: Kysely<Database>,
  values: {
    id: string;
    video_id: string;
    master_playlist_path: string;
    created_at: Date;
  },
) {
  await database.insertInto("video_outputs").values(values).execute();
}

export async function updateVideoOutputManifest(
  database: Kysely<Database>,
  id: string,
  path: string,
) {
  await database
    .updateTable("video_outputs")
    .set({ master_playlist_path: path })
    .where("id", "=", id)
    .execute();
}
