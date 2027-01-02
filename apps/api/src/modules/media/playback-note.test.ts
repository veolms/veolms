/** What the learning-progress module is told of a video handed out. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMediaService } from "./media.service.ts";

void test("a start answer is noted as an opening, a new token for it as a renewal", async () => {
  const lesson = {
    course_id: "c1",
    course_slug: "course",
    course_status: "published",
    course_creator_id: "learner-1",
    lesson_id: "l1",
    lesson_title: "Lesson",
    section_id: "s1",
    content_media_id: "m1",
    content_type: "video",
    is_published: true,
    media_type: "video",
    media_status: "ready",
    media_storage_key: "protected/transcoded/m1",
  };
  const course = {
    id: "c1",
    slug: "course",
    status: "published",
    creator_id: "learner-1",
  };
  const database = {
    selectFrom(table: string) {
      const query: unknown = new Proxy(
        {},
        {
          get: (_target, name) => {
            if (name === "execute") return async () => [];
            if (name !== "executeTakeFirst") return () => query;
            return async () =>
              table === "courses"
                ? course
                : table === "course_lessons"
                  ? lesson
                  : undefined;
          },
        },
      );
      return query;
    },
  };
  const noted: unknown[] = [];
  const service = createMediaService({
    database: database as never,
    services: {
      config: {},
      storage: {
        getCdnObjectUrl: (key: string) => `https://cdn.example/${key}`,
        isCdnPublicKey: () => false,
        getCdnHlsTokenTtlSeconds: () => 300,
        createCdnAccessToken: () => "token",
      },
    } as never,
    lessonPlayback: { record: async (note) => void noted.push(note) },
  });

  await service.getPlaybackBootstrap("course", 1, {
    id: "learner-1",
    roles: ["instructor"],
  });
  await service.getPlaybackToken("course", 1, {
    id: "learner-1",
    roles: ["instructor"],
  });

  const note = {
    userId: "learner-1",
    lessonId: "l1",
    courseId: "c1",
    tokenSeconds: 300,
  };
  assert.deepEqual(noted, [
    { ...note, renewal: false },
    { ...note, renewal: true },
  ]);
});
