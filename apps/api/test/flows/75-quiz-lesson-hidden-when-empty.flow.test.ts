/**
 * A lesson that was only a quiz (owner, 17 Dec 2026). When the quiz is
 * deleted or taken off, the lesson shows no quiz section; a lesson left with
 * nothing in it is hidden from learners (staff still see it, unpublished),
 * and a learner's finished-lesson credit is kept, while the course's counts
 * and each learner's percentage stay right.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import {
  courseAccess,
  createCourse,
  enrollForFree,
} from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Quiz {
  id: string;
  learnerAttemptCount?: number;
  versions: { id: string; versionNumber: number; publishedAt: string | null }[];
}

interface Attempt {
  id: string;
  questions: {
    id: string;
    questionType: string;
    options: { id: string; text: string }[];
  }[];
}

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

async function publishedQuiz(
  title: string,
  extraQuestions: object[] = [],
): Promise<{ quizId: string; versionId: string }> {
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title,
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
      ...extraQuestions,
    ],
  });
  assert.equal(created.status, 201, failure(created));
  const published = await admin.post<Quiz>(
    `/v1/quizzes/${created.body.data!.id}/publish`,
    {},
  );
  assert.equal(published.status, 200, failure(published));
  const version = published.body
    .data!.versions.filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  return { quizId: created.body.data!.id, versionId: version.id };
}

async function assignQuiz(
  course: FlowCourse,
  lessonIndex: number,
  versionId: string,
) {
  return await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[lessonIndex]!.id}/quiz-assignment`,
    { quizVersionId: versionId, maxAttempts: 3 },
  );
}

async function startAttempt(client: FlowClient, assignmentId: string) {
  const started = await client.post<Attempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  return started.body.data!;
}

/** A free course whose second lesson is a quiz lesson, as the editor leaves it. */
async function quizCourse() {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, { video: "none" }, {}],
  });
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz" })
    .where("id", "=", course.lessons[1]!.id)
    .execute();
  return course;
}

async function learnerIn(course: FlowCourse, label: string) {
  const signedUp = await signedUpLearner(flow, label);
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  return signedUp;
}

async function finishedByHand(
  userId: string,
  course: FlowCourse,
  index: number,
) {
  await flow.database
    .insertInto("learning_progress")
    .values({
      id: crypto.randomUUID(),
      user_id: userId,
      course_id: course.id,
      lesson_id: course.lessons[index]!.id,
      progress_percent: 100,
    })
    .execute();
}

const percentOf = async (client: FlowClient, course: FlowCourse) =>
  (await courseAccess(client, course)).access?.progress?.percent;

const lessonRow = (lessonId: string) =>
  flow.database
    .selectFrom("course_lessons")
    .select(["is_published", "content_type"])
    .where("id", "=", lessonId)
    .executeTakeFirstOrThrow();

await test("a quiz-only lesson is hidden when its quiz is deleted, and nobody's percentage breaks", async () => {
  const course = await quizCourse();
  const { quizId, versionId } = await publishedQuiz("Only a quiz");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const finisher = await learnerIn(course, "qhfin");
  const newcomer = await learnerIn(course, "qhnew");
  await finishedByHand(finisher.userId, course, 0);
  await finishedByHand(finisher.userId, course, 1);
  assert.equal(await percentOf(finisher.client, course), 67, "2 of 3 lessons");

  const deleted = await admin.delete(`/v1/quizzes/${quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));

  const lesson = await lessonRow(course.lessons[1]!.id);
  assert.equal(lesson.is_published, false, "hidden from learners");
  assert.equal(lesson.content_type, "video", "no quiz section any more");
  assert.equal(
    await percentOf(finisher.client, course),
    50,
    "1 of the 2 shown",
  );
  assert.equal(await percentOf(newcomer.client, course), 0);
  const credit = await flow.database
    .selectFrom("learning_progress")
    .select("progress_percent")
    .where("user_id", "=", finisher.userId)
    .where("lesson_id", "=", course.lessons[1]!.id)
    .executeTakeFirst();
  assert.equal(Number(credit?.progress_percent), 100, "the credit is kept");

  // Hidden is the editor's ordinary "unpublished": the lesson is not deleted.
  const kept = await flow.database
    .selectFrom("course_lessons")
    .select("deleted_at")
    .where("id", "=", course.lessons[1]!.id)
    .executeTakeFirstOrThrow();
  assert.equal(kept.deleted_at, null, "staff still have the lesson");
});

await test("taking the quiz off a lesson hides it the same way, and a lesson with a video stays", async () => {
  const course = await quizCourse();
  const { versionId } = await publishedQuiz("Taken off");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const removed = await admin.delete(
    `/v1/quiz-assignments/${assigned.body.data!.id}`,
  );
  assert.equal(removed.status, 200, failure(removed));
  assert.equal((await lessonRow(course.lessons[1]!.id)).is_published, false);

  // A quiz lesson that also holds reading text is not empty: it stays.
  const second = await quizCourse();
  await flow.database
    .insertInto("course_lesson_contents")
    .values({
      lesson_id: second.lessons[1]!.id,
      content_type: "document",
      media_id: null,
      body: "Read this first.",
    })
    .execute();
  const other = await publishedQuiz("Kept lesson");
  const link = await assignQuiz(second, 1, other.versionId);
  assert.equal(link.status, 201, failure(link));
  const gone = await admin.delete(`/v1/quiz-assignments/${link.body.data!.id}`);
  assert.equal(gone.status, 200, failure(gone));
  assert.equal((await lessonRow(second.lessons[1]!.id)).is_published, true);
});

await test("only notes learners can read keep the lesson: a never-published draft does not", async () => {
  const doc = JSON.stringify({ type: "doc", content: [] });
  async function lessonWithNote(published: boolean) {
    const course = await quizCourse();
    await flow.database
      .insertInto("course_lesson_notes")
      .values({
        lesson_id: course.lessons[1]!.id,
        doc,
        plain_text: "Some draft words",
        status: published ? "published" : "draft",
        published_doc: published ? doc : null,
        updated_at: new Date(),
        published_at: published ? new Date() : null,
      })
      .execute();
    const { versionId } = await publishedQuiz(published ? "Read" : "Draft");
    const link = await assignQuiz(course, 1, versionId);
    assert.equal(link.status, 201, failure(link));
    const gone = await admin.delete(
      `/v1/quiz-assignments/${link.body.data!.id}`,
    );
    assert.equal(gone.status, 200, failure(gone));
    return (await lessonRow(course.lessons[1]!.id)).is_published;
  }
  assert.equal(await lessonWithNote(true), true, "published notes stay");
  assert.equal(await lessonWithNote(false), false, "a bare draft is empty");
});

await test("reading text that is only blank lines does not keep the lesson", async () => {
  const course = await quizCourse();
  await flow.database
    .insertInto("course_lesson_contents")
    .values({
      lesson_id: course.lessons[1]!.id,
      content_type: "document",
      media_id: null,
      body: "\n \t\n",
    })
    .execute();
  const { versionId } = await publishedQuiz("Blank text");
  const link = await assignQuiz(course, 1, versionId);
  assert.equal(link.status, 201, failure(link));
  const gone = await admin.delete(`/v1/quiz-assignments/${link.body.data!.id}`);
  assert.equal(gone.status, 200, failure(gone));
  assert.equal((await lessonRow(course.lessons[1]!.id)).is_published, false);
});

await flow.close();
