/**
 * The Edit lesson page through the real API: a lesson's details carry a
 * version, and a save made from an older copy is refused instead of
 * overwriting what was saved since.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type {
  CourseEditorDataResponse,
  LessonContentsResponse,
} from "@veolms/contracts";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failsWith(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  assert.equal(response.body.error?.code, code);
}

async function editorLesson(courseId: string, lessonId: string) {
  const response = await admin.get<CourseEditorDataResponse>(
    `/v1/courses/${courseId}/editor`,
  );
  assert.equal(response.status, 200);
  const data = response.body.data!;
  const lesson = data.sections
    .flatMap((section) => section.lessons ?? [])
    .find((candidate) => candidate.id === lessonId)!;
  return {
    lesson,
    courseVersion: data.course.version,
    sectionId: data.sections[0]!.id,
  };
}

await describe("lesson details version", async () => {
  await test("a save from an older copy is refused, and a media-only write or a reorder keeps the version", async () => {
    const course = await createCourse(flow, {
      lessons: [{ video: "ready" }, { video: "ready" }],
    });
    const first = course.lessons[0]!;
    const url = `/v1/courses/${course.id}/lessons/${first.id}`;
    const patch = (payload: Record<string, unknown>) =>
      admin.patch<{ success: boolean; detailsVersion: number }>(url, payload);

    assert.equal(
      (await editorLesson(course.id, first.id)).lesson.detailsVersion,
      0,
    );

    const saved = await patch({
      title: "First save",
      expectedDetailsVersion: 0,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.data?.detailsVersion, 1);

    // A second save from the same older copy is refused and changes nothing.
    failsWith(
      await patch({ title: "Stale save", expectedDetailsVersion: 0 }),
      409,
      "LESSON_CHANGED",
    );
    assert.equal(
      (await editorLesson(course.id, first.id)).lesson.title,
      "First save",
    );

    // Text bumps the version.
    const written = await admin.put<LessonContentsResponse>(
      `${url}/contents/document`,
      { body: "x", expectedDetailsVersion: 1 },
    );
    assert.equal(written.status, 200);
    assert.equal(written.body.data?.detailsVersion, 2);

    // A text save from an older copy is refused and the text is kept.
    failsWith(
      await admin.put(`${url}/contents/document`, {
        body: "stale",
        expectedDetailsVersion: 0,
      }),
      409,
      "LESSON_CHANGED",
    );
    const kept = (await editorLesson(course.id, first.id)).lesson;
    assert.equal(
      kept.contents?.find((c) => c.contentType === "document")?.body,
      "x",
    );
    assert.equal(kept.detailsVersion, 2);

    // A file alone does not.
    const media = await admin.put<LessonContentsResponse>(
      `${url}/contents/video`,
      { mediaId: first.mediaId },
    );
    // 202: a video attached is processed, which is not a save of details.
    assert.equal(media.status, 202);
    assert.equal(media.body.data?.detailsVersion, 2);

    // Neither does moving lessons around.
    const { courseVersion, sectionId } = await editorLesson(
      course.id,
      first.id,
    );
    const reordered = await admin.post(
      `/v1/courses/${course.id}/sections/${sectionId}/lessons/reorder`,
      {
        orderedLessonIds: [course.lessons[1]!.id, first.id],
        version: courseVersion,
      },
    );
    assert.equal(reordered.status, 200);
    assert.equal(
      (await editorLesson(course.id, first.id)).lesson.detailsVersion,
      2,
    );

    const next = await patch({ title: "Third", expectedDetailsVersion: 2 });
    assert.equal(next.status, 200);
    assert.equal(next.body.data?.detailsVersion, 3);
  });

  await test("a save that names no version still works", async () => {
    const course = await createCourse(flow, { lessons: [{}] });
    const lessonId = course.lessons[0]!.id;
    const response = await admin.patch<{ detailsVersion: number }>(
      `/v1/courses/${course.id}/lessons/${lessonId}`,
      { title: "Old caller" },
    );
    assert.equal(response.status, 200);
    assert.equal(response.body.data?.detailsVersion, 1);
  });
});

await flow.close();
