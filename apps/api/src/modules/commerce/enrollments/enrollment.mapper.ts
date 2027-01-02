import type { EnrolledCourse } from "@veolms/contracts";

interface EnrolledCourseRow {
  course_id: string;
  course_slug: string;
  course_title: string;
  course_thumbnail_url: string | null;
  course_thumbnail_media_id: string | null;
  total_sections: number;
  total_lessons: number;
  total_duration_seconds: number;
  enrolled_at: Date;
  progress_percent?: number | string | null;
  last_accessed_at?: Date | null;
  access_expires_at: Date | null;
}

export function toEnrolledCourseContract(
  row: EnrolledCourseRow,
): EnrolledCourse {
  const progressValue = Number(row.progress_percent);
  const progress =
    row.progress_percent == null || !Number.isFinite(progressValue)
      ? 0
      : progressValue >= 100
        ? 100
        : progressValue <= 0
          ? 0
          : // Two decimals, cut off and not rounded, so the whole number
            // shown from it is the one of the exact figure (a long course
            // one lesson short is not 100), and never 0 once there is any.
            Math.max(0.01, Math.floor(progressValue * 100) / 100);

  return {
    courseId: row.course_id,
    courseSlug: row.course_slug,
    courseTitle: row.course_title,
    courseThumbnailUrl: row.course_thumbnail_url,
    courseThumbnailMediaId: row.course_thumbnail_media_id,
    totalSections: Number(row.total_sections) || 0,
    totalLessons: Number(row.total_lessons) || 0,
    totalDurationSeconds: Number(row.total_duration_seconds) || 0,
    enrolledAt: row.enrolled_at,
    progress,
    lastAccessedAt: row.last_accessed_at ?? null,
    accessExpiresAt: row.access_expires_at?.toISOString() ?? null,
  };
}
