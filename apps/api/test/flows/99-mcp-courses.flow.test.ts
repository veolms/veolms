/**
 * Building a course through an AI app: a draft is built at once, what
 * learners would see waits for the person's Confirm, and nobody reaches
 * another creator's course.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import type {
  AiActionDetail,
  CourseEditorDataResponse,
} from "@veolms/contracts";

import { startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

const flow = await startFlowApp();
const { admin, connected, close } = await startMcp(flow);
const teacher = await connected("buildteacher", "instructor");
const boss = await connected("buildboss", "admin");
/** Another admin for the later tests: Confirm takes 20 clicks a minute. */
const checker = await connected("buildchecker", "admin");

type Shared = CourseEditorDataResponse;
/** The editor's own answer always has these parts. */
type Editor = Required<Omit<Shared, "sections">> & {
  sections: Required<Shared["sections"][number]>[];
};
const editor = async (courseId: string) => {
  const answer = await admin.get<Editor>(`/v1/courses/${courseId}/editor`);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.data!;
};
type Who = typeof boss;
const change = (who: Who, action: string, input: object) =>
  who.act("courses_change", action, input as Record<string, unknown>);
/** A change that runs at once: the id of what it made. */
const now = async (who: Who, action: string, input: object) => {
  const answer = await change(who, action, input);
  assert.equal(answer.done, true, `${action}: ${JSON.stringify(answer)}`);
  return answer.id as string;
};
/** A change that waits; confirmed in the browser when `click` is true. */
const asks = async (
  who: Who,
  action: string,
  input: object,
  { click = true, proof = false } = {},
) => {
  const answer = await change(who, action, input);
  assert.equal(
    answer.status,
    "waiting_for_confirm",
    `${action}: ${JSON.stringify(answer)}`,
  );
  const id = answer.confirmId as string;
  if (!click) return id;
  const done = await who.browser.post<{ state: string; error: string | null }>(
    `/v1/ai-actions/${id}/confirm`,
    proof ? { proof: { kind: "code", code: who.backupCodes.shift()! } } : {},
  );
  assert.equal(done.status, 200, `${action}: ${JSON.stringify(done.body)}`);
  assert.equal(
    done.body.data!.state,
    "done",
    `${action}: ${done.body.data!.error}`,
  );
  return id;
};
const refused = async (who: Who, action: string, input: object) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call("courses_change", { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  return answer.text;
};

await test("a draft course is built at once, lesson by lesson", async () => {
  const courseId = await now(teacher, "create_course", { title: "Streams" });
  const sectionId = await now(teacher, "add_section", {
    courseId,
    title: "Basics",
  });
  const lessonIds: string[] = [];
  for (const title of ["What is a stream", "Reading", "Writing"])
    lessonIds.push(
      await now(teacher, "add_lesson", {
        courseId,
        sectionId,
        title,
        contentType: "document",
      }),
    );
  await now(teacher, "set_lesson_content", {
    courseId,
    lessonId: lessonIds[0],
    kind: "document",
    body: "# Streams\n\nThey carry data in pieces.",
  });
  await now(teacher, "edit_lesson", {
    courseId,
    lessonId: lessonIds[1],
    title: "Reading a stream",
  });
  await now(teacher, "reorder_lessons", {
    courseId,
    sectionId,
    orderedLessonIds: [lessonIds[1], lessonIds[0], lessonIds[2]],
  });
  await now(teacher, "edit_course", {
    courseId,
    shortDescription: "Data in pieces.",
  });
  await now(teacher, "add_include", { courseId, text: "3 lessons" });
  await now(teacher, "edit_settings", { courseId, allowComments: false });

  const made = await editor(courseId);
  assert.equal(made.course.status, "draft");
  assert.deepEqual(
    made.sections[0]!.lessons.map((lesson) => [
      lesson.title,
      lesson.isPublished,
    ]),
    [
      ["Reading a stream", true],
      ["What is a stream", true],
      ["Writing", true],
    ],
  );
  assert.equal(made.settings!.allowComments, false);
  assert.deepEqual(
    made.includes.map((line) => line.text),
    ["3 lessons"],
  );
  const early = await refused(teacher, "publish_course", { courseId });
  assert.match(early, /cannot be published yet/u);
});

const live = await createCourse(flow, {
  title: "Live course",
  lessons: [{ title: "First" }, { title: "Second" }],
});
await flow.database
  .updateTable("courses")
  .set({ creator_id: teacher.userId })
  .where("id", "=", live.id)
  .execute();
clearAllCaches();
const courseId = live.id;

await test("on a live course a new lesson arrives hidden, and is shown only after a Confirm", async () => {
  const sectionId = (await editor(courseId)).sections[0]!.id;
  const lessonId = await now(teacher, "add_lesson", {
    courseId,
    sectionId,
    title: "Third",
    contentType: "document",
  });
  const find = async () =>
    (await editor(courseId)).sections[0]!.lessons.find(
      (lesson) => lesson.id === lessonId,
    )!;
  assert.equal((await find()).isPublished, false);
  const curriculum = await flow
    .visitor()
    .get(`/v1/courses/${live.slug}/curriculum`);
  assert.equal(curriculum.status, 200);
  assert.doesNotMatch(JSON.stringify(curriculum.body), /Third/u);
  // Nobody sees it yet, so it is still edited at once.
  await now(teacher, "edit_lesson", { courseId, lessonId, title: "Third one" });
  await asks(teacher, "publish_lesson", { courseId, lessonIds: [lessonId] });
  assert.equal((await find()).isPublished, true);
  await asks(teacher, "hide_lesson", { courseId, lessonIds: [lessonId] });
  assert.equal((await find()).isPublished, false);
});

await test("on a live course what learners see waits: section, lesson, settings, card", async () => {
  const lessonId = live.lessons[0]!.id;
  const before = await editor(courseId);
  for (const [action, input] of [
    ["add_section", { title: "Later" }],
    ["edit_course", { title: "Renamed" }],
    ["edit_lesson", { lessonId, title: "First, again" }],
    ["edit_settings", { allowComments: !before.settings?.allowComments }],
    ["add_include", { text: "More" }],
  ] as const)
    await asks(teacher, action, { courseId, ...input }, { click: false });
  assert.deepEqual(await editor(courseId), before, "nothing changed yet");
  await asks(teacher, "edit_course", { courseId, title: "Renamed" });
  assert.equal((await editor(courseId)).course.title, "Renamed");
});

await test("edit_lesson cannot show or hide a lesson, and an empty change is refused", async () => {
  const lessonId = live.lessons[0]!.id;
  assert.match(
    await refused(teacher, "edit_lesson", {
      courseId,
      lessonId,
      isPublished: false,
    }),
    /isPublished/u,
  );
  await refused(teacher, "edit_lesson", { courseId, lessonId });
  await refused(teacher, "edit_course", { courseId });
});

await test("a lesson of another course is not found", async () => {
  const other = await createCourse(flow, { title: "Somebody else's" });
  const lessonIds = [other.lessons[0]!.id];
  assert.match(
    await refused(teacher, "delete_lesson", { courseId, lessonIds }),
    /LESSON_NOT_FOUND/u,
  );
  assert.match(
    await refused(teacher, "delete_lesson", { courseId: other.id, lessonIds }),
    /FORBIDDEN|UNAUTHORIZED|403|cannot/iu,
  );
});

await test("a price waits for a Confirm with a code", async () => {
  const price = { courseId, price: 900, salePrice: 450, currency: "INR" };
  const id = await asks(boss, "set_price", price, { click: false });
  const shown = await boss.browser.get<{
    proofNeeded: boolean;
    changes: { field: string; after: unknown }[];
  }>(`/v1/ai-actions/${id}`);
  assert.equal(shown.body.data!.proofNeeded, true);
  assert.equal(
    shown.body.data!.changes.find((line) => line.field === "salePrice")!.after,
    450,
  );
  const without = await boss.browser.post(`/v1/ai-actions/${id}/confirm`, {});
  assert.equal(without.status, 400);
  await asks(boss, "set_price", price, { proof: true });
  assert.equal((await editor(courseId)).pricing!.salePrice, 450);
});

await test("notes are published and deleted after a Confirm, and an undo brings them back", async () => {
  const lessonId = live.lessons[0]!.id;
  const path = `/v1/courses/${courseId}/lessons/${lessonId}/notes`;
  const saved = await admin.put(`${path}/draft`, {
    doc: {
      schemaVersion: 1,
      blocks: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "About timers", marks: [] }],
        },
      ],
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const id = await asks(
    teacher,
    "publish_notes",
    { courseId, lessonId },
    { click: false },
  );
  const shown = await teacher.browser.get<{ changes: unknown[] }>(
    `/v1/ai-actions/${id}`,
  );
  assert.deepEqual(shown.body.data!.changes, [
    { field: "notes", before: null, after: "About timers" },
  ]);
  await asks(teacher, "publish_notes", { courseId, lessonId });
  assert.equal((await admin.get(path)).status, 200);
  const gone = await asks(teacher, "delete_notes", { courseId, lessonId });
  assert.equal((await admin.get(path)).status, 404);
  const undone = await teacher.browser.post(`/v1/ai-actions/${gone}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal((await admin.get(path)).status, 200);
});

await test("a deleted section comes back with its lessons", async () => {
  const course = await createCourse(flow, { status: "draft" });
  const section = (await editor(course.id)).sections[0]!;
  await asks(boss, "delete_section", {
    courseId: course.id,
    sectionIds: [section.id],
  });
  assert.equal((await editor(course.id)).sections.length, 0);
  await now(boss, "restore_section", {
    courseId: course.id,
    sectionId: section.id,
  });
  assert.equal(
    (await editor(course.id)).sections[0]!.lessons.length,
    section.lessons.length,
  );
  assert.match(
    await refused(boss, "restore_section", {
      courseId: course.id,
      sectionId: section.id,
    }),
    /NOT_DELETED/u,
  );
});

await test("a course goes to the bin and comes back only after a Confirm each time", async () => {
  const course = await createCourse(flow, { title: "To the bin" });
  await asks(boss, "delete_course", { courseId: course.id });
  assert.equal(
    (await admin.get(`/v1/courses/${course.id}/editor`)).status,
    404,
  );
  await asks(boss, "restore_from_bin", { deletedCourseId: course.id });
  assert.equal((await editor(course.id)).course.title, "To the bin");
});

await test("a short link inside the site is made at once; one to another site waits", async () => {
  const link = { mode: "redirect", redirectStatus: 302, keepStorage: false };
  await now(boss, "add_short_link", {
    ...link,
    path: `/in-${process.pid}`,
    destination: `/courses/${live.slug}/overview`,
  });
  const out = {
    ...link,
    path: `/out-${process.pid}`,
    destination: "https://example.com/page",
  };
  await asks(boss, "add_short_link", out, { click: false });
  await asks(
    boss,
    "add_short_link",
    { ...out, destination: "//example.com/page" },
    { click: false },
  );
});

await test("a teacher is not offered what is only for the whole academy", async () => {
  const help = await teacher.call("courses_change", { action: "help" });
  const names = (help.json as { actions: { action: string }[] }).actions.map(
    (one) => one.action,
  );
  assert.ok(names.includes("edit_lesson"));
  for (const action of [
    "add_short_link",
    "restore_from_bin",
    "delete_category",
  ])
    assert.ok(!names.includes(action), action);
});

const picture = {
  filename: "map.png",
  contentType: "image/png",
  fileSize: 68,
  type: "image",
  visibility: "public",
};

await test("a file sent from the computer ends up in a draft lesson; other people cannot finish it", async () => {
  const draft = await createCourse(flow, {
    status: "draft",
    lessons: [{ title: "Picture", video: "none" }],
  });
  await refused(teacher, "upload_link", { courseId: draft.id, ...picture });
  const link = await change(boss, "upload_link", {
    courseId: draft.id,
    ...picture,
  });
  assert.equal(link.partSize, null);
  flow.storage.upload(link.uploadUrl as string);
  const mediaId = link.mediaId as string;
  await refused(teacher, "upload_done", { courseId, mediaId });
  const done = await change(boss, "upload_done", {
    courseId: draft.id,
    mediaId,
  });
  assert.equal(done.status, "ready");
  await now(boss, "set_lesson_content", {
    courseId: draft.id,
    lessonId: draft.lessons[0]!.id,
    kind: "image",
    mediaId,
  });
  const text = JSON.stringify(await editor(draft.id));
  assert.ok(text.includes(mediaId));

  await now(boss, "add_resource", {
    courseId: draft.id,
    lessonId: draft.lessons[0]!.id,
    mediaAssetId: mediaId,
    title: "The map",
  });
  const files = async () => {
    const { resources } = (await editor(draft.id)).sections[0]!.lessons[0]!;
    return resources ?? [];
  };
  const [file] = await files();
  assert.equal(file!.title, "The map");
  await asks(boss, "remove_resource", {
    courseId: draft.id,
    resourceIds: [file!.id],
  });
  assert.equal((await files()).length, 0);
  await now(boss, "restore_resource", {
    courseId: draft.id,
    resourceId: file!.id,
  });
  assert.equal((await files()).length, 1);
  await asks(
    boss,
    "clear_lesson_content",
    {
      courseId: draft.id,
      lessonId: draft.lessons[0]!.id,
      kind: "image",
    },
    { proof: true },
  );
});

await test("a file goes to learners only once its upload address is dead", async () => {
  const sender = await connected("buildsender", "admin");
  const shown = await createCourse(flow, {
    lessons: [{ title: "First" }, { title: "Second", video: "none" }],
  });
  const at = { courseId: shown.id };
  const link = await change(sender, "upload_link", { ...at, ...picture });
  flow.storage.upload(link.uploadUrl as string);
  const mediaId = link.mediaId as string;
  const direct = (action: string, input: object) =>
    sender.call("courses_change", { action, input: { ...at, ...input } });
  assert.equal((await direct("upload_done", { mediaId })).isError, false);
  const content = {
    lessonId: shown.lessons[1]!.id,
    kind: "image",
    mediaId,
  };
  const early = await direct("set_lesson_content", content);
  assert.match(early.text, /^FILE_JUST_SENT.*map\.png/su);
  await takeABreak(flow, sender.userId);
  const id = await asks(
    sender,
    "set_lesson_content",
    { ...at, ...content },
    { click: false },
  );
  const { body } = await sender.browser.get(`/v1/ai-actions/${id}`);
  assert.match(JSON.stringify(body), /map\.png/u, "the page names the file");

  // Another file of the same size lies there now: the click is refused
  // and the app has to ask again, about the file as it is.
  const { storage_key } = await flow.database
    .selectFrom("media_assets")
    .select("storage_key")
    .where("id", "=", mediaId)
    .executeTakeFirstOrThrow();
  const click = (request: string) =>
    sender.browser.post<{ state: string }>(
      `/v1/ai-actions/${request}/confirm`,
      {},
    );
  flow.storage.put(
    storage_key,
    Buffer.alloc(picture.fileSize, "x"),
    picture.contentType,
  );
  const swapped = await click(id);
  assert.equal(swapped.status, 409, JSON.stringify(swapped.body));
  const again = await asks(
    sender,
    "set_lesson_content",
    { ...at, ...content },
    { click: false },
  );
  const done = await click(again);
  assert.equal(done.body.data?.state, "done", JSON.stringify(done.body));

  // Still on its way, however long ago its address was asked for.
  await flow.database
    .updateTable("media_assets")
    .set({ status: "uploading" })
    .where("id", "=", mediaId)
    .execute();
  const unfinished = await direct("set_lesson_content", content);
  assert.match(unfinished.text, /^FILE_JUST_SENT/u);
});

await test("a file too big, or a page stored in public, is refused before any address is given", async () => {
  for (const wrong of [
    { fileSize: 11 * 1024 * 1024 },
    { contentType: "image/svg+xml" },
  ])
    await refused(boss, "upload_link", { courseId, ...picture, ...wrong });
});

await test("at most twenty uploads a day", async () => {
  const eager = await connected("buildeager", "admin");
  for (let sent = 0; sent < 20; sent += 1)
    await change(eager, "upload_link", { courseId, ...picture });
  assert.match(
    await refused(eager, "upload_link", { courseId, ...picture }),
    /At most 20 of these in 24 hours/u,
  );
});

await test("a YouTube import names its lesson and the right to use the video", async () => {
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const lessonId = live.lessons[0]!.id;
  await refused(boss, "youtube_import", {
    courseId,
    url,
    rightsConfirmed: true,
  });
  await refused(boss, "youtube_import", { courseId, lessonId, url });
  await asks(
    boss,
    "youtube_import",
    { courseId, lessonId, url, rightsConfirmed: true },
    { click: false },
  );
});

await test("a course is opened, announced, put on sale in parts and with another course, and taken back", async () => {
  const shop = await createCourse(flow, { title: "Shop", status: "draft" });
  const gift = await createCourse(flow, { title: "Gift" });
  const at = { courseId: shop.id };
  const sectionIds = [(await editor(shop.id)).sections[0]!.id];
  const api = `/v1/courses/${shop.id}`;
  const list = async (path: string) =>
    (await admin.get<{ items: { courseId: string; title: string }[] }>(path))
      .body.data!.items;

  await asks(
    boss,
    "set_access_rules",
    {
      ...at,
      accessType: "everyone",
      durationType: "fixed_duration",
      durationDays: 90,
    },
    { proof: true },
  );
  await asks(
    boss,
    "add_partial_offer",
    { ...at, title: "Half", salePrice: 100, sectionIds },
    { proof: true },
  );
  const [part] = await list(`${api}/partial-access`);
  const ofPart = { ...at, partialCourseId: part!.courseId };
  await asks(
    boss,
    "edit_partial_offer",
    { ...ofPart, title: "First half", sectionIds },
    { proof: true },
  );
  assert.equal((await list(`${api}/partial-access`))[0]!.title, "First half");
  await asks(boss, "delete_partial_offer", ofPart, { proof: true });
  assert.deepEqual(await list(`${api}/partial-access`), []);

  const linked = { ...at, linkedCourseId: gift.id };
  await asks(boss, "add_linked_course", linked, { proof: true });
  assert.equal((await list(`${api}/linked-courses`))[0]!.title, "Gift");
  await asks(boss, "remove_linked_course", linked, { proof: true });
  assert.deepEqual(await list(`${api}/linked-courses`), []);

  await asks(boss, "set_free_preview", {
    ...at,
    lessonIds: [shop.lessons[0]!.id],
    on: true,
  });
  assert.equal(
    (await editor(shop.id)).sections[0]!.lessons[0]!.isPreview,
    true,
  );
  await asks(boss, "delete_lesson", {
    ...at,
    lessonIds: [shop.lessons[1]!.id],
  });
  await now(boss, "restore_lesson", { ...at, lessonId: shop.lessons[1]!.id });
  await now(boss, "edit_section", {
    ...at,
    sectionId: sectionIds[0],
    title: "Start",
  });
  const second = await now(boss, "add_section", { ...at, title: "End" });
  await now(boss, "reorder_sections", {
    ...at,
    orderedSectionIds: [second, sectionIds[0]],
  });
  assert.deepEqual(
    (await editor(shop.id)).sections.map((section) => section.title),
    ["End", "Start"],
  );
  await asks(boss, "delete_section", { ...at, sectionIds: [second] });

  const early = await refused(boss, "notify_learners", at);
  assert.match(early, /COURSE_NOT_PUBLISHED/u);
  // What publishing also needs: a picture.
  await flow.database
    .updateTable("courses")
    .set({ thumbnail_url: "https://cdn.flow.test/shop.png" })
    .where("id", "=", shop.id)
    .execute();
  const said = await boss.call("courses_change", {
    action: "publish_course",
    input: at,
  });
  if (said.isError) assert.match(said.text, /cannot be published yet/u);
  await asks(boss, "notify_learners", { courseId: gift.id });
  await asks(boss, "unpublish_course", { courseId: gift.id });
  assert.equal((await editor(gift.id)).course.status, "draft");

  // A draft is edited without a click, so publishing shows all that is in it.
  await now(boss, "edit_course", {
    courseId: gift.id,
    description: "Pay at https://not-ours.example",
  });
  const picture = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id: picture,
      owner_id: boss.userId,
      type: "image",
      storage_provider: "s3",
      storage_key: `flow/${picture}.webp`,
      original_filename: "gift-cover.webp",
      mime_type: "image/webp",
      size_bytes: 1000,
      metadata: {},
      status: "ready",
    })
    .execute();
  await flow.database
    .updateTable("courses")
    .set({ thumbnail_media_id: picture })
    .where("id", "=", gift.id)
    .execute();
  const id = await asks(
    boss,
    "publish_course",
    { courseId: gift.id },
    { click: false },
  );
  const page = await boss.browser.get<{
    changes: { field: string; after: unknown }[];
  }>(`/v1/ai-actions/${id}`);
  const shown = page.body.data!.changes.find(
    ({ field }) => field === "content",
  );
  assert.match(JSON.stringify(shown?.after), /not-ours\.example/u);
  assert.match(JSON.stringify(shown?.after), /gift-cover\.webp/u);
  assert.match(JSON.stringify(shown?.after), /"salePrice"/u);
});

await test("the card, the ready-made lines, categories, order and links are kept in hand", async () => {
  // Their own person: Confirm takes at most 20 clicks a minute.
  const keeper = await connected("buildkeeper", "admin");
  const draft = await createCourse(flow, { status: "draft" });
  const at = { courseId: draft.id };
  const lines = async () => (await editor(draft.id)).includes;
  await now(keeper, "add_include", { ...at, text: "One" });
  await now(keeper, "add_include", { ...at, text: "Two" });
  const [one, two] = await lines();
  await now(keeper, "edit_include", { ...at, includeId: one!.id, text: "1" });
  await now(keeper, "reorder_includes", {
    ...at,
    orderedIds: [two!.id, one!.id],
  });
  assert.deepEqual(
    (await lines()).map((line) => line.text),
    ["Two", "1"],
  );
  const gone = await asks(keeper, "delete_include", {
    ...at,
    includeId: two!.id,
  });
  assert.equal((await lines()).length, 1);
  const undone = await keeper.browser.post(`/v1/ai-actions/${gone}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal((await lines()).length, 2);

  const optionId = await now(keeper, "add_include_option", { text: "Ready" });
  await now(keeper, "edit_include_option", { optionId, text: "Ready made" });
  await asks(keeper, "delete_include_option", { optionId }, { proof: true });
  const categoryId = await now(keeper, "add_category", {
    name: `Kept ${process.pid}`,
  });
  await asks(keeper, "delete_category", { categoryId }, { proof: true });
  const all = (
    await admin.get<{ courses: { id: string }[] }>("/v1/courses/mine")
  ).body.data!.courses.map((course) => course.id);
  assert.match(
    await refused(keeper, "set_course_order", { orderedCourseIds: [draft.id] }),
    /every course/u,
  );
  await asks(keeper, "set_course_order", { orderedCourseIds: all.reverse() });
  const linkId = await now(keeper, "add_short_link", {
    path: `/kept-${process.pid}`,
    destination: `/courses/${live.slug}/overview`,
    mode: "redirect",
    redirectStatus: 302,
    keepStorage: false,
  });
  await asks(keeper, "edit_short_link", { linkId, isActive: false });
  await asks(keeper, "delete_short_link", { linkId }, { proof: true });
  await change(keeper, "retry_static_page", at);
});

await test("an app cannot spoil a video, or bring one in, without a click", async () => {
  const course = await createCourse(flow, { title: "Files" });
  const lessonId = course.lessons[0]!.id;
  const file = async (ownerId: string) => {
    const id = crypto.randomUUID();
    await flow.database
      .insertInto("media_assets")
      .values({
        id,
        owner_id: ownerId,
        type: "video",
        storage_provider: "s3",
        storage_key: `flow/${id}.mp4`,
        original_filename: "timers.mp4",
        mime_type: "video/mp4",
        size_bytes: 1000,
        metadata: {},
        status: "processing",
      })
      .execute();
    return id;
  };
  const strange = await file(teacher.userId);
  const at = { courseId: course.id };
  for (const action of [
    "cancel_processing",
    "retry_processing",
    "upload_done",
    "upload_abort",
    "youtube_retry",
    "youtube_cancel",
  ])
    assert.match(
      await refused(checker, action, { ...at, mediaId: strange }),
      /FILE_NOT_FOUND/u,
      action,
    );

  const own = await file(checker.userId);
  await asks(
    checker,
    "cancel_processing",
    { ...at, mediaId: own },
    { click: false },
  );

  await flow.database
    .updateTable("course_lessons")
    .set({ is_published: false })
    .where("id", "=", lessonId)
    .execute();
  await flow.database
    .insertInto("youtube_import_jobs")
    .values({
      id: crypto.randomUUID(),
      media_id: own,
      owner_id: checker.userId,
      course_id: course.id,
      lesson_id: lessonId,
      source_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      youtube_id: "dQw4w9WgXcQ",
      qualities: JSON.stringify([]),
      status: "failed",
    })
    .execute();
  await asks(
    checker,
    "youtube_retry",
    { ...at, mediaId: own },
    { click: false },
  );
  // While the video is on its way, nobody can know what would be shown.
  await flow.database
    .updateTable("youtube_import_jobs")
    .set({
      status: "resolving",
      lease_expires_at: new Date(Date.now() + 86_400_000),
    })
    .where("media_id", "=", own)
    .execute();
  assert.match(
    await refused(checker, "publish_lesson", { ...at, lessonIds: [lessonId] }),
    /IMPORT_RUNNING/u,
  );
  await flow.database
    .deleteFrom("youtube_import_jobs")
    .where("media_id", "=", own)
    .execute();
});

await test("a lesson's new kind shows what learners will open", async () => {
  const course = await createCourse(flow, { title: "Another kind" });
  const at = { courseId: course.id, lessonId: course.lessons[0]!.id };
  const id = await asks(
    checker,
    "edit_lesson",
    { ...at, contentType: "document" },
    { click: false },
  );
  const page = await checker.browser.get<AiActionDetail>(
    `/v1/ai-actions/${id}`,
  );
  const fields = page.body.data!.changes.map(({ field }) => field);
  assert.ok(fields.includes("opens"), fields.join());
});

await test("what is rewritten after the ask is not published by the click", async () => {
  const course = await createCourse(flow, { title: "Rewritten" });
  const at = { courseId: course.id };
  const lessonId = course.lessons[0]!.id;
  await asks(checker, "hide_lesson", { ...at, lessonIds: [lessonId] });
  const input = { ...at, lessonIds: [lessonId] };
  for (const action of ["publish_lesson", "set_free_preview"]) {
    const id = await asks(
      checker,
      action,
      action === "set_free_preview" ? { ...input, on: true } : input,
      { click: false },
    );
    await now(checker, "set_lesson_content", {
      ...at,
      lessonId,
      kind: "document",
      body: `Written after ${action}`,
    });
    const answer = await checker.browser.post(
      `/v1/ai-actions/${id}/confirm`,
      {},
    );
    assert.equal(answer.status, 409, action);
    assert.match(JSON.stringify(answer.body), /CONFIRM_CHANGED/u);
  }
});

await test("a part sold on its own is not changed as if it were a course", async () => {
  const course = await createCourse(flow, { title: "Whole" });
  const at = { courseId: course.id };
  await asks(
    checker,
    "add_partial_offer",
    {
      ...at,
      title: "Half",
      salePrice: 100,
      sectionIds: [(await editor(course.id)).sections[0]!.id],
    },
    { proof: true },
  );
  const { items } = (
    await admin.get<{ items: { courseId: string }[] }>(
      `/v1/courses/${course.id}/partial-access`,
    )
  ).body.data!;
  for (const [action, input] of [
    ["unpublish_course", {}],
    ["delete_course", {}],
    ["edit_course", { title: "Mine" }],
  ] as const)
    assert.match(
      await refused(checker, action, {
        courseId: items[0]!.courseId,
        ...input,
      }),
      /edit_partial_offer/u,
      action,
    );
});

await test("a price request says and keeps what the price really becomes", async () => {
  const course = await createCourse(flow, { title: "Badge" });
  const at = { courseId: course.id, currency: "INR" };
  const badge = async () =>
    ((await editor(course.id)).pricing as { showDiscountBadge?: boolean })
      .showDiscountBadge;
  await asks(
    checker,
    "set_price",
    { ...at, price: 900, salePrice: 450, showDiscountBadge: true },
    { proof: true },
  );
  assert.equal(await badge(), true);
  await asks(
    checker,
    "set_price",
    { ...at, price: 800, salePrice: 400 },
    { proof: true },
  );
  assert.equal(await badge(), true, "the badge stays when it is not named");

  await asks(
    checker,
    "set_price",
    { ...at, price: 800, salePrice: 400, linkedOnly: true },
    { proof: true },
  );
  const id = await asks(
    checker,
    "set_price",
    { ...at, price: 999, salePrice: 999 },
    { click: false },
  );
  const shown = await checker.browser.get<{ summary: string }>(
    `/v1/ai-actions/${id}`,
  );
  assert.doesNotMatch(shown.body.data!.summary, /999/u);
});

await test("a changed link in the notes is shown on the page", async () => {
  const course = await createCourse(flow, { title: "Links" });
  const input = { courseId: course.id, lessonId: course.lessons[0]!.id };
  const save = async (href: string) => {
    const saved = await admin.put(
      `/v1/courses/${input.courseId}/lessons/${input.lessonId}/notes/draft`,
      {
        doc: {
          schemaVersion: 1,
          blocks: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Docs", marks: [{ type: "link", href }] },
              ],
            },
          ],
        },
      },
    );
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
  };
  await save("https://nodejs.org/");
  await asks(checker, "publish_notes", input);
  await save("https://elsewhere.example/");
  const id = await asks(checker, "publish_notes", input, { click: false });
  const shown = await checker.browser.get<{ changes: unknown[] }>(
    `/v1/ai-actions/${id}`,
  );
  assert.deepEqual(shown.body.data!.changes, [
    {
      field: "links",
      before: ["https://nodejs.org/"],
      after: ["https://elsewhere.example/"],
    },
  ]);
});

await test("a request that can never run is refused at once", async () => {
  const course = await createCourse(flow, { title: "Lines", status: "draft" });
  const at = { courseId: course.id };
  await now(checker, "add_include", { ...at, text: "One" });
  await now(checker, "add_include", { ...at, text: "Two" });
  const [one] = (await editor(course.id)).includes;
  assert.match(
    await refused(checker, "reorder_includes", {
      ...at,
      orderedIds: [one!.id],
    }),
    /every line/u,
  );
});

await close();
await flow.close();
