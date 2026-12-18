/**
 * Undoing a delete through the real API: what the owner removed comes back
 * with Restore, exactly as it was, and only while nothing was written over
 * it since.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sql, type Transaction } from "kysely";

import { MAX_COURSE_INCLUDES } from "@veolms/contracts";
import type {
  CourseIncludeItem,
  CourseSection,
  LearnerLessonNote,
  LessonNoteDraftResponse,
  Quiz,
  QuizAssignment,
  ThingUses,
} from "@veolms/contracts";
import { grantPlatformRole, type Database } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";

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

/** A quiz with two questions, never published. */
async function newQuiz(title: string): Promise<Quiz> {
  const question = (prompt: string, right: string, wrong: string) => ({
    questionType: "single_choice",
    prompt,
    points: 1,
    options: [
      { text: right, isCorrect: true },
      { text: wrong, isCorrect: false },
    ],
  });
  return ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title,
      questions: [
        question("2 + 2 = ?", "4", "5"),
        question("3 + 3 = ?", "6", "7"),
      ],
    }),
    201,
  );
}

async function readQuiz(quizId: string) {
  return ok(await admin.get<Quiz>(`/v1/quizzes/${quizId}`));
}

function deleteQuestion(quizId: string, questionId: string) {
  return admin.request(
    "DELETE",
    `/v1/quizzes/${quizId}/questions/${questionId}`,
  );
}

function restoreQuestion(quizId: string, questionId: string) {
  return admin.post(
    `/v1/quizzes/${quizId}/questions/${questionId}/restore`,
    {},
  );
}

async function lessonContentType(course: FlowCourse, lessonId: string) {
  return (await editorSections(course))
    .flatMap((section) => section.lessons ?? [])
    .find((lesson) => lesson.id === lessonId)?.contentType;
}

await test("a deleted quiz comes back attached as it was", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const lessonId = course.lessons[1]!.id;
  const { client: learner } = await signedUpLearner(flow, "quizrestore");
  assert.equal((await enrollForFree(learner, course)).status, 200);

  // A quiz lesson, as the older course editor made them.
  ok(
    await admin.patch(`${curriculumPath(course)}/lessons/${lessonId}`, {
      contentType: "quiz",
    }),
  );
  const quiz = await newQuiz("Comes back attached");
  const published = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/publish`),
  );
  const version = published.versions.find((v) => v.publishedAt)!;
  const attached = ok(
    await admin.post<QuizAssignment>(
      `/v1/courses/${course.id}/lessons/${lessonId}/quiz-assignment`,
      { quizVersionId: version.id, passPercentage: 80 },
    ),
    201,
  );
  assert.equal(await lessonContentType(course, lessonId), "quiz");

  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  assert.equal(await lessonContentType(course, lessonId), "video");

  const {
    id: _oldId,
    quizId: _quizId,
    courseId: _courseId,
    ...shown
  } = attached;
  ok(
    await admin.post(`/v1/quizzes/${quiz.id}/restore`, {
      assignments: [shown],
    }),
  );

  const restored = await readQuiz(quiz.id);
  assert.equal(restored.status, "published");
  assert.equal(await lessonContentType(course, lessonId), "quiz");
  assert.equal(restored.assignments.length, 1);
  const { id: newId, ...again } = restored.assignments[0]!;
  const { id: _attachedId, ...before } = attached;
  assert.deepEqual(again, before);
  assert.equal(again.passPercentage, 80);

  const started = await learner.post(
    `/v1/quiz-assignments/${newId}/attempts`,
    {},
  );
  assert.equal(started.status, 201, JSON.stringify(started.body));
});

await test("a draft quiz restored is a draft", async () => {
  const quiz = await newQuiz("Never published");
  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  assert.equal((await admin.get(`/v1/quizzes/${quiz.id}`)).status, 404);

  ok(await admin.post(`/v1/quizzes/${quiz.id}/restore`, {}));
  const restored = await readQuiz(quiz.id);
  assert.equal(restored.status, "draft");
  assert.deepEqual(restored.editableVersion, quiz.editableVersion);
});

await test("a deleted question comes back while its draft is not published", async () => {
  const quiz = await newQuiz("Question comes back");
  const question = quiz.editableVersion!.questions[0]!;

  ok(await deleteQuestion(quiz.id, question.id));
  assert.deepEqual(
    (await readQuiz(quiz.id)).editableVersion!.questions.map((q) => q.id),
    [quiz.editableVersion!.questions[1]!.id],
  );

  ok(await restoreQuestion(quiz.id, question.id));
  const after = (await readQuiz(quiz.id)).editableVersion!.questions;
  assert.deepEqual(after, quiz.editableVersion!.questions);
});

await test("after Publish the deleted question stays deleted", async () => {
  const quiz = await newQuiz("Published since");
  const question = quiz.editableVersion!.questions[0]!;

  ok(await deleteQuestion(quiz.id, question.id));
  ok(await admin.post(`/v1/quizzes/${quiz.id}/publish`));

  failsWith(
    await restoreQuestion(quiz.id, question.id),
    409,
    "PUBLISHED_SINCE",
  );
  assert.equal((await readQuiz(quiz.id)).editableVersion!.questions.length, 1);
});

await test("a question deleted from a published quiz is restored on its draft", async () => {
  const quiz = await newQuiz("Published question");
  const published = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/publish`),
  );
  const question = published.editableVersion!.questions[0]!;

  // Deleting by the published id makes a draft without it.
  ok(await deleteQuestion(quiz.id, question.id));
  const draft = (await readQuiz(quiz.id)).editableVersion!;
  assert.equal(draft.publishedAt, null);
  assert.deepEqual(
    draft.questions.map((q) => q.prompt),
    ["3 + 3 = ?"],
  );

  ok(await restoreQuestion(quiz.id, question.id));
  const after = (await readQuiz(quiz.id)).editableVersion!;
  assert.equal(after.id, draft.id);
  const strip = (q: Quiz["editableVersion"] & object) =>
    q.questions.map(({ id: _id, options, ...rest }) => ({
      ...rest,
      options: options.map(({ id: _optionId, ...option }) => option),
    }));
  assert.deepEqual(strip(after), strip(published.editableVersion!));
});

/** A published `sum` lab on the course's second lecture. */
const SUM_LAB = {
  statement: "Write `sum(a, b)` that returns the sum of `a` and `b`.",
  starterFiles: [{ path: "index.js", content: "function sum(a, b) {\n}\n" }],
  solutionFiles: [
    { path: "index.js", content: "function sum(a, b) {\n  return a + b;\n}\n" },
  ],
  entry: { file: "index.js", name: "sum" },
  tests: {
    format: "cases",
    cases: [
      {
        id: "t1",
        name: "Adds",
        args: [2, 3],
        expected: 5,
        compare: "deepEqual",
        hidden: false,
      },
    ],
  },
};

interface LabAssignment {
  id: string;
  exerciseId: string;
  exerciseVersionId: string | null;
  lessonId: string | null;
  required: boolean;
  noteOnly: boolean;
  solutionPolicy: "after_pass" | "after_failed_submits" | "always" | "never";
  solutionAfterFailedSubmits: number;
}

async function newLab(course: FlowCourse, title: string, noteOnly = false) {
  const created = ok(
    await admin.post<{ id: string }>(
      `/v1/courses/${course.id}/coding-exercises`,
      {
        lessonId: course.lessons[1]!.id,
        title,
        kind: "function",
        noteOnly,
      },
    ),
    201,
  );
  const written = ok(
    await admin.patch<{ editable: { suiteHash: string } }>(
      `/v1/coding-exercises/${created.id}`,
      SUM_LAB,
    ),
  );
  ok(
    await admin.post(`/v1/coding-exercises/${created.id}/publish`, {
      suiteHash: written.editable.suiteHash,
      solutionPassed: true,
      starterFailed: true,
    }),
  );
  return created.id;
}

async function readLab(exerciseId: string) {
  return ok(
    await admin.get<{ assignments: LabAssignment[] }>(
      `/v1/coding-exercises/${exerciseId}`,
    ),
  );
}

/** What the page that deletes a lab sends back to restore it. */
function linksOf(assignments: LabAssignment[]) {
  return assignments.map(
    ({
      lessonId,
      exerciseVersionId,
      required,
      noteOnly,
      solutionPolicy,
      solutionAfterFailedSubmits,
    }) => ({
      lessonId,
      exerciseVersionId,
      required,
      noteOnly,
      solutionPolicy,
      solutionAfterFailedSubmits,
    }),
  );
}

function restoreLab(
  exerciseId: string,
  links: ReturnType<typeof linksOf>,
  client: FlowClient = admin,
) {
  return client.post(`/v1/coding-exercises/${exerciseId}/restore`, { links });
}

function lecturePractice(client: FlowClient, course: FlowCourse) {
  return client.get<{
    items: { assignmentId: string; title: string }[];
  }>(`/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/practice`);
}

await test("a deleted lab comes back on its lecture", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Add two numbers");
  const { client: learner } = await signedUpLearner(flow);
  await enrollForFree(learner, course);
  const before = (await readLab(exerciseId)).assignments;
  assert.equal(before.length, 1);

  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  assert.deepEqual(ok(await lecturePractice(learner, course)).items, []);

  ok(await restoreLab(exerciseId, linksOf(before)));
  const listed = ok(await lecturePractice(learner, course)).items;
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.title, "Add two numbers");
  const after = (await readLab(exerciseId)).assignments;
  assert.equal(after[0]!.exerciseId, exerciseId);
  assert.equal(after[0]!.id, listed[0]!.assignmentId);
  assert.deepEqual(linksOf(after), linksOf(before));
  const opened = await learner.get(
    `/v1/coding-assignments/${listed[0]!.assignmentId}`,
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
});

/** A published quiz attached to lesson 2 of a free course. */
async function attachedQuiz(title: string) {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const lessonId = course.lessons[1]!.id;
  const quiz = await newQuiz(title);
  const published = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/publish`),
  );
  const attached = ok(
    await admin.post<QuizAssignment>(
      `/v1/courses/${course.id}/lessons/${lessonId}/quiz-assignment`,
      { quizVersionId: published.versions.find((v) => v.publishedAt)!.id },
    ),
    201,
  );
  const { id: _id, quizId: _quizId, courseId: _courseId, ...shown } = attached;
  return { course, quiz, shown };
}

await test("a hidden quiz comes back hidden", async () => {
  const quiz = await newQuiz("Hidden");
  const hidden = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/publish`, {
      visibility: "draft",
    }),
  );
  assert.equal(hidden.status, "draft");
  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  ok(await admin.post(`/v1/quizzes/${quiz.id}/restore`, {}));
  assert.equal((await readQuiz(quiz.id)).status, "draft");
});

await test("a restore sends learners no new notice", async () => {
  const { quiz, shown } = await attachedQuiz("No second notice");
  const notices = async () =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select("payload")
        .where("event_type", "=", "quiz.assigned")
        .execute()
    ).filter((row) => (row.payload as { quizId?: string }).quizId === quiz.id)
      .length;
  assert.equal(await notices(), 1);

  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  // The delete drops a notice still waiting to be sent (flow 77).
  assert.equal(await notices(), 0);
  ok(
    await admin.post(`/v1/quizzes/${quiz.id}/restore`, {
      assignments: [shown],
    }),
  );
  assert.equal((await readQuiz(quiz.id)).assignments.length, 1);
  // The restore sends none of its own.
  assert.equal(await notices(), 0);
});

await test("a restore shows again the lesson the delete hid", async () => {
  const { course, quiz, shown } = await attachedQuiz("Hid its lesson");
  const lessonId = course.lessons[1]!.id;
  const lesson = () =>
    flow.database
      .selectFrom("course_lessons")
      .select(["content_type", "is_published"])
      .where("id", "=", lessonId)
      .executeTakeFirstOrThrow();
  // As the editor leaves a lesson that holds only a quiz.
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz", content_media_id: null })
    .where("id", "=", lessonId)
    .execute();
  assert.deepEqual(await lesson(), {
    content_type: "quiz",
    is_published: true,
  });

  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  // Left with nothing in it, the lesson is hidden from learners.
  assert.deepEqual(await lesson(), {
    content_type: "video",
    is_published: false,
  });
  ok(
    await admin.post(`/v1/quizzes/${quiz.id}/restore`, {
      assignments: [shown],
    }),
  );
  assert.deepEqual(await lesson(), {
    content_type: "quiz",
    is_published: true,
  });
});

await test("a restore brings back the same link to the lesson", async () => {
  const { quiz, shown } = await attachedQuiz("Same link");
  const before = (await readQuiz(quiz.id)).assignments.map((a) => a.id);
  assert.equal(before.length, 1);

  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  ok(
    await admin.post(`/v1/quizzes/${quiz.id}/restore`, {
      assignments: [shown],
    }),
  );
  // The learners' attempts stay on it.
  assert.deepEqual(
    (await readQuiz(quiz.id)).assignments.map((a) => a.id),
    before,
  );
});

/** Makes the second lesson hold only a quiz, as the editor leaves it. */
async function emptyQuizLesson(lessonId: string) {
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz", content_media_id: null })
    .where("id", "=", lessonId)
    .execute();
}

function lessonRow(lessonId: string) {
  return flow.database
    .selectFrom("course_lessons")
    .select(["content_type", "is_published"])
    .where("id", "=", lessonId)
    .executeTakeFirstOrThrow();
}

await test("a lesson changed after the delete is a quiz lesson again after the restore", async () => {
  const { course, quiz, shown } = await attachedQuiz("Renamed meanwhile");
  const lessonId = course.lessons[1]!.id;
  await emptyQuizLesson(lessonId);

  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  // Another Save in between touches the lesson.
  await flow.database
    .updateTable("course_lessons")
    .set({ updated_at: new Date(Date.now() + 5000) })
    .where("id", "=", lessonId)
    .execute();
  ok(
    await admin.post(`/v1/quizzes/${quiz.id}/restore`, {
      assignments: [shown],
    }),
  );
  assert.equal((await lessonRow(lessonId)).content_type, "quiz");
  assert.equal((await readQuiz(quiz.id)).assignments.length, 1);
});

await test("a restore sent without the links still brings them and the lesson back", async () => {
  const { course, quiz } = await attachedQuiz("Stale page");
  const lessonId = course.lessons[1]!.id;
  await emptyQuizLesson(lessonId);

  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  assert.equal((await lessonRow(lessonId)).is_published, false);
  ok(await admin.post(`/v1/quizzes/${quiz.id}/restore`, { assignments: [] }));
  assert.deepEqual(await lessonRow(lessonId), {
    content_type: "quiz",
    is_published: true,
  });
  assert.equal((await readQuiz(quiz.id)).assignments.length, 1);
});

await test("deleted notes or a deleted lab do not keep a lesson from being hidden", async () => {
  const withNotes = await attachedQuiz("Notes gone");
  const notesLesson = withNotes.course.lessons[1]!.id;
  await emptyQuizLesson(notesLesson);
  ok(
    await admin.request("PUT", `${notesPath(withNotes.course, 1)}/draft`, {
      doc: doc(para("Short-lived")),
    }),
  );
  ok(await admin.post(`${notesPath(withNotes.course, 1)}/publish`, {}));
  ok(await admin.request("DELETE", `${notesPath(withNotes.course, 1)}/draft`));
  ok(await admin.request("DELETE", `/v1/quizzes/${withNotes.quiz.id}`));
  assert.equal((await lessonRow(notesLesson)).is_published, false);

  const withLab = await attachedQuiz("Lab gone");
  const labLesson = withLab.course.lessons[1]!.id;
  await emptyQuizLesson(labLesson);
  const exerciseId = await newLab(withLab.course, "Gone lab");
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(await admin.request("DELETE", `/v1/quizzes/${withLab.quiz.id}`));
  assert.equal((await lessonRow(labLesson)).is_published, false);
});

await test("a double restore is a no-op", async () => {
  const { quiz, shown } = await attachedQuiz("Sent twice");
  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  const restore = () =>
    admin.post(`/v1/quizzes/${quiz.id}/restore`, { assignments: [shown] });
  const [first, second] = await Promise.all([restore(), restore()]);
  ok(first);
  ok(second);
  assert.equal((await readQuiz(quiz.id)).assignments.length, 1);
});

/**
 * Deletes the first question of a published quiz by its published id, then
 * makes the draft look like one cloned before copies recorded their source.
 */
async function oldDraftWithDeletedQuestion(title: string) {
  const quiz = await newQuiz(title);
  const published = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/publish`),
  );
  const question = published.editableVersion!.questions[0]!;
  ok(await deleteQuestion(quiz.id, question.id));
  const draft = (await readQuiz(quiz.id)).editableVersion!;
  await flow.database
    .updateTable("quiz_questions")
    .set({ configuration: sql`configuration - 'sourceQuestionId'` })
    .where("quiz_version_id", "=", draft.id)
    .execute();
  return { quiz, question, draft };
}

await test("a question deleted from an old draft is found by its place", async () => {
  const { quiz, question } = await oldDraftWithDeletedQuestion("Old draft");
  ok(await restoreQuestion(quiz.id, question.id));
  assert.deepEqual(
    (await readQuiz(quiz.id)).editableVersion!.questions.map((q) => q.prompt),
    ["2 + 2 = ?", "3 + 3 = ?"],
  );
});

await test("a question restore that finds nothing answers 404", async () => {
  const { quiz, question, draft } =
    await oldDraftWithDeletedQuestion("Nothing found");
  await flow.database
    .updateTable("quiz_questions")
    .set({ position: 99, prompt: "Changed" })
    .where("quiz_version_id", "=", draft.id)
    .where("deleted_at", "is not", null)
    .execute();
  failsWith(
    await restoreQuestion(quiz.id, question.id),
    404,
    "QUESTION_NOT_FOUND",
  );
});

await test("a lab restore sent twice, or for a lab not deleted, changes nothing", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Twice");
  const before = (await readLab(exerciseId)).assignments;
  const links = linksOf(before);

  // Not deleted: nothing happens, the placement keeps its id.
  ok(await restoreLab(exerciseId, links));
  assert.deepEqual((await readLab(exerciseId)).assignments, before);

  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(await restoreLab(exerciseId, links));
  const once = (await readLab(exerciseId)).assignments;
  ok(await restoreLab(exerciseId, links));
  assert.deepEqual((await readLab(exerciseId)).assignments, once);
});

await test("a lab restore is refused for a deleted course, a stranger, or bad placements", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const other = await createCourse(flow, { lessons: [{}, {}] });
  const exerciseId = await newLab(course, "Refused");
  const links = linksOf((await readLab(exerciseId)).assignments);
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));

  const { client: learner } = await signedUpLearner(flow);
  assert.equal((await restoreLab(exerciseId, links, learner)).status, 403);
  // A lecture of another course, or placed twice.
  failsWith(
    await restoreLab(exerciseId, [
      { ...links[0]!, lessonId: other.lessons[0]!.id },
    ]),
    404,
    "LESSON_NOT_FOUND",
  );
  failsWith(
    await restoreLab(exerciseId, [links[0]!, links[0]!]),
    400,
    "CODING_RESTORE_DUPLICATE_LINK",
  );

  ok(await admin.delete(`/v1/courses/${course.id}`));
  failsWith(await restoreLab(exerciseId, links), 409, "PARENT_DELETED");
  assert.equal((await restoreLab(exerciseId, links, learner)).status, 403);
});

await test("deleting a lab leaves its updated time as it was", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }, {}] });
  const exerciseId = await newLab(course, "Same time");
  const links = linksOf((await readLab(exerciseId)).assignments);
  const read = async () =>
    ok(
      await admin.get<{ updatedAt: string }>(
        `/v1/coding-exercises/${exerciseId}`,
      ),
    ).updatedAt;
  const before = await read();
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(await restoreLab(exerciseId, links));
  assert.equal(await read(), before);
});

await test("a lab a learner opened or drafted cannot be deleted", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Has learner work");
  const { client: learner } = await signedUpLearner(flow);
  await enrollForFree(learner, course);
  const assignmentId = (await readLab(exerciseId)).assignments[0]!.id;
  const opened = ok(
    await learner.get<{ exercise: { versionId: string } }>(
      `/v1/coding-assignments/${assignmentId}`,
    ),
  );

  ok(
    await learner.put(`/v1/coding-assignments/${assignmentId}/draft`, {
      versionId: opened.exercise.versionId,
      files: [{ path: "index.js", content: "function sum(a, b) {}\n" }],
    }),
  );
  failsWith(
    await admin.delete(`/v1/coding-exercises/${exerciseId}`),
    409,
    "CODING_HAS_LEARNER_WORK",
  );
  assert.equal((await readLab(exerciseId)).assignments.length, 1);
});

await test("a lab restore onto a deleted lesson is refused as PARENT_DELETED", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Lesson gone");
  const links = linksOf((await readLab(exerciseId)).assignments);
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(
    await admin.request(
      "DELETE",
      `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}`,
    ),
  );
  failsWith(await restoreLab(exerciseId, links), 409, "PARENT_DELETED");
});

/** What the delete question asks about a thing of the course. */
function usesOf(
  course: FlowCourse,
  kind: "quiz" | "lab" | "section" | "lesson" | "question",
  id: string,
  client: FlowClient = admin,
) {
  return client.get<ThingUses>(
    `/v1/courses/${course.id}/uses?kind=${kind}&id=${id}`,
  );
}

/** Nothing uses it: every count the answer has. */
const NO_USES: ThingUses = {
  notes: 0,
  lessons: 0,
  lessonsInside: 0,
  quizzes: 0,
  labs: 0,
  resources: 0,
  learnersAnswered: 0,
  learnersWithWork: 0,
  learnersStarted: 0,
};

/** Saves the lesson's notes (not published) with these blocks. */
function saveNoteBlocks(
  lessonId: string,
  course: FlowCourse,
  blocks: unknown[],
) {
  return admin.request(
    "PUT",
    `/v1/courses/${course.id}/lessons/${lessonId}/notes/draft`,
    { doc: doc(...blocks) },
  );
}

/** A learner answers every question of the quiz; submits it unless told not to. */
async function answerQuiz(
  learner: FlowClient,
  assignmentId: string,
  submit = true,
) {
  const attempt = ok(
    await learner.post<{
      id: string;
      questions: { id: string; options: { id: string }[] }[];
    }>(`/v1/quiz-assignments/${assignmentId}/attempts`, {}),
    201,
  );
  ok(
    await learner.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
      answers: attempt.questions.map((question) => ({
        questionId: question.id,
        responseValue: { selectedOptionIds: [question.options[0]!.id] },
      })),
    }),
  );
  if (submit) ok(await learner.post(`/v1/quiz-attempts/${attempt.id}/submit`));
}

/** A published quiz attached to a lesson of the course; its assignment id. */
async function quizOnLesson(
  course: FlowCourse,
  lessonId: string,
  title: string,
) {
  const quiz = await newQuiz(title);
  const published = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/publish`),
  );
  const attached = ok(
    await admin.post<QuizAssignment>(
      `/v1/courses/${course.id}/lessons/${lessonId}/quiz-assignment`,
      { quizVersionId: published.versions.find((v) => v.publishedAt)!.id },
    ),
    201,
  );
  return { quiz: published, assignmentId: attached.id };
}

await test("what uses a quiz is counted for its delete question", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const [first, second, third] = course.lessons;
  const { quiz, assignmentId } = await quizOnLesson(
    course,
    second!.id,
    "Counted quiz",
  );
  for (const lesson of [first!, second!]) {
    ok(
      await saveNoteBlocks(lesson.id, course, [
        { type: "quiz", quizId: quiz.id },
      ]),
    );
  }
  // Notes deleted since are not counted.
  ok(
    await saveNoteBlocks(third!.id, course, [
      { type: "quiz", quizId: quiz.id },
    ]),
  );
  ok(
    await admin.request(
      "DELETE",
      `/v1/courses/${course.id}/lessons/${third!.id}/notes/draft`,
    ),
  );

  for (const label of ["usesquiz1", "usesquiz2", "usesquiz3"]) {
    const { client } = await signedUpLearner(flow, label);
    assert.equal((await enrollForFree(client, course)).status, 200);
    // The third learner started an attempt and never sent it.
    await answerQuiz(client, assignmentId, label !== "usesquiz3");
  }

  assert.deepEqual(ok(await usesOf(course, "quiz", quiz.id)), {
    ...NO_USES,
    lessons: 1,
    notes: 2,
    learnersAnswered: 2,
  });
});

await test("what uses a lab, section, lesson or question is counted", async () => {
  // A lab on lecture 2, linked from that lecture's notes, with one
  // learner's work saved on it.
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const [first, second, third] = course.lessons;
  const exerciseId = await newLab(course, "Counted lab");
  const labAssignmentId = (await readLab(exerciseId)).assignments[0]!.id;
  const labBlock = { type: "lab", assignmentId: labAssignmentId };
  ok(await saveNoteBlocks(second!.id, course, [labBlock]));
  ok(await saveNoteBlocks(third!.id, course, [labBlock]));
  ok(
    await admin.request(
      "DELETE",
      `/v1/courses/${course.id}/lessons/${third!.id}/notes/draft`,
    ),
  );
  const { client: learner, userId } = await signedUpLearner(flow, "useslab");
  assert.equal((await enrollForFree(learner, course)).status, 200);
  const opened = ok(
    await learner.get<{ exercise: { versionId: string } }>(
      `/v1/coding-assignments/${labAssignmentId}`,
    ),
  );
  ok(
    await learner.put(`/v1/coding-assignments/${labAssignmentId}/draft`, {
      versionId: opened.exercise.versionId,
      files: [{ path: "index.js", content: "function sum(a, b) {}\n" }],
    }),
  );
  assert.deepEqual(ok(await usesOf(course, "lab", exerciseId)), {
    ...NO_USES,
    lessons: 1,
    notes: 1,
    learnersWithWork: 1,
  });

  // The section: three lectures, the third deleted with its file. Lecture 1
  // keeps one file and had another removed; lecture 2 has a file, the lab,
  // a quiz and notes, and the learner started it.
  const sectionId = (await editorSections(course))[0]!.id;
  await addResource(first!.id, 1);
  const removedId = await addResource(first!.id, 2);
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/resources/${removedId}`,
    ),
  );
  await addResource(second!.id, 1);
  await addResource(third!.id, 1);
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${third!.id}`,
    ),
  );
  const { quiz, assignmentId } = await quizOnLesson(
    course,
    second!.id,
    "Counted in its lesson",
  );
  await answerQuiz(learner, assignmentId);
  await flow.database
    .insertInto("learning_progress")
    .values({
      id: crypto.randomUUID(),
      user_id: userId,
      course_id: course.id,
      lesson_id: second!.id,
      progress_percent: 40,
      position_seconds: null,
      position_updated_at: null,
    })
    .execute();

  assert.deepEqual(ok(await usesOf(course, "section", sectionId)), {
    ...NO_USES,
    lessonsInside: 2,
    quizzes: 1,
    labs: 1,
    resources: 2,
  });
  assert.deepEqual(ok(await usesOf(course, "lesson", second!.id)), {
    ...NO_USES,
    notes: 1,
    quizzes: 1,
    labs: 1,
    resources: 1,
    learnersStarted: 1,
  });
  const questionId = (await readQuiz(quiz.id)).editableVersion!.questions[0]!
    .id;
  assert.deepEqual(ok(await usesOf(course, "question", questionId)), {
    ...NO_USES,
    learnersAnswered: 1,
  });
});

await test("only course staff can ask what uses a thing", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const sectionId = (await editorSections(course))[0]!.id;

  const { client: learner } = await signedUpLearner(flow, "usesreader");
  assert.equal(
    (await usesOf(course, "section", sectionId, learner)).status,
    403,
  );

  // An instructor of another course.
  const teacher = await signedUpLearner(flow, "usesteacher");
  await grantPlatformRole(flow.database, {
    userId: teacher.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const own = await createCourse(flow, { lessons: [{}] });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: teacher.userId })
    .where("id", "=", own.id)
    .execute();
  const stranger = flow.visitor();
  await stranger.signIn(teacher.learner.email);
  const ownSectionId = (await editorSections(own))[0]!.id;
  ok(await usesOf(own, "section", ownSectionId, stranger));
  assert.equal(
    (await usesOf(course, "section", sectionId, stranger)).status,
    403,
  );
});

await test("staff of another course can't read what uses a quiz", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { quiz } = await quizOnLesson(
    course,
    course.lessons[1]!.id,
    "Not yours",
  );

  const teacher = await signedUpLearner(flow, "usesquizteacher");
  await grantPlatformRole(flow.database, {
    userId: teacher.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const own = await createCourse(flow, { lessons: [{}] });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: teacher.userId })
    .where("id", "=", own.id)
    .execute();
  const instructor = flow.visitor();
  await instructor.signIn(teacher.learner.email);

  failsWith(
    await usesOf(own, "quiz", quiz.id, instructor),
    404,
    "QUIZ_NOT_FOUND",
  );
});

await test("what uses a thing the course does not have answers 404", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const other = await createCourse(flow, { lessons: [{}] });
  const exerciseId = await newLab(course, "Another course's lab");
  const { quiz } = await quizOnLesson(
    course,
    course.lessons[1]!.id,
    "Another course's quiz",
  );
  const sectionId = (await editorSections(course))[0]!.id;

  for (const [kind, id, code] of [
    ["lab", exerciseId, "CODING_EXERCISE_NOT_FOUND"],
    ["section", sectionId, "SECTION_NOT_FOUND"],
    ["lesson", course.lessons[0]!.id, "LESSON_NOT_FOUND"],
    ["quiz", quiz.id, "QUIZ_NOT_FOUND"],
  ] as const) {
    failsWith(await usesOf(other, kind, id), 404, code);
  }
  const unknown = { ...other, id: crypto.randomUUID() };
  failsWith(
    await usesOf(unknown, "section", sectionId),
    404,
    "COURSE_NOT_FOUND",
  );
});

await test("a quiz put in your own note doesn't tell you its uses unless you may delete it", async () => {
  // Another author's published quiz, in no lesson, so a note may show it.
  const quiz = await newQuiz("Someone else's quiz");
  ok(await admin.post(`/v1/quizzes/${quiz.id}/publish`));
  const questionId = (await readQuiz(quiz.id)).editableVersion!.questions[0]!
    .id;

  // An instructor of their own course only, who did not write the quiz.
  const teacher = await signedUpLearner(flow, "usesnoteteacher");
  await grantPlatformRole(flow.database, {
    userId: teacher.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const own = await createCourse(flow, { lessons: [{}] });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: teacher.userId })
    .where("id", "=", own.id)
    .execute();
  const instructor = flow.visitor();
  await instructor.signIn(teacher.learner.email);

  // They put the quiz in their lesson's notes and publish them: their
  // course now shows it.
  const ownNotes = `/v1/courses/${own.id}/lessons/${own.lessons[0]!.id}/notes`;
  ok(
    await instructor.request("PUT", `${ownNotes}/draft`, {
      doc: doc({ type: "quiz", quizId: quiz.id }),
    }),
  );
  ok(await instructor.post(`${ownNotes}/publish`, {}));

  failsWith(
    await usesOf(own, "quiz", quiz.id, instructor),
    404,
    "QUIZ_NOT_FOUND",
  );
  failsWith(
    await usesOf(own, "question", questionId, instructor),
    404,
    "QUESTION_NOT_FOUND",
  );
});

await test("undoing a lab delete keeps the links notes use, so a note still shows the lab", async () => {
  // A lab on lecture 2, shown in that lecture's published notes by its
  // assignment id, and a learner who has the course.
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Lab in a note");
  const before = (await readLab(exerciseId)).assignments;
  const assignmentId = before[0]!.id;
  ok(
    await saveNoteBlocks(course.lessons[1]!.id, course, [
      para("Try the lab below."),
      { type: "lab", assignmentId },
    ]),
  );
  ok(await admin.post(`${notesPath(course, 1)}/publish`, {}));
  const { client: learner } = await signedUpLearner(flow, "notelabundo");
  assert.equal((await enrollForFree(learner, course)).status, 200);

  // Deleted, then restored with what the page that deleted it sends back.
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(await restoreLab(exerciseId, linksOf(before)));

  // The ids the notes point to still resolve, for staff and the learner.
  const after = (await readLab(exerciseId)).assignments;
  assert.deepEqual(
    after.map((assignment) => assignment.id),
    [assignmentId],
  );
  const read = ok(await learner.get<LearnerLessonNote>(notesPath(course, 1)));
  const labIds = read.doc.blocks
    .filter((block) => block.type === "lab")
    .map((block) => (block as { assignmentId: string }).assignmentId);
  assert.deepEqual(labIds, [assignmentId]);
  const opened = ok(
    await learner.get<{ exercise: { id: string; title: string } }>(
      `/v1/coding-assignments/${assignmentId}`,
    ),
  );
  assert.equal(opened.exercise.id, exerciseId);
  assert.equal(opened.exercise.title, "Lab in a note");
});

// --- Review fixes: what a restore must not undo, and what it must wait for ---

/**
 * Sends a request while another transaction holds what the request needs:
 * `hold` runs in a transaction that stays open until the request has had a
 * moment. Says whether the request waited for it, and what it answered once
 * the transaction committed.
 */
async function sentWhileHeld<T>(
  hold: (trx: Transaction<Database>) => Promise<void>,
  send: () => Promise<T>,
) {
  let release = () => {};
  const open = new Promise<void>((resolve) => (release = resolve));
  let locked = () => {};
  const held = new Promise<void>((resolve) => (locked = resolve));
  const transaction = flow.database.transaction().execute(async (trx) => {
    await hold(trx);
    locked();
    await open;
  });
  await held;
  const request = send();
  const waited = await Promise.race([
    request.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 800)),
  ]);
  release();
  await transaction;
  return { waited, response: await request };
}

await test("a lab restore refuses a version that was never published", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Draft version");
  const links = linksOf((await readLab(exerciseId)).assignments);
  // A later edit makes a draft version: learners must never be given it.
  ok(
    await admin.patch(`/v1/coding-exercises/${exerciseId}`, {
      ...SUM_LAB,
      statement: "Write `sum(a, b)` again, a different way.",
    }),
  );
  const draft = await flow.database
    .selectFrom("coding_exercise_versions")
    .select("id")
    .where("exercise_id", "=", exerciseId)
    .where("published_at", "is", null)
    .executeTakeFirstOrThrow();
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  failsWith(
    await restoreLab(exerciseId, [
      { ...links[0]!, exerciseVersionId: draft.id },
    ]),
    400,
    "CODING_VERSION_NOT_PUBLISHED",
  );
  const lab = await flow.database
    .selectFrom("coding_exercises")
    .select("deleted_at")
    .where("id", "=", exerciseId)
    .executeTakeFirstOrThrow();
  assert.ok(lab.deleted_at, "the lab is still deleted");
});

await test("a lab restore never erases learner work that arrived after the delete", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Work arrived");
  const before = (await readLab(exerciseId)).assignments;
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  // A learner's save that was already on its way when the lab was deleted.
  const { userId } = await signedUpLearner(flow);
  await flow.database
    .insertInto("coding_drafts")
    .values({
      user_id: userId,
      assignment_id: before[0]!.id,
      exercise_version_id: before[0]!.exerciseVersionId!,
      files: JSON.stringify([{ path: "index.js", content: "late" }]),
    })
    .execute();

  // The page that deleted the lab saw no placement, so it sends none.
  failsWith(await restoreLab(exerciseId, []), 409, "CODING_HAS_LEARNER_WORK");
  const kept = await flow.database
    .selectFrom("coding_drafts")
    .select("assignment_id")
    .where("assignment_id", "=", before[0]!.id)
    .execute();
  assert.equal(kept.length, 1, "the learner's draft is still there");
});

await test("a lab restore sent without links keeps the placements it has", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "No links sent");
  const before = (await readLab(exerciseId)).assignments;
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(await admin.post(`/v1/coding-exercises/${exerciseId}/restore`, {}));
  assert.deepEqual((await readLab(exerciseId)).assignments, before);
});

await test("deleting a section, lesson, file or quiz again keeps the first deletion time", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{}, {}],
  });
  const sectionId = (await editorSections(course))[0]!.id;
  const lessonId = course.lessons[0]!.id;
  const resourceId = await addResource(lessonId, 1);
  const first = new Date("2026-01-01T10:00:00.000Z");
  const quiz = await newQuiz("Deleted by two tabs");

  // Each delete of a thing another delete is already finishing: the other one
  // has stamped it, and has not committed yet when this request reads it.
  const twice = async (
    stamp: (trx: Transaction<Database>) => Promise<void>,
    send: () => Promise<{ status: number }>,
  ) => {
    const { response } = await sentWhileHeld(stamp, send);
    assert.equal(response.status, 200);
  };
  await twice(
    async (trx) => {
      await trx
        .updateTable("lesson_resources")
        .set({ deleted_at: first })
        .where("id", "=", resourceId)
        .execute();
    },
    () =>
      admin.request(
        "DELETE",
        `${curriculumPath(course)}/resources/${resourceId}`,
      ),
  );
  await twice(
    async (trx) => {
      await trx
        .updateTable("course_lessons")
        .set({ deleted_at: first })
        .where("id", "=", lessonId)
        .execute();
    },
    () =>
      admin.request("DELETE", `${curriculumPath(course)}/lessons/${lessonId}`),
  );
  await twice(
    async (trx) => {
      await trx
        .updateTable("course_sections")
        .set({ deleted_at: first })
        .where("id", "=", sectionId)
        .execute();
    },
    () =>
      admin.request(
        "DELETE",
        `${curriculumPath(course)}/sections/${sectionId}`,
      ),
  );
  await twice(
    async (trx) => {
      await trx
        .updateTable("quizzes")
        .set({ deleted_at: first })
        .where("id", "=", quiz.id)
        .execute();
    },
    () => admin.request("DELETE", `/v1/quizzes/${quiz.id}`),
  );

  const stamp = async (
    table:
      "lesson_resources" | "course_lessons" | "course_sections" | "quizzes",
    id: string,
  ) =>
    (
      await flow.database
        .selectFrom(table)
        .select("deleted_at")
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).deleted_at?.toISOString();
  assert.equal(
    await stamp("lesson_resources", resourceId),
    first.toISOString(),
  );
  assert.equal(await stamp("course_lessons", lessonId), first.toISOString());
  assert.equal(await stamp("course_sections", sectionId), first.toISOString());
  assert.equal(await stamp("quizzes", quiz.id), first.toISOString());
});

await test("restoring a lesson waits for its section's delete and is then refused", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const lessonId = course.lessons[0]!.id;
  const sectionId = (await editorSections(course))[0]!.id;
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${lessonId}`,
    ),
  );
  const { waited, response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .updateTable("course_sections")
        .set({ deleted_at: new Date() })
        .where("id", "=", sectionId)
        .execute();
    },
    () =>
      admin.post(`${curriculumPath(course)}/lessons/${lessonId}/restore`, {}),
  );
  assert.equal(waited, true, "the restore waited for the section's delete");
  failsWith(response, 409, "PARENT_DELETED");
});

await test("restoring a file waits for its lesson's delete and is then refused", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const lessonId = course.lessons[0]!.id;
  const resourceId = await addResource(lessonId, 1);
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/resources/${resourceId}`,
    ),
  );
  const { waited, response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .updateTable("course_lessons")
        .set({ deleted_at: new Date() })
        .where("id", "=", lessonId)
        .execute();
    },
    () =>
      admin.post(
        `${curriculumPath(course)}/resources/${resourceId}/restore`,
        {},
      ),
  );
  assert.equal(waited, true, "the restore waited for the lesson's delete");
  failsWith(response, 409, "PARENT_DELETED");
});

await test("restoring a lesson waits for its course's delete and is then refused", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const lessonId = course.lessons[0]!.id;
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${lessonId}`,
    ),
  );
  const { waited, response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .updateTable("courses")
        .set({ deleted_at: new Date() })
        .where("id", "=", course.id)
        .execute();
    },
    () =>
      admin.post(`${curriculumPath(course)}/lessons/${lessonId}/restore`, {}),
  );
  assert.equal(waited, true, "the restore waited for the course's delete");
  failsWith(response, 409, "PARENT_DELETED");
});

await test("restoring a question waits for a Publish that has the quiz", async () => {
  const quiz = await newQuiz("Publish and restore");
  const question = quiz.editableVersion!.questions[0]!;
  ok(await deleteQuestion(quiz.id, question.id));
  // Publish takes the quiz's row first; a restore must queue behind it, so
  // it never changes the questions a Publish is freezing.
  const { waited, response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .selectFrom("quizzes")
        .select("id")
        .where("id", "=", quiz.id)
        .forUpdate()
        .execute();
    },
    () => restoreQuestion(quiz.id, question.id),
  );
  assert.equal(waited, true, "the restore waited for the quiz's lock");
  assert.equal(response.status, 200);
});

await test("a restore does not turn a lesson that stayed a video lesson into a quiz lesson", async () => {
  const { course, quiz, shown } = await attachedQuiz("Quiz beside a video");
  const lessonId = course.lessons[1]!.id;
  // A video lesson with no video yet, and the quiz as a part of it: deleting
  // the quiz leaves it as it is.
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "video", content_media_id: null })
    .where("id", "=", lessonId)
    .execute();
  ok(await admin.request("DELETE", `/v1/quizzes/${quiz.id}`));
  assert.equal((await lessonRow(lessonId)).content_type, "video");
  ok(
    await admin.post(`/v1/quizzes/${quiz.id}/restore`, {
      assignments: [shown],
    }),
  );
  assert.equal((await lessonRow(lessonId)).content_type, "video");
  assert.equal((await readQuiz(quiz.id)).assignments.length, 1);
});

// --- Review round 2 ---

await test("a lab restore will not move a placement learners submitted on into the notes only", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Submitted late");
  const before = (await readLab(exerciseId)).assignments;
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  // A first submission that was already on its way when the lab was deleted.
  const { userId } = await signedUpLearner(flow);
  await flow.database
    .insertInto("coding_submissions")
    .values({
      id: crypto.randomUUID(),
      user_id: userId,
      assignment_id: before[0]!.id,
      exercise_version_id: before[0]!.exerciseVersionId!,
      suite_hash: "late",
      passed: false,
      passed_count: 0,
      total_count: 1,
      failed_test_ids: ["t1"],
    })
    .execute();

  failsWith(
    await restoreLab(
      exerciseId,
      linksOf(before).map((link) => ({ ...link, noteOnly: true })),
    ),
    409,
    "NOTE_ONLY_HAS_SUBMISSIONS",
  );
  // The same placement, not moved, is fine.
  ok(await restoreLab(exerciseId, linksOf(before)));
  assert.equal((await readLab(exerciseId)).assignments[0]!.noteOnly, false);
});

await test("a lab restore sent without links is refused when its lecture was deleted", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Lecture gone");
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  ok(
    await admin.request(
      "DELETE",
      `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}`,
    ),
  );
  failsWith(
    await admin.post(`/v1/coding-exercises/${exerciseId}/restore`, {}),
    409,
    "PARENT_DELETED",
  );
  // Nothing was half done: the lab is still deleted, and asking for no
  // placements at all still works.
  const lab = () =>
    flow.database
      .selectFrom("coding_exercises")
      .select("deleted_at")
      .where("id", "=", exerciseId)
      .executeTakeFirstOrThrow();
  assert.ok((await lab()).deleted_at);
  ok(await restoreLab(exerciseId, []));
  assert.equal((await lab()).deleted_at, null);
});

await test("a lab restore waits for a delete of the lecture it comes back to", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const exerciseId = await newLab(course, "Lecture going");
  const links = linksOf((await readLab(exerciseId)).assignments);
  ok(await admin.delete(`/v1/coding-exercises/${exerciseId}`));
  const { waited, response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .updateTable("course_lessons")
        .set({ deleted_at: new Date() })
        .where("id", "=", course.lessons[1]!.id)
        .execute();
    },
    () => restoreLab(exerciseId, links),
  );
  assert.equal(waited, true, "the restore waited for the lecture's delete");
  failsWith(response, 409, "PARENT_DELETED");
});

await test("a section restore uses the delete time it finds under its lock, not one read before", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const sectionId = (await editorSections(course))[0]!.id;
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/sections/${sectionId}`,
    ),
  );
  // Meanwhile another restore and a new delete went through: the section and
  // its lessons now carry a newer time.
  const newer = new Date(Date.now() + 60_000);
  const { response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .updateTable("course_sections")
        .set({ deleted_at: newer })
        .where("id", "=", sectionId)
        .execute();
      await trx
        .updateTable("course_lessons")
        .set({ deleted_at: newer })
        .where("section_id", "=", sectionId)
        .execute();
    },
    () =>
      admin.post(`${curriculumPath(course)}/sections/${sectionId}/restore`, {}),
  );
  assert.equal(response.status, 200);
  assert.equal((await editorSections(course)).length, 1);
  assert.equal((await editorLessonIds(course)).length, 2);
});

await test("a lesson restore uses the delete time it finds under its lock, not one read before", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const lessonId = course.lessons[0]!.id;
  const resourceId = await addResource(lessonId, 1);
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${lessonId}`,
    ),
  );
  const newer = new Date(Date.now() + 60_000);
  const { response } = await sentWhileHeld(
    async (trx) => {
      await trx
        .updateTable("course_lessons")
        .set({ deleted_at: newer })
        .where("id", "=", lessonId)
        .execute();
      await trx
        .updateTable("lesson_resources")
        .set({ deleted_at: newer })
        .where("id", "=", resourceId)
        .execute();
    },
    () =>
      admin.post(`${curriculumPath(course)}/lessons/${lessonId}/restore`, {}),
  );
  assert.equal(response.status, 200);
  assert.ok((await editorLessonIds(course)).includes(lessonId));
  assert.deepEqual(await editorResourceIds(course), [resourceId]);
});

// --- Review round 3 ---

/** The places of what is live under one parent: none may be shared. */
async function livePlaces(
  table: "course_sections" | "course_lessons" | "lesson_resources",
  parentColumn: "course_id" | "section_id" | "lesson_id",
  parentId: string,
) {
  const { rows } = await sql<{ position: number }>`
    select position from ${sql.table(table)}
    where ${sql.ref(parentColumn)} = ${parentId} and deleted_at is null
    order by position`.execute(flow.database);
  return rows.map((row) => row.position);
}

function assertDistinct(places: number[], what: string) {
  assert.equal(
    new Set(places).size,
    places.length,
    `${what} share a place: ${places.join(", ")}`,
  );
}

await test("a restored section, lesson or file never shares a place with one added since", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const sectionId = (await editorSections(course))[0]!.id;
  const section = async (title: string) =>
    ok(
      await admin.post<{ id: string }>(`${curriculumPath(course)}/sections`, {
        title,
      }),
      201,
    ).id;
  const lesson = async (title: string) =>
    ok(
      await admin.post<{ id: string }>(
        `${curriculumPath(course)}/sections/${sectionId}/lessons`,
        { title, contentType: "video" },
      ),
      201,
    ).id;

  // Sections: one deleted, another added in its place, then the first restored.
  const gone = await section("Deleted section");
  ok(
    await admin.request("DELETE", `${curriculumPath(course)}/sections/${gone}`),
  );
  await section("Added since");
  ok(
    await admin.post(`${curriculumPath(course)}/sections/${gone}/restore`, {}),
  );
  assertDistinct(
    await livePlaces("course_sections", "course_id", course.id),
    "sections",
  );

  // Lessons.
  const goneLesson = course.lessons[1]!.id;
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/lessons/${goneLesson}`,
    ),
  );
  await lesson("Added since");
  ok(
    await admin.post(
      `${curriculumPath(course)}/lessons/${goneLesson}/restore`,
      {},
    ),
  );
  assertDistinct(
    await livePlaces("course_lessons", "section_id", sectionId),
    "lessons",
  );

  // Files.
  const lessonId = course.lessons[0]!.id;
  await addResource(lessonId, 0);
  const goneFile = await addResource(lessonId, 1);
  ok(
    await admin.request(
      "DELETE",
      `${curriculumPath(course)}/resources/${goneFile}`,
    ),
  );
  await addResource(lessonId, 1);
  ok(
    await admin.post(
      `${curriculumPath(course)}/resources/${goneFile}/restore`,
      {},
    ),
  );
  assertDistinct(
    await livePlaces("lesson_resources", "lesson_id", lessonId),
    "files",
  );
});

await test("a restored question never shares a place with one added since", async () => {
  const quiz = await newQuiz("Question places");
  const second = quiz.editableVersion!.questions[1]!;
  ok(await deleteQuestion(quiz.id, second.id));
  ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/questions`, {
      questionType: "true_false",
      prompt: "Added since.",
      points: 1,
      options: [
        { text: "True", isCorrect: true },
        { text: "False", isCorrect: false },
      ],
    }),
  );
  ok(await restoreQuestion(quiz.id, second.id));
  const { rows } = await sql<{ position: number }>`
    select q.position from quiz_questions q
    join quiz_versions v on v.id = q.quiz_version_id
    where v.quiz_id = ${quiz.id} and v.published_at is null
      and q.deleted_at is null`.execute(flow.database);
  assert.equal(rows.length, 3);
  assertDistinct(
    rows.map((row) => row.position),
    "questions",
  );
});

await test("a quiz link that was taken off is not counted as a use", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const [first, second] = course.lessons;
  const { quiz, assignmentId } = await quizOnLesson(
    course,
    second!.id,
    "Link taken off",
  );
  // In a note too, so the course still uses the quiz.
  ok(
    await saveNoteBlocks(first!.id, course, [
      { type: "quiz", quizId: quiz.id },
    ]),
  );
  assert.equal(ok(await usesOf(course, "quiz", quiz.id)).lessons, 1);
  assert.equal(ok(await usesOf(course, "lesson", second!.id)).quizzes, 1);

  await flow.database
    .updateTable("quiz_assignments")
    .set({ deleted_at: new Date() })
    .where("id", "=", assignmentId)
    .execute();
  assert.equal(ok(await usesOf(course, "quiz", quiz.id)).lessons, 0);
  assert.equal(ok(await usesOf(course, "lesson", second!.id)).quizzes, 0);

  // A quiz that only a removed link ties to the course is not the course's.
  const lonely = await quizOnLesson(
    course,
    course.lessons[2]!.id,
    "Only a link",
  );
  await flow.database
    .updateTable("quiz_assignments")
    .set({ deleted_at: new Date() })
    .where("id", "=", lonely.assignmentId)
    .execute();
  failsWith(
    await usesOf(course, "quiz", lonely.quiz.id),
    404,
    "QUIZ_NOT_FOUND",
  );
});

await test("a blank answer left by Submit anyway does not count as a learner who answered", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { assignmentId } = await quizOnLesson(
    course,
    course.lessons[1]!.id,
    "Blank answers",
  );
  const { client: skipper, userId } = await signedUpLearner(flow, "blankskip");
  assert.equal((await enrollForFree(skipper, course)).status, 200);
  const attempt = ok(
    await skipper.post<{ id: string; questions: { id: string }[] }>(
      `/v1/quiz-assignments/${assignmentId}/attempts`,
      {},
    ),
    201,
  );
  const questionId = attempt.questions[0]!.id;
  // What "Submit anyway" writes for a question with nothing saved.
  await flow.database
    .insertInto("quiz_attempt_answers")
    .values({
      id: crypto.randomUUID(),
      attempt_id: attempt.id,
      question_id: questionId,
      response_value: JSON.stringify({ selectedOptionIds: [] }),
      is_correct: false,
      points_awarded: 0,
      grade_source: "key",
      ai_score: null,
      ai_confidence: null,
      ai_feedback: null,
      graded_at: null,
      time_spent_seconds: null,
    })
    .execute();
  assert.ok(userId);
  assert.equal(
    ok(await usesOf(course, "question", questionId)).learnersAnswered,
    0,
  );

  // A learner who really answered is counted.
  const { client: answerer } = await signedUpLearner(flow, "blankreal");
  assert.equal((await enrollForFree(answerer, course)).status, 200);
  await answerQuiz(answerer, assignmentId);
  assert.equal(
    ok(await usesOf(course, "question", questionId)).learnersAnswered,
    1,
  );
});

await flow.close();
