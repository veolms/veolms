import { sql, type Kysely } from "kysely";
import type { Database } from "@veolms/database";

/**
 * Whether any lesson of the course holds a video: its shown media or any
 * kind it keeps. Draft, unpublished and binned lessons count too: their
 * video was encoded under the course's setting all the same.
 */
const courseHasVideo = (courseId: string) => sql<boolean>`exists (
  select 1 from course_lessons l
  where l.course_id = ${courseId}
    and (
      exists (
        select 1 from media_assets m
        where m.id = l.content_media_id and m.type = 'video'
      )
      or exists (
        select 1 from course_lesson_contents c
        join media_assets m on m.id = c.media_id
        where c.lesson_id = l.id and m.type = 'video'
      )
    )
)`;

export async function findCourseHasVideo(
  database: Kysely<Database>,
  courseId: string,
) {
  const row = await database
    .selectNoFrom(courseHasVideo(courseId).as("has_video"))
    .executeTakeFirstOrThrow();
  return row.has_video;
}

/**
 * Sets the switch while the course still has no video, in the same
 * statement as the check, so a first video saved meanwhile wins.
 * False when the course has a video by now.
 */
export async function setForensicWatermarkWhileNoVideo(
  database: Kysely<Database>,
  courseId: string,
  enabled: boolean,
) {
  const result = await database
    .updateTable("courses")
    .set({ forensic_watermark: enabled, updated_at: new Date() })
    .where("id", "=", courseId)
    .where(sql<boolean>`not ${courseHasVideo(courseId)}`)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}
