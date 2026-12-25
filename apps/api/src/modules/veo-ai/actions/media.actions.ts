/** Files sent from the person's computer, their processing, YouTube. */
import {
  mediaUploadCompleteResponseSchema,
  multipartUploadPartUrlsRequestSchema,
  multipartUploadPartUrlsResponseSchema,
  presignMediaRequestSchema,
  SINGLE_PUT_MAX_BYTES,
  youtubeImportRequestSchema,
} from "@veolms/contracts";
import { z } from "zod";
import { orNull } from "../tools/course-read.tools.ts";
import { defineAction } from "./action.ts";
import {
  EXAMPLE,
  id,
  inCourse,
  isOpen,
  lessonsIn,
  named,
  ofCourse,
  readCourse,
} from "./course-looks.ts";

/** Files belong to the person who sent them: the media routes check that. */
const ownFile = {
  door: "courses_change",
  permission: "course.curriculum.update",
  mode: "change",
} as const;
const upload = presignMediaRequestSchema.shape;
/** As the web's own uploads: every video, and any other large file. */
const inParts = ({ type, fileSize }: { type: string; fileSize: number }) =>
  type === "video" || fileSize > SINGLE_PUT_MAX_BYTES;

const uploadLink = defineAction({
  ...ownFile,
  action: "upload_link",
  does: "Start sending a file from this computer: only for an app that can send files (Claude Code, Codex). A small file gets one address to PUT it to with its contentType; a video or large file is sent in parts (upload_parts). End with upload_done. At most 20 a day.",
  example: {
    courseId: EXAMPLE,
    filename: "timers.mp4",
    contentType: "video/mp4",
    fileSize: 52_000_000,
    type: "video" as const,
    visibility: "protected" as const,
  },
  input: z
    .strictObject({ ...ofCourse, ...upload, courseId: id })
    .superRefine((input, context) => {
      const checked = presignMediaRequestSchema.safeParse(input);
      for (const issue of checked.error?.issues ?? [])
        context.addIssue({
          code: "custom",
          message: issue.message,
          path: issue.path,
        });
    }),
  perDay: { limit: 20, by: "person" },
  output: z.object({
    mediaId: id,
    /** PUT the whole file here; null when it goes in parts. */
    uploadUrl: z.string().nullable(),
    partSize: z.number().nullable(),
    totalParts: z.number().nullable(),
  }),
  answer: ([started]) => {
    const { mediaAssetId, uploadUrl, partSize, totalParts } = started as {
      mediaAssetId: string;
      uploadUrl?: string;
      partSize?: number;
      totalParts?: number;
    };
    return {
      mediaId: mediaAssetId,
      uploadUrl: uploadUrl ?? null,
      partSize: partSize ?? null,
      totalParts: totalParts ?? null,
    };
  },
  look: async (_context, { filename }) => ({ says: `Upload "${filename}".` }),
  calls: (file) => [
    {
      method: "POST",
      path: inParts(file) ? "/media/multipart/start" : "/media/presign",
      body: file,
    },
  ],
});

const uploadParts = defineAction({
  ...ownFile,
  action: "upload_parts",
  does: "Get the addresses of parts of a large upload: PUT part n (partSize bytes from (n-1)*partSize) to its address.",
  example: { courseId: EXAMPLE, mediaId: EXAMPLE, partNumbers: [1, 2, 3] },
  input: z.strictObject({
    ...ofCourse,
    mediaId: id,
    ...multipartUploadPartUrlsRequestSchema.shape,
  }),
  output: multipartUploadPartUrlsResponseSchema,
  answer: ([parts]) => parts,
  look: async () => ({ says: "Get the addresses for the next parts." }),
  calls: ({ mediaId, partNumbers }) => [
    {
      method: "POST",
      path: `/media/${mediaId}/multipart/parts`,
      body: { partNumbers },
    },
  ],
});

const uploadDone = defineAction({
  ...ownFile,
  action: "upload_done",
  does: "Say that the whole file has been sent. Then set_lesson_content or add_resource can use its mediaId.",
  example: { courseId: EXAMPLE, mediaId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, mediaId: id }),
  output: mediaUploadCompleteResponseSchema,
  answer: ([done]) => done,
  look: async ({ api }, { mediaId }) => {
    const parts = await orNull(
      ["MULTIPART_UPLOAD_NOT_ACTIVE"], // Sent in one piece.
      api.get(`/media/${mediaId}/multipart`),
    );
    return { says: "Finish the upload.", before: { parts: parts !== null } };
  },
  calls: ({ mediaId }, { before }) => [
    before?.parts
      ? {
          method: "POST",
          path: `/media/${mediaId}/multipart/complete`,
          body: {},
        }
      : { method: "POST", path: `/media/${mediaId}/upload-complete` },
  ],
});

const uploadAbort = defineAction({
  ...ownFile,
  action: "upload_abort",
  does: "Give up a large upload that was not finished.",
  example: { courseId: EXAMPLE, mediaId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, mediaId: id }),
  look: async () => ({ says: "Give up the upload." }),
  calls: ({ mediaId }) => [
    { method: "POST", path: `/media/${mediaId}/multipart/abort` },
  ],
});

/** One button of a file's processing. */
const processing = (action: string, does: string, path: string) =>
  defineAction({
    ...ownFile,
    action,
    does,
    example: { courseId: EXAMPLE, mediaId: EXAMPLE },
    input: z.strictObject({ ...ofCourse, mediaId: id }),
    look: async () => ({ says: does }),
    calls: ({ mediaId }) => [
      { method: "POST", path: `/media/${mediaId}/${path}` },
    ],
  });

const youtubeImport = defineAction({
  door: "courses_change",
  action: "youtube_import",
  does: "Bring a YouTube video into a lesson. Only a video the academy owns or may use: ask the person, then send rightsConfirmed. At most 20 a day.",
  example: {
    courseId: EXAMPLE,
    lessonId: EXAMPLE,
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    rightsConfirmed: true as const,
  },
  input: z.strictObject({
    ...ofCourse,
    lessonId: id,
    url: youtubeImportRequestSchema.shape.url,
    rightsConfirmed: z.literal(true),
  }),
  permission: "lesson.video.import_youtube",
  mode: "live",
  perDay: { limit: 20, by: "person" },
  look: async (context, { courseId, lessonId, url }) => {
    const now = await readCourse(context, courseId);
    const [lesson] = lessonsIn(now, [lessonId]);
    return {
      says: `Bring the YouTube video ${url} into the ${named("lesson", [lesson!])} ${inCourse(now)}. You confirm the academy owns it or may use it.`,
      live: isOpen(now) && lesson!.isPublished,
      before: { video: lesson!.contentMediaId ?? null },
      after: { video: url },
    };
  },
  calls: (input) => [
    { method: "POST", path: "/media/youtube-import", body: input },
  ],
});

export const MEDIA_ACTIONS = [
  uploadLink,
  uploadParts,
  uploadDone,
  uploadAbort,
  processing(
    "retry_processing",
    "Process a video again after it failed.",
    "transcode/retry",
  ),
  processing(
    "cancel_processing",
    "Stop the processing of a video.",
    "transcode/cancel",
  ),
  youtubeImport,
  {
    ...processing(
      "youtube_retry",
      "Try a failed YouTube import again.",
      "youtube-import/retry",
    ),
    permission: "lesson.video.import_youtube" as const,
  },
  {
    ...processing(
      "youtube_cancel",
      "Stop a YouTube import.",
      "youtube-import/cancel",
    ),
    permission: "lesson.video.import_youtube" as const,
  },
];
