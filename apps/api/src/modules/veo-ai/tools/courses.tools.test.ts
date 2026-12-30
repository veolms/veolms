import assert from "node:assert/strict";
import { test } from "node:test";
import { getCourseOutline, listMyCourses } from "./courses.tools.ts";
import type { ToolServices } from "./tool-services.ts";

const actor = { id: "11111111-1111-4111-8111-111111111111", roles: ["admin"] };
const via = { via: "app" as const };
const COURSE = "22222222-2222-4222-8222-222222222222";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

await test("list_my_courses gives the editor's course list, short", async () => {
  const asked: unknown[] = [];
  const services = {
    courseService: {
      listMyCourses: async (userId: string, roles: readonly string[]) => {
        asked.push([userId, roles]);
        return {
          courses: [
            {
              id: COURSE,
              title: "Node",
              status: "published",
              totalSections: 2,
              totalLessons: 9,
              thumbnailUrl: "https://example.com/t.png",
            },
          ],
        };
      },
    },
  } as unknown as ToolServices;
  const output = await listMyCourses.run(services, actor, {}, via);
  assert.deepEqual(asked, [[actor.id, actor.roles]]);
  assert.deepEqual(output, {
    courses: [
      {
        id: COURSE,
        title: "Node",
        status: "published",
        totalSections: 2,
        totalLessons: 9,
      },
    ],
  });
  assert.equal(listMyCourses.kind, "read");
  assert.equal(listMyCourses.courseOf({}), null);
});

await test("get_course_outline lists sections and lessons in order, with what each lesson has", async () => {
  const lesson = (
    n: number,
    section: number,
    position: number,
    over: Record<string, unknown> = {},
  ) => ({
    id: id(n),
    title: `Lesson ${n}`,
    section_id: id(100 + section),
    position,
    content_type: "video",
    content_media_id: null,
    ...over,
  });
  const services = {
    courseService: {
      findCourseById: async () => ({ id: COURSE, title: "Node" }),
      getCourseContent: async () => ({
        sections: [
          { id: id(102), title: "Second", position: 2 },
          { id: id(101), title: "First", position: 1 },
        ],
        lessons: [
          lesson(3, 2, 1),
          lesson(2, 1, 2, { content_type: "document" }),
          lesson(1, 1, 1, { content_media_id: id(900) }),
        ],
      }),
    },
    lessonFlags: async (ids: readonly string[]) => {
      assert.deepEqual([...ids].sort(), [id(1), id(2), id(3)]);
      return {
        subtitles: new Set([id(1)]),
        notes: new Set([id(2)]),
        quizzes: new Set([id(1)]),
        labs: new Set([id(3)]),
      };
    },
  } as unknown as ToolServices;

  const output = await getCourseOutline.run(
    services,
    actor,
    { courseId: COURSE },
    via,
  );
  assert.equal(getCourseOutline.courseOf({ courseId: COURSE }), COURSE);
  assert.deepEqual(output, {
    courseId: COURSE,
    title: "Node",
    sections: [
      {
        id: id(101),
        title: "First",
        lessons: [
          {
            id: id(1),
            title: "Lesson 1",
            kind: "video",
            hasVideo: true,
            hasSubtitles: true,
            hasNotes: false,
            hasQuiz: true,
            hasLab: false,
          },
          {
            id: id(2),
            title: "Lesson 2",
            kind: "document",
            hasVideo: false,
            hasSubtitles: false,
            hasNotes: true,
            hasQuiz: false,
            hasLab: false,
          },
        ],
      },
      {
        id: id(102),
        title: "Second",
        lessons: [
          {
            id: id(3),
            title: "Lesson 3",
            kind: "video",
            hasVideo: false,
            hasSubtitles: false,
            hasNotes: false,
            hasQuiz: false,
            hasLab: true,
          },
        ],
      },
    ],
  });
});
