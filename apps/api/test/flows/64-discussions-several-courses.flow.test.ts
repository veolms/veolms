/**
 * The Discussions page's course filter with several courses through the
 * real API: `courseIds` (comma-separated) lists only those courses'
 * discussions, counts them, keeps every course in the filter's own list,
 * and one id behaves as `courseId`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const courses = await Promise.all(
  ["Several Courses A", "Several Courses B", "Several Courses C"].map((title) =>
    createCourse(flow, { title, pricing: "free" }),
  ),
);

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

interface WorkspacePage {
  items: { id: string; courseId: string }[];
  courses: { id: string }[];
  total?: number;
}

async function list(query: string): Promise<WorkspacePage> {
  return ok<WorkspacePage>(
    await admin.get<WorkspacePage>(`/v1/discussions/workspace?${query}`),
  );
}

/** Two comments in each course. */
for (const course of courses) {
  const lessonId = course.lessons[0]!.id;
  for (let n = 1; n <= 2; n += 1) {
    ok(
      await admin.post(`/v1/courses/${course.id}/lessons/${lessonId}/threads`, {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: `${course.title} comment ${n}`,
        visibility: "public",
      }),
      201,
    );
  }
}
const [a, b, c] = courses.map((course) => course.id) as [
  string,
  string,
  string,
];

await test("Two courses list only their discussions, and count them", async () => {
  const page = await list(`tab=comments&page=1&limit=20&courseIds=${a},${b}`);
  assert.equal(page.total, 4);
  assert.equal(page.items.length, 4);
  assert.ok(page.items.every((item) => [a, b].includes(item.courseId)));
});

await test("The filter's own list still holds every course", async () => {
  const page = await list(`tab=comments&page=1&limit=20&courseIds=${a},${b}`);
  const listed = page.courses.map((course) => course.id);
  for (const id of [a, b, c]) assert.ok(listed.includes(id));
});

await test("One id in courseIds is the same as courseId", async () => {
  const several = await list(`tab=comments&page=1&limit=20&courseIds=${c}`);
  const single = await list(`tab=comments&page=1&limit=20&courseId=${c}`);
  assert.equal(several.total, 2);
  assert.deepEqual(
    several.items.map((item) => item.id),
    single.items.map((item) => item.id),
  );
});

await test("A course that does not exist is refused", async () => {
  const missing = "00000000-0000-4000-8000-0000000000aa";
  const response = await admin.get(
    `/v1/discussions/workspace?tab=comments&courseIds=${a},${missing}`,
  );
  assert.equal(response.status, 404);
  const badId = await admin.get(
    `/v1/discussions/workspace?tab=comments&courseIds=${a},not-an-id`,
  );
  assert.equal(badId.status, 400);
});

await flow.close();
