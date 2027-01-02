/**
 * Finding where something is said in a course's lessons: how subtitle files
 * get into the search (also late, and replaced), what is found in them, and
 * that nobody is shown words of a lesson they may not open. The subtitles
 * are made up here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LessonSearchResponse } from "@veolms/contracts";

import { readNewSubtitles } from "../../src/modules/courses/lesson-search/lesson-search.worker.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  play,
  type FlowCourse,
  type FlowCourseOptions,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 23);

type Said = [second: number, text: string];

const vtt = (said: Said[]) =>
  Buffer.from(
    `WEBVTT\n\n${said
      .map(([at, text]) => `${clock(at)} --> ${clock(at + 3)}\n${text}`)
      .join("\n\n")}\n`,
  );

let files = 0;

/** What the caption script does: a file, and the track's row naming it. */
async function publish(
  lesson: { id: string; mediaId: string | null },
  said: Said[] | null,
  language = "en",
) {
  files += 1;
  const key = `protected/transcoded/${lesson.mediaId}/captions/${language}.${files}.vtt`;
  if (said) flow.storage.put(key, vtt(said), "text/vtt");
  await flow.database
    .insertInto("lesson_subtitles")
    .values({
      id: crypto.randomUUID(),
      lesson_id: lesson.id,
      media_asset_id: lesson.mediaId!,
      language,
      label: language,
      kind: "captions",
      storage_key: key,
      source: "made-up",
      created_at: new Date(),
      updated_at: new Date(),
    })
    .onConflict((conflict) =>
      conflict
        .columns(["lesson_id", "media_asset_id", "language"])
        // `updated_at` is left as it was: only the file's name tells.
        .doUpdateSet({ storage_key: key }),
    )
    .execute();
  return key;
}

const warnings: unknown[] = [];
const readAll = () =>
  readNewSubtitles({
    database: flow.database,
    services: flow.services,
    logger: {
      warn: (...line: unknown[]) => void warnings.push(line),
      error: (...line: unknown[]) => assert.fail(String(line[1])),
    },
  });

/** As if the time until the lesson's files are looked at again had passed. */
async function waitIsOver(lessonId: string) {
  await flow.database
    .updateTable("lesson_subtitles")
    .set({ search_check_at: new Date(Date.now() - 1_000) })
    .where("lesson_id", "=", lessonId)
    .execute();
}

async function search(client: FlowClient, course: { slug: string }, q: string) {
  const answer = await client.get<LessonSearchResponse>(
    `/v1/courses/${course.slug}/lesson-search?${new URLSearchParams({ q })}`,
  );
  return {
    status: answer.status,
    moments: answer.body.data?.moments ?? [],
    hasMore: answer.body.data?.hasMore,
  };
}

/** The numbers (from 1) of the lessons a viewer finds the word in. */
async function lessonsFound(
  client: FlowClient,
  course: FlowCourse,
  q = "closure",
) {
  const { status, moments } = await search(client, course, q);
  assert.equal(status, 200);
  return moments.map(
    ({ lessonId }) =>
      course.lessons.findIndex((lesson) => lesson.id === lessonId) + 1,
  );
}

/** A course whose every lesson says "closure" at its second minute. */
async function spokenCourse(options: FlowCourseOptions = {}) {
  const course = await createCourse(flow, options);
  for (const lesson of course.lessons)
    await publish(lesson, [[65, "Yeh closure hai."]]);
  await readAll();
  return course;
}

async function grant(userId: string, course: FlowCourse) {
  const answer = await admin.post("/v1/access/grants", {
    userId,
    courseId: course.id,
  });
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
}

await test("a name is found whole, in code, and said as words; Hindi in English letters too", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}, {}] });
  const [first, second, third] = course.lessons;
  await publish(first!, [
    [5, "Ab React.useEffect() dekhte hain."],
    [20, "Iska cleanup kaise karte hain?"],
    [130, "Open src/app.js, then node.js."],
  ]);
  await publish(second!, [[61, "We use effect here, and then the cleanup."]]);
  await publish(third!, [[10, "The effect is small, and no use."]]);
  await readAll();

  const { moments } = await search(admin, course, "useEffect cleanup");
  assert.deepEqual(
    moments.map(({ lessonId, startSeconds }) => [lessonId, startSeconds]),
    [
      [first!.id, 5],
      [second!.id, 61],
    ],
  );
  assert.match(moments[0]!.text, /React\.useEffect\(\) dekhte hain/u);

  assert.deepEqual(await lessonsFound(admin, course, "app.js"), [1]);
  assert.deepEqual(await lessonsFound(admin, course, "nodejs"), [1]);
  assert.deepEqual(await lessonsFound(admin, course, "KAISE karte"), [1]);
  assert.deepEqual(await lessonsFound(admin, course, "clean"), [1, 2]);
  assert.deepEqual(await lessonsFound(admin, course, "useState"), []);
  assert.deepEqual(await lessonsFound(admin, course, "'&|!():*"), []);
  assert.equal((await search(admin, course, "a")).status, 400);
  const byId = await search(admin, { slug: course.id }, "useEffect cleanup");
  assert.deepEqual(byId.moments, moments);
});

await test("words said across the border of two pieces are found, and a word of one piece once", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  await publish(course.lessons[0]!, [
    [57, "Now the debounce"],
    [61, "timer runs."],
  ]);
  await readAll();
  const across = await search(admin, course, "debounce timer");
  assert.deepEqual(
    across.moments.map((moment) => moment.startSeconds),
    [57],
  );
  const one = await search(admin, course, "timer");
  assert.deepEqual(
    one.moments.map((moment) => moment.startSeconds),
    [61],
  );
});

await test("two languages are both searched, and a moment said in both is shown once", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const lesson = course.lessons[0]!;
  await publish(
    lesson,
    [
      [59, "Yeh promise hai."],
      [300, "Ab promise phir se, dhyan se."],
    ],
    "hi-Latn",
  );
  await publish(lesson, [[61, "This is a promise."]], "en");
  await readAll();

  const { moments } = await search(admin, course, "promise");
  assert.deepEqual(
    moments.map(({ language, startSeconds }) => [language, startSeconds]),
    [
      ["en", 61],
      ["hi-Latn", 300],
    ],
  );
  assert.equal((await search(admin, course, "dhyan")).moments.length, 1);
});

await test("a lesson shows its first three moments, and the answer says there are more", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  await publish(
    course.lessons[0]!,
    [0, 60, 120, 180].map((at): Said => [at, "The loop."]),
  );
  await readAll();
  const { moments, hasMore } = await search(admin, course, "loop");
  assert.deepEqual(
    moments.map((moment) => moment.startSeconds),
    [0, 60, 120],
  );
  assert.equal(hasMore, true);
});

await test("a file with a new name is read again, also when nothing else of its row changed", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const lesson = course.lessons[0]!;
  await publish(lesson, [[1, "An old sentence."]]);
  await readAll();
  assert.deepEqual(await lessonsFound(admin, course, "old"), [1]);

  await publish(lesson, [[1, "A corrected sentence."]]);
  await readAll();
  assert.deepEqual(await lessonsFound(admin, course, "old"), []);
  assert.deepEqual(await lessonsFound(admin, course, "corrected"), [1]);
});

await test("a file that is not there yet is read later, and holds no other lesson back", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  const [late, ready] = course.lessons;
  const key = await publish(late!, null);
  await publish(ready!, [[1, "A generator."]]);
  warnings.length = 0;
  await readAll();
  assert.equal(warnings.length, 1);
  assert.deepEqual(await lessonsFound(admin, course, "generator"), [2]);

  flow.storage.put(key, vtt([[1, "Another generator."]]), "text/vtt");
  await readAll();
  assert.deepEqual(
    await lessonsFound(admin, course, "generator"),
    [2],
    "not before its wait is over",
  );
  await waitIsOver(late!.id);
  await readAll();
  assert.deepEqual(await lessonsFound(admin, course, "generator"), [1, 2]);
});

await test("a file replaced under its own name is read again, and an unchanged one is not", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const lesson = course.lessons[0]!;
  const key = await publish(lesson, [[1, "A sentence taken out."]]);
  await readAll();
  const pieces = () =>
    flow.database
      .selectFrom("lesson_segments")
      .select("id")
      .where("lesson_id", "=", lesson.id)
      .execute();
  const before = await pieces();

  await waitIsOver(lesson.id);
  await readAll();
  assert.deepEqual(await pieces(), before);

  flow.storage.put(key, vtt([[1, "A sentence put in."]]), "text/vtt");
  await waitIsOver(lesson.id);
  await readAll();
  assert.deepEqual(await lessonsFound(admin, course, "taken"), []);
  assert.deepEqual(await lessonsFound(admin, course, "put"), [1]);
});

await test("on a storage that gives no ETag, a replaced file of the same size is read again too", async (t) => {
  const { storage } = flow.services;
  const head = storage.headObject.bind(storage);
  t.mock.method(storage, "headObject", async (key: string) => {
    const found = await head(key);
    return found && { ...found, etag: undefined };
  });
  const course = await createCourse(flow, { lessons: [{}] });
  const lesson = course.lessons[0]!;
  const key = await publish(lesson, [[1, "The word is apple."]]);
  await readAll();
  const pieces = () =>
    flow.database
      .selectFrom("lesson_segments")
      .select("id")
      .where("lesson_id", "=", lesson.id)
      .execute();
  const before = await pieces();

  await waitIsOver(lesson.id);
  await readAll();
  assert.deepEqual(await pieces(), before, "unchanged, so not written again");

  flow.storage.put(key, vtt([[1, "The word is grape."]]), "text/vtt");
  await waitIsOver(lesson.id);
  await readAll();
  assert.deepEqual(await lessonsFound(admin, course, "apple"), []);
  assert.deepEqual(await lessonsFound(admin, course, "grape"), [1]);
});

await test("a file that never comes is looked for less and less, at least once a day, and a new one at once", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const lesson = course.lessons[0]!;
  await publish(lesson, null);
  const waits: number[] = [];
  for (let look = 0; look < 10; look += 1) {
    const from = Date.now();
    await readAll();
    const { search_check_at } = await flow.database
      .selectFrom("lesson_subtitles")
      .select("search_check_at")
      .where("lesson_id", "=", lesson.id)
      .executeTakeFirstOrThrow();
    waits.push(Math.round((search_check_at!.getTime() - from) / 60_000));
    await waitIsOver(lesson.id);
  }
  assert.deepEqual(waits, [10, 20, 40, 80, 160, 320, 640, 1280, 1440, 1440]);

  await readAll();
  await publish(lesson, [[1, "A memo."]]);
  await readAll();
  assert.deepEqual(await lessonsFound(admin, course, "memo"), [1]);
});

await test("two servers reading at once read each file once", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}, {}, {}] });
  for (const lesson of course.lessons)
    await publish(lesson, [[1, "An iterator."]]);
  await Promise.all([readAll(), readAll(), readAll()]);
  const { count } = await flow.database
    .selectFrom("lesson_segments")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where(
      "lesson_id",
      "in",
      course.lessons.map((lesson) => lesson.id),
    )
    .executeTakeFirstOrThrow();
  assert.equal(Number(count), 4);
});

await test("a lesson with a new video is not found by its old video's words", async () => {
  const course = await spokenCourse({ lessons: [{}, {}] });
  const other = await createCourse(flow, { lessons: [{}] });
  await flow.database
    .updateTable("course_lessons")
    .set({ content_media_id: other.lessons[0]!.mediaId })
    .where("id", "=", course.lessons[0]!.id)
    .execute();
  assert.deepEqual(await lessonsFound(admin, course), [2]);
});

// Who finds what. Lesson 1 is a preview, 2 and 3 are locked.
const paidLessons = [{ preview: true }, {}, {}];

await test("a paid course: everyone finds the preview only, whoever has it finds every lesson, until it ends", async () => {
  const course = await spokenCourse({ lessons: paidLessons });
  const { client, userId } = await signedUpLearner(flow);
  const { client: stranger } = await signedUpLearner(flow);

  assert.deepEqual(await lessonsFound(flow.visitor(), course), [1]);
  assert.deepEqual(await lessonsFound(client, course), [1]);

  await grant(userId, course);
  assert.deepEqual(await lessonsFound(client, course), [1, 2, 3]);
  assert.deepEqual(await lessonsFound(stranger, course), [1]);

  await flow.database
    .updateTable("access_grants")
    .set({ valid_until: new Date(Date.now() - 1_000) })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();
  assert.deepEqual(await lessonsFound(client, course), [1]);
});

await test("access that is taken back closes the search again", async () => {
  const course = await spokenCourse({ lessons: paidLessons });
  const { client, userId } = await signedUpLearner(flow);
  await grant(userId, course);
  assert.deepEqual(await lessonsFound(client, course), [1, 2, 3]);
  await admin.delete(`/v1/access/users/${userId}/courses/${course.id}`);
  assert.deepEqual(await lessonsFound(client, course), [1]);
});

await test("a learner who holds some sections finds only those sections' lessons", async () => {
  const course = await spokenCourse({ lessons: [{}, {}] });
  const section = crypto.randomUUID();
  await flow.database
    .insertInto("course_sections")
    .values({
      id: section,
      course_id: course.id,
      title: "Section 2",
      position: 2,
      deleted_at: null,
    })
    .execute();
  await flow.database
    .updateTable("course_lessons")
    .set({ section_id: section })
    .where("id", "=", course.lessons[1]!.id)
    .execute();
  const { client, userId } = await signedUpLearner(flow);
  await grant(userId, course);
  await flow.database
    .updateTable("access_grants")
    .set({ source: "linked_course", section_ids: [section] })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();

  assert.deepEqual(await lessonsFound(client, course), [2]);
  assert.equal((await play(client, course, 1)).status, 403);
  assert.equal((await play(client, course, 2)).status, 200);
});

await test("a free course: a visitor finds its first lesson, a signed-in learner all; a restricted one needs a grant", async () => {
  const free = await spokenCourse({ pricing: "free", lessons: [{}, {}] });
  const { client } = await signedUpLearner(flow);
  assert.deepEqual(await lessonsFound(flow.visitor(), free), [1]);
  assert.deepEqual(await lessonsFound(client, free), [1, 2]);

  const restricted = await spokenCourse({
    pricing: "free",
    access: "restricted",
    lessons: [{}, {}],
  });
  assert.deepEqual(await lessonsFound(flow.visitor(), restricted), []);
  assert.deepEqual(await lessonsFound(client, restricted), []);
});

await test("a draft is not found, an archived course only by its holders, an unpublished lesson only by staff", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const draft = await spokenCourse({ status: "draft", lessons: paidLessons });
  assert.equal((await search(client, draft, "closure")).status, 404);
  assert.equal((await search(flow.visitor(), draft, "closure")).status, 404);
  assert.deepEqual(await lessonsFound(admin, draft), [1, 2, 3]);

  const archived = await spokenCourse({ lessons: paidLessons });
  await grant(userId, archived);
  await admin.post(`/v1/courses/${archived.id}/archive`);
  const { client: stranger } = await signedUpLearner(flow);
  assert.equal((await search(stranger, archived, "closure")).status, 404);
  assert.deepEqual(await lessonsFound(client, archived), [1, 2, 3]);

  const hidden = await spokenCourse({
    lessons: [{}, { published: false }, {}],
  });
  await grant(userId, hidden);
  assert.deepEqual(await lessonsFound(client, hidden), [1, 3]);
  assert.deepEqual(await lessonsFound(admin, hidden), [1, 2, 3]);

  assert.equal(
    (await search(client, { slug: crypto.randomUUID() }, "closure")).status,
    404,
  );
});

await test("a learner may search 60 times a minute, and another one is not held back by it", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const { client } = await signedUpLearner(flow);
  const { client: other } = await signedUpLearner(flow);
  const statuses = [];
  for (let at = 0; at < 61; at += 1)
    statuses.push((await search(client, course, "closure")).status);
  assert.deepEqual(new Set(statuses.slice(0, 60)), new Set([200]));
  assert.equal(statuses[60], 429);
  assert.equal((await search(other, course, "closure")).status, 200);
});

await flow.close();
