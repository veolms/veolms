/**
 * Undoing a delete through the real API: what the owner removed comes back
 * with Restore, exactly as it was, and only while nothing was written over
 * it since.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_COURSE_INCLUDES } from "@veolms/contracts";
import type {
  CourseIncludeItem,
  CourseSection,
  LearnerLessonNote,
  LessonNoteDraftResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
} from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import { insertDraft } from "../../src/modules/courses/notes/lesson-notes.repository.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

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

function para(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function doc(...blocks: unknown[]) {
  return { schemaVersion: 1, blocks };
}

const notesPath = (course: FlowCourse, index = 0) =>
  `/v1/courses/${course.id}/lessons/${course.lessons[index]!.id}/notes`;

function saveNotes(course: FlowCourse, text: string) {
  return admin.request<LessonNoteDraftResponse>(
    "PUT",
    `${notesPath(course)}/draft`,
    { doc: doc(para(text)) },
  );
}

function readNotes(client: FlowClient, course: FlowCourse) {
  return client.get<LearnerLessonNote>(notesPath(course));
}

function restoreNotes(
  course: FlowCourse,
  deletedAt: string | null,
  client: FlowClient = admin,
) {
  return client.post(`${notesPath(course)}/restore`, { deletedAt });
}

async function editorHasNotes(course: FlowCourse) {
  const editor = ok(
    await admin.get<{ sections: CourseSection[] }>(
      `/v1/courses/${course.id}/editor`,
    ),
  );
  return editor.sections.flatMap((section) =>
    (section.lessons ?? []).map((lesson) => lesson.hasNotes),
  );
}

await test("deleted notes come back with Restore, the published copy too", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const visitor = flow.visitor();

  ok(await saveNotes(course, "Keep these words"));
  ok(await admin.post(`${notesPath(course)}/publish`, {}));
  const draftBefore = ok(
    await admin.get<LessonNoteDraftResponse>(`${notesPath(course)}/draft`),
  );
  const readBefore = ok(await readNotes(visitor, course));
  assert.deepEqual(await editorHasNotes(course), [true]);

  const removed = ok(
    await admin.request<{ success: true; deletedAt: string | null }>(
      "DELETE",
      `${notesPath(course)}/draft`,
    ),
  );
  assert.ok(removed.deletedAt);
  failsWith(await readNotes(visitor, course), 404, "NOTES_NOT_PUBLISHED");
  failsWith(
    await admin.get(`${notesPath(course)}/draft`),
    404,
    "NOTES_NOT_FOUND",
  );
  assert.deepEqual(await editorHasNotes(course), [false]);

  ok(await restoreNotes(course, removed.deletedAt));
  const draftAfter = ok(
    await admin.get<LessonNoteDraftResponse>(`${notesPath(course)}/draft`),
  );
  assert.deepEqual(draftAfter, draftBefore);
  assert.deepEqual(ok(await readNotes(visitor, course)), readBefore);
  assert.deepEqual(await editorHasNotes(course), [true]);
});

await test("notes written again after a delete are new notes and are not restored over", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const visitor = flow.visitor();

  ok(await saveNotes(course, "Old words"));
  ok(await admin.post(`${notesPath(course)}/publish`, {}));
  const removed = ok(
    await admin.request<{ success: true; deletedAt: string | null }>(
      "DELETE",
      `${notesPath(course)}/draft`,
    ),
  );

  const fresh = ok(await saveNotes(course, "New words"));
  assert.equal(fresh.status, "draft");
  assert.equal(fresh.publishedAt, null);
  failsWith(await readNotes(visitor, course), 404, "NOTES_NOT_PUBLISHED");

  failsWith(
    await restoreNotes(course, removed.deletedAt),
    409,
    "CHANGED_SINCE",
  );
  const draft = ok(
    await admin.get<LessonNoteDraftResponse>(`${notesPath(course)}/draft`),
  );
  assert.deepEqual(draft, fresh);
});

await test("a learner cannot restore notes", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  ok(await saveNotes(course, "Words"));
  const removed = ok(
    await admin.request<{ success: true; deletedAt: string | null }>(
      "DELETE",
      `${notesPath(course)}/draft`,
    ),
  );
  const { client } = await signedUpLearner(flow);
  assert.equal(
    (await restoreNotes(course, removed.deletedAt, client)).status,
    403,
  );
  failsWith(
    await admin.get(`${notesPath(course)}/draft`),
    404,
    "NOTES_NOT_FOUND",
  );
});

await test("a save with a stale stamp after a delete is refused, a first save is not", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const first = ok(await saveNotes(course, "Loaded in an editor"));
  ok(await admin.request("DELETE", `${notesPath(course)}/draft`));

  const stale = await admin.request("PUT", `${notesPath(course)}/draft`, {
    doc: doc(para("From the stale editor")),
    expectedUpdatedAt: first.updatedAt,
  });
  failsWith(stale, 409, "NOTES_CHANGED");
  failsWith(
    await admin.get(`${notesPath(course)}/draft`),
    404,
    "NOTES_NOT_FOUND",
  );

  const fresh = ok(await saveNotes(course, "A first save"));
  assert.equal(fresh.status, "draft");
});

await test("a first save never overwrites live notes it raced with", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  ok(await saveNotes(course, "Winner"));
  ok(await admin.post(`${notesPath(course)}/publish`, {}));
  const before = ok(
    await admin.get<LessonNoteDraftResponse>(`${notesPath(course)}/draft`),
  );

  const inserted = await insertDraft(flow.database, {
    lessonId: course.lessons[0]!.id,
    doc: doc(para("Loser")) as never,
    plainText: "Loser",
    updatedBy: FLOW_ADMIN.id,
    updatedAt: new Date(),
  });
  assert.equal(inserted, false);
  const after = ok(
    await admin.get<LessonNoteDraftResponse>(`${notesPath(course)}/draft`),
  );
  assert.deepEqual(after, before);
  assert.equal(after.status, "published");
});

const includesPath = (course: FlowCourse) =>
  `/v1/courses/${course.id}/includes`;

async function addIncludes(course: FlowCourse, texts: string[]) {
  const made: CourseIncludeItem[] = [];
  for (const [index, text] of texts.entries()) {
    made.push(
      ok(
        await admin.post<CourseIncludeItem>(includesPath(course), {
          text,
          detail: `About ${text}`,
          icon: "star",
          color: "#112233",
          position: index,
        }),
        201,
      ),
    );
  }
  return made;
}

async function listIncludes(client: FlowClient, course: FlowCourse) {
  return ok(
    await client.get<{ items: CourseIncludeItem[] }>(includesPath(course)),
  ).items;
}

async function editorIncludes(course: FlowCourse) {
  const editor = ok(
    await admin.get<{ includes: CourseIncludeItem[] }>(
      `/v1/courses/${course.id}/editor`,
    ),
  );
  return editor.includes;
}

await test("a deleted highlight line comes back with its id, words and place", async () => {
  const course = await createCourse(flow);
  const visitor = flow.visitor();
  const [first, middle, last] = await addIncludes(course, [
    "One",
    "Two",
    "Three",
  ]);

  ok(await admin.request("DELETE", `${includesPath(course)}/${middle!.id}`));
  assert.deepEqual(
    (await listIncludes(visitor, course)).map((line) => line.id),
    [first!.id, last!.id],
  );
  assert.deepEqual(
    (await editorIncludes(course)).map((line) => line.id),
    [first!.id, last!.id],
  );

  ok(await admin.post(`${includesPath(course)}/${middle!.id}/restore`, {}));
  const after = await listIncludes(visitor, course);
  assert.equal(after.length, 3);
  assert.deepEqual(after[1], middle);
  assert.deepEqual(await editorIncludes(course), after);
});

await test("restoring a highlight line whose place was taken moves later lines down", async () => {
  const course = await createCourse(flow);
  const [first, middle, last] = await addIncludes(course, [
    "One",
    "Two",
    "Three",
  ]);

  ok(await admin.request("DELETE", `${includesPath(course)}/${middle!.id}`));
  const added = ok(
    await admin.post<CourseIncludeItem>(includesPath(course), {
      text: "Newer",
      position: 1,
    }),
    201,
  );

  ok(await admin.post(`${includesPath(course)}/${middle!.id}/restore`, {}));
  const after = await listIncludes(admin, course);
  assert.deepEqual(
    after.map((line) => [line.id, line.position]),
    [
      [first!.id, 0],
      [middle!.id, 1],
      [added.id, 2],
      [last!.id, 3],
    ],
  );
});

await test("restoring a highlight line that is not deleted does nothing", async () => {
  const course = await createCourse(flow);
  const lines = await addIncludes(course, ["One", "Two"]);
  ok(await admin.post(`${includesPath(course)}/${lines[0]!.id}/restore`, {}));
  assert.deepEqual(await listIncludes(admin, course), lines);
});

await test("a learner cannot restore a highlight line", async () => {
  const course = await createCourse(flow);
  const [line] = await addIncludes(course, ["One"]);
  ok(await admin.request("DELETE", `${includesPath(course)}/${line!.id}`));
  const { client } = await signedUpLearner(flow);
  assert.equal(
    (await client.post(`${includesPath(course)}/${line!.id}/restore`, {}))
      .status,
    403,
  );
  assert.deepEqual(await listIncludes(admin, course), []);
});

await test("restoring a highlight line of a deleted course is refused as PARENT_DELETED", async () => {
  const course = await createCourse(flow);
  const [line] = await addIncludes(course, ["One"]);
  ok(await admin.request("DELETE", `${includesPath(course)}/${line!.id}`));
  const { client } = await signedUpLearner(flow);
  await flow.database
    .updateTable("courses")
    .set({ deleted_at: new Date() })
    .where("id", "=", course.id)
    .execute();

  failsWith(
    await admin.post(`${includesPath(course)}/${line!.id}/restore`, {}),
    409,
    "PARENT_DELETED",
  );
  assert.equal(
    (await client.post(`${includesPath(course)}/${line!.id}/restore`, {}))
      .status,
    403,
  );
});

await test("a restored highlight line may go past the cap on purpose", async () => {
  const course = await createCourse(flow);
  const lines = await addIncludes(
    course,
    Array.from({ length: MAX_COURSE_INCLUDES }, (_, index) => `Line ${index}`),
  );
  ok(await admin.request("DELETE", `${includesPath(course)}/${lines[0]!.id}`));
  ok(await admin.post(includesPath(course), { text: "Replacement" }), 201);
  ok(await admin.post(`${includesPath(course)}/${lines[0]!.id}/restore`, {}));
  const shown = await listIncludes(admin, course);
  assert.equal(shown.length, MAX_COURSE_INCLUDES + 1);
  assert.ok(shown.some((line) => line.id === lines[0]!.id));
});

await test("restoring notes of a deleted lesson or course is refused as PARENT_DELETED", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  ok(await saveNotes(course, "Words"));
  const removed = ok(
    await admin.request<{ success: true; deletedAt: string | null }>(
      "DELETE",
      `${notesPath(course)}/draft`,
    ),
  );
  await flow.database
    .updateTable("course_lessons")
    .set({ deleted_at: new Date() })
    .where("id", "=", course.lessons[0]!.id)
    .execute();
  failsWith(
    await restoreNotes(course, removed.deletedAt),
    409,
    "PARENT_DELETED",
  );

  await flow.database
    .updateTable("course_lessons")
    .set({ deleted_at: null })
    .where("id", "=", course.lessons[0]!.id)
    .execute();
  await flow.database
    .updateTable("courses")
    .set({ deleted_at: new Date() })
    .where("id", "=", course.id)
    .execute();
  failsWith(
    await restoreNotes(course, removed.deletedAt),
    409,
    "PARENT_DELETED",
  );
});

const curriculumPath = (course: FlowCourse) => `/v1/courses/${course.id}`;

async function editorSections(course: FlowCourse) {
  const editor = ok(
    await admin.get<{ sections: CourseSection[] }>(
      `${curriculumPath(course)}/editor`,
    ),
  );
  return editor.sections;
}

async function editorLessonIds(course: FlowCourse) {
  return (await editorSections(course)).flatMap((section) =>
    (section.lessons ?? []).map((lesson) => lesson.id),
  );
}

async function editorResourceIds(course: FlowCourse) {
  return (await editorSections(course)).flatMap((section) =>
    (section.lessons ?? []).flatMap((lesson) =>
      (lesson.resources ?? []).map((resource) => resource.id),
    ),
  );
}

/** Attaches a file to a lesson straight in the database, as an upload would. */
async function addResource(lessonId: string, position: number) {
  const mediaId = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id: mediaId,
      owner_id: FLOW_ADMIN.id,
      type: "document",
      storage_provider: "s3",
      storage_key: `protected/media/${mediaId}.pdf`,
      original_filename: `file-${position}.pdf`,
      mime_type: "application/pdf",
      size_bytes: 10,
      width: null,
      height: null,
      duration_seconds: null,
      metadata: JSON.stringify({}),
      status: "uploaded",
      upload_id: null,
      upload_part_size: null,
    })
    .execute();
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("lesson_resources")
    .values({
      id,
      lesson_id: lessonId,
      media_asset_id: mediaId,
      title: `File ${position}`,
      description: null,
      position,
      deleted_at: null,
    })
    .execute();
  return id;
}

await test("a restored section brings back the lessons deleted with it, not one deleted before", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const [first, second] = course.lessons;
  const sectionId = (await editorSections(course))[0]!.id;

  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${first!.id}`,
    ),
  );
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/sections/${sectionId}`,
    ),
  );
  assert.deepEqual(await editorLessonIds(course), []);

  ok(
    await admin.post(
      `${curriculumPath(course)}/sections/${sectionId}/restore`,
      {},
    ),
  );
  assert.equal((await editorSections(course)).length, 1);
  assert.deepEqual(await editorLessonIds(course), [second!.id]);
});

await test("a restored lesson comes back with its resources, not one removed before", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{}, {}],
  });
  const lessonId = course.lessons[0]!.id;
  const kept = await addResource(lessonId, 1);
  const removedEarlier = await addResource(lessonId, 2);
  const { client } = await signedUpLearner(flow);
  assert.equal((await enrollForFree(client, course)).status, 200);
  ok(
    await client.post(`/v1/learning-progress/${course.slug}/batch`, {
      items: [{ lessonId, progressPercent: 100, positionSeconds: 600 }],
      watchedSeconds: 30,
      timeZone: "Asia/Kolkata",
    }),
  );
  const learnerProgress = async () =>
    ok(
      await client.get<{
        lessons: { lessonId: string; progressPercent: number }[];
      }>(`/v1/learning-progress/${course.slug}`),
    ).lessons.find((lesson) => lesson.lessonId === lessonId)?.progressPercent;
  assert.equal(await learnerProgress(), 100);

  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/resources/${removedEarlier}`,
    ),
  );
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${lessonId}`,
    ),
  );
  assert.deepEqual(await editorResourceIds(course), []);

  ok(
    await admin.post(
      `${curriculumPath(course)}/lessons/${lessonId}/restore`,
      {},
    ),
  );
  assert.ok((await editorLessonIds(course)).includes(lessonId));
  assert.deepEqual(await editorResourceIds(course), [kept]);
  assert.equal(await learnerProgress(), 100);
});

await test("a lesson or resource inside something deleted is refused", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const [first, second] = course.lessons;
  const sectionId = (await editorSections(course))[0]!.id;
  const resourceId = await addResource(first!.id, 1);

  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${first!.id}`,
    ),
  );
  failsWith(
    await admin.post(
      `${curriculumPath(course)}/resources/${resourceId}/restore`,
      {},
    ),
    409,
    "PARENT_DELETED",
  );

  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${second!.id}`,
    ),
  );
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/sections/${sectionId}`,
    ),
  );
  failsWith(
    await admin.post(
      `${curriculumPath(course)}/lessons/${second!.id}/restore`,
      {},
    ),
    409,
    "PARENT_DELETED",
  );
  assert.deepEqual(await editorLessonIds(course), []);
});

await test("restoring needs the delete permission", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const [first, second] = course.lessons;
  const resourceId = await addResource(first!.id, 1);
  const sectionId = (await editorSections(course))[0]!.id;
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/resources/${resourceId}`,
    ),
  );
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${second!.id}`,
    ),
  );
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/sections/${sectionId}`,
    ),
  );

  const { client } = await signedUpLearner(flow);
  for (const path of [
    `/sections/${sectionId}/restore`,
    `/lessons/${second!.id}/restore`,
    `/resources/${resourceId}/restore`,
  ]) {
    assert.equal(
      (await client.post(`${curriculumPath(course)}${path}`, {})).status,
      403,
    );
  }
  assert.deepEqual(await editorLessonIds(course), []);
});

await flow.close();
