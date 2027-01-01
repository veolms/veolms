/**
 * What the VS Code extension's tree shows a learner: their courses, and for
 * each one its sections and lessons with what is done, what is locked, and
 * which have notes or a quiz. The answers must agree with the website: a
 * lesson is locked exactly when the player refuses it, and done exactly when
 * the course's progress says so. Both a cookie and the extension's token can
 * ask; neither shows another learner's course or progress. The notifications
 * stream tells the learner's own streams "learning changed" for a course,
 * when a lesson is finished or a quiz is submitted, and nobody else's.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  play,
  type FlowCourse,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface OutlineLesson {
  id: string;
  title: string;
  slug: string;
  locked: boolean;
  lockReason: string | null;
  done: boolean;
  hasNotes: boolean;
  quizAssignmentId: string | null;
}
interface Outline {
  course: { id: string; title: string; slug: string };
  sections: { id: string; title: string; lessons: OutlineLesson[] }[];
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** The website's "open in VS Code" step, then the editor's exchange. */
async function editorToken(browser: FlowClient) {
  const handoff = await browser.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  assert.equal(handoff.status, 200, JSON.stringify(handoff.body));
  const editor = flow.visitor();
  const exchanged = await editor.post<{ token: string; tokenId: string }>(
    "/v1/auth/editor/exchange",
    { code: handoff.body.data!.code },
  );
  assert.equal(exchanged.status, 200, JSON.stringify(exchanged.body));
  return { editor, ...exchanged.body.data! };
}

function outlineAs(editor: FlowClient, token: string, course: FlowCourse) {
  return editor.request<Outline>(
    "GET",
    `/v1/editor/courses/${course.id}/outline`,
    undefined,
    bearer(token),
  );
}

function report(client: FlowClient, course: FlowCourse, items: unknown[]) {
  return client.post(`/v1/learning-progress/${course.slug}/batch`, {
    items,
    watchedSeconds: 30,
    timeZone: "Asia/Kolkata",
  });
}

/**
 * A paid course of five lessons in two sections: lessons 1-3 (the first a
 * preview) and lessons 4-5 (the fourth a preview). The learner holds a part
 * of it that opens the first section only, as a link to a part of a course
 * leaves them.
 */
async function partOfACourse(
  /** Runs before the part is given: joining a course re-works linked grants. */
  beforeGrant: (client: FlowClient) => Promise<void> = async () => {},
) {
  const course = await createCourse(flow, {
    pricing: "paid",
    lessons: [{ preview: true }, {}, {}, { preview: true }, {}],
  });
  const first = await flow.database
    .selectFrom("course_sections")
    .select("id")
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  const secondId = crypto.randomUUID();
  await flow.database
    .insertInto("course_sections")
    .values({
      id: secondId,
      course_id: course.id,
      title: "Section 2",
      position: 2,
      deleted_at: null,
    })
    .execute();
  await flow.database
    .updateTable("course_lessons")
    .set({ section_id: secondId })
    .where("id", "in", [course.lessons[3]!.id, course.lessons[4]!.id])
    .execute();
  clearAllCaches();

  const { client, userId } = await signedUpLearner(flow, "outline");
  await beforeGrant(client);
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: course.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  await flow.database
    .updateTable("access_grants")
    .set({ source: "linked_course", section_ids: [first.id] })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();
  clearAllCaches();
  return { course, client, userId, firstSectionId: first.id, secondId };
}

await test("the tree lists a learner's courses, by cookie or by the extension's token", async () => {
  const other = await createCourse(flow, { pricing: "free" });
  const stranger = await createCourse(flow, { pricing: "paid" });
  const mine = await partOfACourse(async (client) => {
    assert.equal((await enrollForFree(client, other)).status, 200);
  });
  const { editor, token } = await editorToken(mine.client);

  const byToken = await editor.request<{
    courses: { id: string; title: string; slug: string }[];
  }>("GET", "/v1/editor/courses", undefined, bearer(token));
  assert.equal(byToken.status, 200, JSON.stringify(byToken.body));
  const byCookie =
    await mine.client.get<typeof byToken.body.data>("/v1/editor/courses");
  assert.equal(byCookie.status, 200, JSON.stringify(byCookie.body));
  assert.deepEqual(byCookie.body.data, byToken.body.data);

  const listed = byToken.body.data!.courses;
  assert.deepEqual(
    listed.map((course) => course.id).sort(),
    [mine.course.id, other.id].sort(),
  );
  assert.deepEqual(
    listed.find((course) => course.id === mine.course.id),
    {
      id: mine.course.id,
      title: mine.course.title,
      slug: mine.course.slug,
      progress: { done: 0, total: 5 },
      hasLabs: false,
    },
  );
  assert.ok(
    !listed.some((course) => course.id === stranger.id),
    "a course they hold nothing of is not in their tree",
  );
});

await test("the outline marks a lesson locked exactly when the player refuses it, and done exactly when progress says so", async () => {
  const { course, client, firstSectionId, secondId } = await partOfACourse();
  const { editor, token } = await editorToken(client);

  // Lessons 1 and 2 finished, lesson 3 part watched, lesson 5 (locked) tried.
  const lessonId = (n: number) => course.lessons[n - 1]!.id;
  const saved = await report(client, course, [
    { lessonId: lessonId(1), progressPercent: 100, positionSeconds: 600 },
    { lessonId: lessonId(2), progressPercent: 100, positionSeconds: 600 },
    { lessonId: lessonId(3), progressPercent: 60, positionSeconds: 360 },
    { lessonId: lessonId(5), progressPercent: 100, positionSeconds: 600 },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const answer = await outlineAs(editor, token, course);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const outline = answer.body.data!;
  assert.deepEqual(outline.course, {
    id: course.id,
    title: course.title,
    slug: course.slug,
  });
  assert.deepEqual(
    outline.sections.map((section) => [section.id, section.title]),
    [
      [firstSectionId, "Section 1"],
      [secondId, "Section 2"],
    ],
  );
  const lessons = outline.sections.flatMap((section) => section.lessons);
  assert.deepEqual(
    lessons.map((lesson) => [lesson.id, lesson.slug]),
    course.lessons.map((lesson, index) => [lesson.id, String(index + 1)]),
    "in the player's order, each with the number the website addresses it by",
  );

  // Locked: what the player says. Done: what the course's progress says.
  const progress = await client.get<{
    lessons: { lessonId: string; progressPercent: number }[];
  }>(`/v1/learning-progress/${course.slug}`);
  for (const [index, lesson] of lessons.entries()) {
    const played = await play(client, course, index + 1);
    assert.equal(
      lesson.locked,
      played.status === 403,
      `lesson ${index + 1} locked as the player has it (${played.status})`,
    );
    assert.equal(
      lesson.lockReason !== null,
      lesson.locked,
      "a locked lesson says why, an open one does not",
    );
    const percent =
      progress.body.data!.lessons.find((row) => row.lessonId === lesson.id)
        ?.progressPercent ?? 0;
    assert.equal(lesson.done, percent >= 99.5, `lesson ${index + 1} done`);
  }
  assert.deepEqual(
    lessons.map((lesson) => lesson.locked),
    [false, false, false, false, true],
  );
  assert.deepEqual(
    lessons.map((lesson) => lesson.done),
    [true, true, false, false, false],
    "a part-watched lesson is not done; a lesson they cannot open is not done",
  );
  assert.deepEqual(
    lessons.map((lesson) => lesson.hasNotes),
    [false, false, false, false, false],
  );
  assert.ok(lessons.every((lesson) => lesson.quizAssignmentId === null));

  // The cookie reads the same.
  const byCookie = await client.get<Outline>(
    `/v1/editor/courses/${course.id}/outline`,
  );
  assert.equal(byCookie.status, 200);
  assert.deepEqual(byCookie.body.data, outline);
});

await test("a lesson's notes and quiz show on it, a hidden quiz does not, and a locked lesson names no quiz", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const { client } = await signedUpLearner(flow, "outlinequiz");
  assert.equal((await enrollForFree(client, course)).status, 200);
  const { editor, token } = await editorToken(client);

  const quizzes: string[] = [];
  for (const [title, status] of [
    ["Shown", "published"],
    ["Hidden", "draft"],
  ] as const) {
    const created = await admin.post<{
      id: string;
      versions: { id: string; publishedAt: string | null }[];
    }>("/v1/quizzes/complete", {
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
      ],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const frozen = await admin.post<typeof created.body.data>(
      `/v1/quizzes/${created.body.data!.id}/publish`,
      { visibility: status },
    );
    assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
    quizzes.push(
      frozen.body.data!.versions.find((version) => version.publishedAt)!.id,
    );
  }
  const attach = async (lessonIndex: number, versionId: string) => {
    const attached = await admin.post<{ id: string }>(
      `/v1/courses/${course.id}/lessons/${course.lessons[lessonIndex]!.id}/quiz-assignment`,
      { quizVersionId: versionId },
    );
    assert.equal(attached.status, 201, JSON.stringify(attached.body));
    return attached.body.data!.id;
  };
  const shownAssignment = await attach(1, quizzes[0]!);
  await attach(2, quizzes[1]!);
  // A published note on lesson 1; lesson 2 has only a draft.
  const notes = `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/notes`;
  const note = {
    doc: {
      schemaVersion: 1,
      blocks: [
        { type: "paragraph", content: [{ type: "text", text: "Read this." }] },
      ],
    },
  };
  assert.equal((await admin.put(`${notes}/draft`, note)).status, 200);
  assert.equal((await admin.post(`${notes}/publish`, {})).status, 200);
  const draftOnly = `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/notes/draft`;
  assert.equal((await admin.put(draftOnly, note)).status, 200);

  const outline = (await outlineAs(editor, token, course)).body.data!;
  const lessons = outline.sections.flatMap((section) => section.lessons);
  assert.equal(lessons[1]!.quizAssignmentId, shownAssignment);
  assert.equal(lessons[2]!.quizAssignmentId, null, "a draft quiz is hidden");
  assert.equal(lessons[0]!.quizAssignmentId, null);
  assert.deepEqual(
    lessons.map((lesson) => lesson.hasNotes),
    [true, false, false],
    "only published notes count",
  );
});

await test("the list counts each course as its outline does: published lessons, finished by this learner only", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}, {}],
  });
  const untouched = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const busy = await signedUpLearner(flow, "countbusy");
  const idle = await signedUpLearner(flow, "countidle");
  for (const learner of [busy, idle]) {
    assert.equal((await enrollForFree(learner.client, course)).status, 200);
  }
  assert.equal((await enrollForFree(busy.client, untouched)).status, 200);
  const saved = await report(
    busy.client,
    course,
    [100, 100, 99, 100].map((progressPercent, index) => ({
      lessonId: course.lessons[index]!.id,
      progressPercent,
      positionSeconds: 600,
    })),
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  // Lesson 4, finished, is unpublished afterwards.
  await flow.database
    .updateTable("course_lessons")
    .set({ is_published: false })
    .where("id", "=", course.lessons[3]!.id)
    .execute();
  clearAllCaches();

  for (const [learner, expected] of [
    [busy, { done: 2, total: 3 }],
    [idle, { done: 0, total: 3 }],
  ] as const) {
    const { editor, token } = await editorToken(learner.client);
    const listed = await editor.request<{
      courses: { id: string; progress: { done: number; total: number } }[];
    }>("GET", "/v1/editor/courses", undefined, bearer(token));
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    for (const row of listed.body.data!.courses) {
      const outline = (
        await outlineAs(editor, token, { ...course, id: row.id })
      ).body.data!;
      const lessons = outline.sections.flatMap((section) => section.lessons);
      assert.deepEqual(row.progress, {
        done: lessons.filter((lesson) => lesson.done).length,
        total: lessons.length,
      });
    }
    assert.deepEqual(
      listed.body.data!.courses.find((row) => row.id === course.id)!.progress,
      expected,
    );
  }
});

await test("a learner who is not in a course is refused its outline; a bad id, a visitor and a revoked token get no answer either", async () => {
  const paid = await createCourse(flow, { pricing: "paid" });
  const free = await createCourse(flow, { pricing: "free" });
  const { client } = await signedUpLearner(flow, "outsider");
  const { editor, token, tokenId } = await editorToken(client);

  for (const course of [paid, free]) {
    const refused = await outlineAs(editor, token, course);
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
    assert.equal(refused.body.data, undefined, "nothing of the course");
    assert.equal(
      (await client.get(`/v1/editor/courses/${course.id}/outline`)).status,
      403,
    );
  }
  assert.equal(
    (
      await editor.request(
        "GET",
        `/v1/editor/courses/${crypto.randomUUID()}/outline`,
        undefined,
        bearer(token),
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await editor.request(
        "GET",
        "/v1/editor/courses/not-an-id/outline",
        undefined,
        bearer(token),
      )
    ).status,
    400,
  );
  assert.equal(
    (await flow.visitor().get(`/v1/editor/courses/${paid.id}/outline`)).status,
    401,
  );
  assert.equal((await flow.visitor().get("/v1/editor/courses")).status, 401);

  const gone = await client.delete(`/v1/auth/editor/tokens/${tokenId}`);
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.equal(
    (
      await editor.request(
        "GET",
        "/v1/editor/courses",
        undefined,
        bearer(token),
      )
    ).status,
    401,
    "a signed-out token lists nothing",
  );
});

await test("the extension's token reaches the tree but not the browser-only learner routes", async () => {
  const { course, client } = await partOfACourse();
  const { editor, token } = await editorToken(client);

  const tree = await editor.request(
    "GET",
    "/v1/editor/courses",
    undefined,
    bearer(token),
  );
  assert.equal(tree.status, 200);
  for (const path of [
    `/v1/learning-progress/${course.slug}`,
    "/v1/notifications",
  ]) {
    const refused = await editor.request("GET", path, undefined, bearer(token));
    assert.equal(refused.status, 401, `${path} needs a browser`);
    assert.equal(refused.body.data, undefined, `${path} gave nothing`);
  }
});

/** Opens the notifications stream; everything it receives, as text. */
async function openStream(headers: Record<string, string>) {
  if (!flow.app.server.listening) {
    await flow.app.listen({ port: 0, host: "127.0.0.1" });
  }
  const { port } = flow.app.server.address() as AddressInfo;
  const received: string[] = [];
  const request = http.get({
    host: "127.0.0.1",
    port,
    path: "/v1/notifications/stream",
    headers,
  });
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      request.on("response", resolve);
      request.on("error", reject);
    },
  );
  assert.equal(response.statusCode, 200);
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => received.push(chunk));
  const text = () => received.join("");
  async function waitFor(needle: string, what: string) {
    for (let i = 0; i < 80 && !text().includes(needle); i += 1) {
      await sleep(100);
    }
    assert.ok(text().includes(needle), what);
  }
  await waitFor("event: ready", "the stream says ready");
  return { text, waitFor, close: () => request.destroy() };
}

const cookieOf = (client: FlowClient) =>
  [...client.cookies].map(([name, value]) => `${name}=${value}`).join("; ");

await test("finishing a lesson tells that learner's streams, the extension's too, and nobody else's", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const a = await signedUpLearner(flow, "livea");
  const b = await signedUpLearner(flow, "liveb");
  for (const learner of [a, b]) {
    assert.equal((await enrollForFree(learner.client, course)).status, 200);
  }
  const { token } = await editorToken(a.client);

  const asEditor = await openStream(bearer(token));
  const asBrowser = await openStream({ cookie: cookieOf(a.client) });
  const asOther = await openStream({ cookie: cookieOf(b.client) });
  // The listening connection opens with the first stream: give it a moment.
  await sleep(1_000);
  const event = `event: learning.changed\ndata: {"courseId":"${course.id}"}\n\n`;

  // Part watched: the tree has nothing new to show.
  await report(a.client, course, [
    {
      lessonId: course.lessons[0]!.id,
      progressPercent: 40,
      positionSeconds: 240,
    },
  ]);
  await sleep(500);
  assert.equal(asEditor.text().includes("learning.changed"), false);

  await report(a.client, course, [
    {
      lessonId: course.lessons[0]!.id,
      progressPercent: 100,
      positionSeconds: 600,
    },
  ]);
  await asEditor.waitFor(event, "the extension's stream is told");
  await asBrowser.waitFor(event, "so is the learner's browser");
  await sleep(500);
  assert.equal(
    asOther.text().includes("learning.changed"),
    false,
    "another learner's stream is not",
  );
  for (const stream of [asEditor, asBrowser, asOther]) stream.close();
});

await test("submitting a quiz tells the learner's streams", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { client } = await signedUpLearner(flow, "livequiz");
  assert.equal((await enrollForFree(client, course)).status, 200);
  const created = await admin.post<{
    id: string;
    versions: { id: string; publishedAt: string | null }[];
  }>("/v1/quizzes/complete", {
    title: "Live quiz",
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
    ],
  });
  const published = await admin.post<typeof created.body.data>(
    `/v1/quizzes/${created.body.data!.id}/publish`,
  );
  const versionId = published.body.data!.versions.find(
    (version) => version.publishedAt,
  )!.id;
  const attached = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: versionId, feedbackMode: "after_submit" },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  const started = await client.post<{
    id: string;
    questions: { id: string; options: { id: string; text: string }[] }[];
  }>(`/v1/quiz-assignments/${attached.body.data!.id}/attempts`, {});
  assert.ok([200, 201].includes(started.status), JSON.stringify(started.body));
  const attempt = started.body.data!;
  const question = attempt.questions[0]!;

  const stream = await openStream({ cookie: cookieOf(client) });
  await sleep(1_000);
  const saved = await client.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: question.id,
        responseValue: {
          selectedOptionIds: [
            question.options.find((option) => option.text === "4")!.id,
          ],
        },
      },
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await sleep(500);
  assert.equal(stream.text().includes("learning.changed"), false);

  const submitted = await client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  await stream.waitFor(
    `event: learning.changed\ndata: {"courseId":"${course.id}"}\n\n`,
    "the stream is told the quiz was submitted",
  );
  stream.close();
});

await test("an answer the extension already has is 304 with no body, until it changes or the token is gone", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { client } = await signedUpLearner(flow, "outlineetag");
  assert.equal((await enrollForFree(client, course)).status, 200);
  const { editor, token, tokenId } = await editorToken(client);
  const ask = (url: string, tag?: unknown) =>
    editor.request("GET", url, undefined, {
      ...bearer(token),
      ...(tag ? { "if-none-match": String(tag) } : {}),
    });

  const tags = new Map<string, unknown>();
  for (const url of [
    "/v1/editor/courses",
    `/v1/editor/courses/${course.id}/outline`,
  ]) {
    const first = await ask(url);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.ok(first.headers.etag, url);
    const again = await ask(url, first.headers.etag);
    assert.equal(again.status, 304, url);
    assert.deepEqual(again.body, {}, "no body");
    assert.equal(again.headers["cache-control"], "private, no-store");
    tags.set(url, first.headers.etag);
  }

  await report(client, course, [
    {
      lessonId: course.lessons[0]!.id,
      progressPercent: 100,
      positionSeconds: 600,
    },
  ]);
  for (const [url, tag] of tags) {
    const after = await ask(url, tag);
    assert.equal(after.status, 200, `${url} changed`);
    assert.notEqual(after.headers.etag, tag);
  }

  await client.delete(`/v1/auth/editor/tokens/${tokenId}`);
  for (const [url, tag] of tags) {
    assert.equal((await ask(url, tag)).status, 401, `${url} after sign-out`);
  }
});

await flow.close();
