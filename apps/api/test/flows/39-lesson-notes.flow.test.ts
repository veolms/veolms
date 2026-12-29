/**
 * Lesson notes through the real API: the owner saves a draft and publishes
 * it, learners read only the published copy and only where they may open
 * the lesson, pictures are given only for the lesson whose notes show them,
 * and a hostile document is refused before it is stored.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { grantPlatformRole } from "@veolms/database";

import type {
  CourseSection,
  LearnerLessonNote,
  LessonMediaLinkResponse,
  LessonNoteDraftResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";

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

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';

function para(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function doc(...blocks: unknown[]) {
  return { schemaVersion: 1, blocks };
}

function image(fields: Record<string, unknown>) {
  return {
    type: "image",
    alt: "A picture",
    caption: [],
    width: 1,
    align: "center",
    ...fields,
  };
}

/** A picture in someone's media library, as an upload leaves it. */
async function imageAsset(
  ownerId: string = FLOW_ADMIN.id,
  status: "uploading" | "ready" = "ready",
) {
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id,
      owner_id: ownerId,
      type: "image",
      storage_provider: "s3",
      storage_key: `protected/thumbnails/${id}/original.png`,
      original_filename: `picture-${id.slice(0, 8)}.png`,
      mime_type: "image/png",
      size_bytes: 2048,
      width: null,
      height: null,
      duration_seconds: null,
      metadata: JSON.stringify({}),
      status,
      upload_id: null,
      upload_part_size: null,
    })
    .execute();
  return id;
}

const ownerPath = (course: FlowCourse, index = 0) =>
  `/v1/courses/${course.id}/lessons/${course.lessons[index]!.id}/notes`;

function saveDraft(
  course: FlowCourse,
  body: unknown,
  index = 0,
  client: FlowClient = admin,
) {
  return client.request<LessonNoteDraftResponse>(
    "PUT",
    `${ownerPath(course, index)}/draft`,
    body,
  );
}

function publish(course: FlowCourse, index = 0) {
  return admin.post<LessonNoteDraftResponse>(
    `${ownerPath(course, index)}/publish`,
    {},
  );
}

function readNotes(client: FlowClient, course: FlowCourse, index = 0) {
  return client.get<LearnerLessonNote>(ownerPath(course, index));
}

function noteMedia(
  client: FlowClient,
  course: FlowCourse,
  mediaId: string,
  index = 0,
) {
  return client.get<LessonMediaLinkResponse>(
    `${ownerPath(course, index)}/media/${mediaId}`,
  );
}

await test("draft edits stay hidden until publish", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const visitor = flow.visitor();

  // Nothing yet: the owner has no draft, a learner no notes.
  failsWith(
    await admin.get(`${ownerPath(course)}/draft`),
    404,
    "NOTES_NOT_FOUND",
  );
  failsWith(await readNotes(visitor, course), 404, "NOTES_NOT_PUBLISHED");

  const first = ok(await saveDraft(course, { doc: doc(para("First words")) }));
  assert.equal(first.status, "draft");
  assert.equal(first.publishedAt, null);
  failsWith(await readNotes(visitor, course), 404, "NOTES_NOT_PUBLISHED");

  const published = ok(await publish(course));
  assert.equal(published.status, "published");
  assert.ok(published.publishedAt);
  const read = ok(await readNotes(visitor, course));
  assert.deepEqual(read.doc, doc(para("First words")));
  assert.equal(read.publishedAt, published.publishedAt);

  // The owner saves after publishing: learners still see the published copy.
  const edited = ok(
    await saveDraft(course, {
      doc: doc(para("Second words")),
      expectedUpdatedAt: published.updatedAt,
    }),
  );
  assert.equal(edited.status, "draft");
  assert.equal(edited.publishedAt, published.publishedAt);
  assert.deepEqual(
    ok(await readNotes(visitor, course)).doc,
    doc(para("First words")),
  );
  assert.deepEqual(
    ok(await admin.get<LessonNoteDraftResponse>(`${ownerPath(course)}/draft`))
      .doc,
    doc(para("Second words")),
  );

  ok(await publish(course));
  assert.deepEqual(
    ok(await readNotes(visitor, course)).doc,
    doc(para("Second words")),
  );

  // Deleting removes the notes for everyone.
  ok(await admin.request("DELETE", `${ownerPath(course)}/draft`));
  failsWith(await readNotes(visitor, course), 404, "NOTES_NOT_PUBLISHED");
  failsWith(
    await admin.get(`${ownerPath(course)}/draft`),
    404,
    "NOTES_NOT_FOUND",
  );
});

await test("a code block keeps its file name and line numbers", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const visitor = flow.visitor();
  const code = {
    type: "code",
    language: "javascript",
    caption: [],
    wrap: false,
    code: "const a = 1;\nconst b = 2;",
    fileName: "math.js",
    lineNumbers: true,
  };

  ok(await saveDraft(course, { doc: doc(code) }));
  assert.deepEqual(
    ok(await admin.get<LessonNoteDraftResponse>(`${ownerPath(course)}/draft`))
      .doc,
    doc(code),
  );
  ok(await publish(course));
  assert.deepEqual(ok(await readNotes(visitor, course)).doc, doc(code));

  failsWith(
    await saveDraft(course, {
      doc: doc({ ...code, fileName: "x".repeat(81) }),
    }),
    400,
    "NOTES_INVALID",
  );

  const { fileName: _name, lineNumbers: _numbers, ...plain } = code;
  ok(await saveDraft(course, { doc: doc(plain) }));
  const saved = ok(
    await admin.get<LessonNoteDraftResponse>(`${ownerPath(course)}/draft`),
  ).doc.blocks[0] as unknown as Record<string, unknown>;
  assert.equal("fileName" in saved, false);
  assert.equal("lineNumbers" in saved, false);
});

await test("PUT rejects hostile documents", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const invalid = async (document: unknown) =>
    failsWith(await saveDraft(course, { doc: document }), 400, "NOTES_INVALID");

  await invalid(
    doc({
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "click",
          marks: [{ type: "link", href: "javascript:alert(1)" }],
        },
      ],
    }),
  );
  await invalid(doc({ type: "script", content: [] }));
  await invalid(doc({ type: "html", html: "<img src=x onerror=alert(1)>" }));
  await invalid(
    doc({ type: "embed", provider: "youtube", url: "https://evil.example/v" }),
  );
  await invalid(doc(image({ svg: "<html><script>alert(1)</script></html>" })));
  await invalid({ schemaVersion: 2, blocks: [] });
  await invalid("not a document");

  // Nested deeper than 32 levels: refused before the schema reads it.
  let nested: unknown = para("deep");
  for (let i = 0; i < 40; i += 1) {
    nested = { type: "toggle", summary: [], open: true, children: [nested] };
  }
  await invalid(doc(nested));
  // Arrays nested far past anything the stack could follow.
  // Sent as written: the test's own JSON.stringify could not build it.
  const levels = 200_000;
  failsWith(
    await saveDraft(
      course,
      `{"doc":{"schemaVersion":1,"blocks":[{"type":"paragraph","content":${"[".repeat(levels)}${"]".repeat(levels)}}]}}`,
    ),
    400,
    "NOTES_INVALID",
  );

  // Larger than 1,500,000 bytes (but under the request limit).
  const big = Array.from({ length: 20 }, () => para("x".repeat(80_000)));
  failsWith(
    await saveDraft(course, { doc: doc(...big) }),
    413,
    "NOTES_TOO_LARGE",
  );

  // Nothing was stored.
  const rows = await flow.database
    .selectFrom("course_lesson_notes")
    .select("lesson_id")
    .where("lesson_id", "=", course.lessons[0]!.id)
    .execute();
  assert.deepEqual(rows, []);

  // A learner may not save notes at all.
  const { client } = await signedUpLearner(flow);
  assert.equal(
    (await saveDraft(course, { doc: doc(para("x")) }, 0, client)).status,
    403,
  );
});

await test("PUT rejects an image without mediaId or svg", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const refused = async (block: unknown, code = "NOTES_INVALID") =>
    failsWith(await saveDraft(course, { doc: doc(block) }), 400, code);

  await refused(image({}));
  // A picture still waiting for the paste to fetch it.
  await refused(image({ mediaId: "pending:img-1" }));
  await refused(image({ svg: "pending:img-2" }));
  await refused({
    type: "callout",
    icon: { svg: "pending:img-3" },
    color: "gray_background",
    gap: 8,
    content: [],
    children: [],
  });
  // Notion's own addresses are never kept.
  await refused(
    image({ mediaId: "attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:a.png" }),
  );
  await refused(
    image({
      mediaId: "https://prod-files-secure.s3.us-west-2.amazonaws.com/a.png",
    }),
  );
  // A file that is not a picture, a picture still uploading, or none at
  // all. (Whose file it is follows the media library's rule; the flow's
  // only creator is the admin, who may use anyone's.)
  await refused(
    image({ mediaId: course.lessons[0]!.mediaId! }),
    "INVALID_MEDIA",
  );
  await refused(
    image({ mediaId: await imageAsset(FLOW_ADMIN.id, "uploading") }),
    "INVALID_MEDIA",
  );
  await refused(image({ mediaId: crypto.randomUUID() }), "INVALID_MEDIA");

  // The owner's own picture, and an SVG, are kept.
  const mediaId = await imageAsset();
  const saved = ok(
    await saveDraft(course, {
      doc: doc(image({ mediaId }), image({ svg: SVG })),
    }),
  );
  assert.equal(saved.doc.blocks.length, 2);
  const stored = await flow.database
    .selectFrom("course_lesson_notes")
    .select("doc")
    .where("lesson_id", "=", course.lessons[0]!.id)
    .executeTakeFirstOrThrow();
  assert.ok(!JSON.stringify(stored.doc).includes("pending:"));
});

await test("an SVG with script is saved without it, and learners read the clean copy", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const unsafe =
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">' +
    "<script>alert(1)</script>" +
    '<a href="javascript:alert(1)"><circle r="4"/></a>' +
    '<image href="https://evil.example/track.png"/>' +
    '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>' +
    "</svg>";
  const clean =
    '<svg xmlns="http://www.w3.org/2000/svg"><a><circle r="4"/></a><image/></svg>';
  const callout = (svg: string) => ({
    type: "callout",
    icon: { svg },
    color: "gray_background",
    gap: 8,
    content: [],
    children: [],
  });

  const saved = ok(
    await saveDraft(course, {
      doc: doc(image({ svg: unsafe }), callout(unsafe), image({ svg: SVG })),
    }),
  );
  const expected = doc(
    image({ svg: clean }),
    callout(clean),
    image({ svg: SVG }),
  );
  assert.deepEqual(saved.doc, expected);
  assert.deepEqual(
    ok(await admin.get<LessonNoteDraftResponse>(`${ownerPath(course)}/draft`))
      .doc,
    expected,
  );

  ok(await publish(course));
  assert.deepEqual(ok(await readNotes(flow.visitor(), course)).doc, expected);

  // SVG that cannot be read as XML is refused, not saved as written.
  failsWith(
    await saveDraft(course, {
      doc: doc(
        image({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>' }),
      ),
    }),
    400,
    "NOTES_INVALID",
  );
});

await test("locked lesson notes are refused", async () => {
  const course = await createCourse(flow, {
    pricing: "paid",
    lessons: [{ preview: true }, {}],
  });
  ok(await saveDraft(course, { doc: doc(para("Paid words")) }, 1));
  ok(await publish(course, 1));

  failsWith(
    await readNotes(flow.visitor(), course, 1),
    401,
    "LESSON_LOGIN_REQUIRED",
  );
  const { client } = await signedUpLearner(flow);
  failsWith(await readNotes(client, course, 1), 403, "COURSE_ACCESS_DENIED");
  // The owner reads them.
  const own = await readNotes(admin, course, 1);
  assert.deepEqual(ok(own).doc, doc(para("Paid words")));
  assert.equal(own.headers["cache-control"], "private, no-store");
  // The preview lesson has no notes: open, but nothing to read.
  failsWith(await readNotes(client, course, 0), 404, "NOTES_NOT_PUBLISHED");
});

await test("media from another lesson is 404", async () => {
  const course = await createCourse(flow, {
    lessons: [{ preview: true }, { preview: true }],
  });
  const shown = await imageAsset();
  const elsewhere = await imageAsset();
  const draftOnly = await imageAsset();
  ok(await saveDraft(course, { doc: doc(image({ mediaId: shown })) }, 0));
  ok(await publish(course, 0));
  ok(await saveDraft(course, { doc: doc(image({ mediaId: elsewhere })) }, 1));
  ok(await publish(course, 1));
  // In lesson 0's draft only, not its published copy.
  ok(
    await saveDraft(course, {
      doc: doc(image({ mediaId: shown }), image({ mediaId: draftOnly })),
    }),
  );

  const visitor = flow.visitor();
  const link = await noteMedia(visitor, course, shown);
  const opened = ok(link);
  assert.equal(link.headers["cache-control"], "private, no-store");
  assert.ok(opened.url.includes(shown), "the address names the file");
  assert.equal(opened.mimeType, "image/png");
  assert.ok(Date.parse(opened.expiresAt) > Date.now());

  failsWith(
    await noteMedia(visitor, course, elsewhere),
    404,
    "NOTE_MEDIA_NOT_FOUND",
  );
  failsWith(
    await noteMedia(visitor, course, draftOnly),
    404,
    "NOTE_MEDIA_NOT_FOUND",
  );
  failsWith(
    await noteMedia(visitor, course, crypto.randomUUID()),
    404,
    "NOTE_MEDIA_NOT_FOUND",
  );
});

await test("stale save is 409", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const first = ok(await saveDraft(course, { doc: doc(para("one")) }));
  const second = ok(
    await saveDraft(course, {
      doc: doc(para("two")),
      expectedUpdatedAt: first.updatedAt,
    }),
  );
  assert.notEqual(second.updatedAt, first.updatedAt);

  // Another tab still holds the first version.
  failsWith(
    await saveDraft(course, {
      doc: doc(para("from the old tab")),
      expectedUpdatedAt: first.updatedAt,
    }),
    409,
    "NOTES_CHANGED",
  );
  assert.deepEqual(
    ok(await admin.get<LessonNoteDraftResponse>(`${ownerPath(course)}/draft`))
      .doc,
    doc(para("two")),
  );
});

await test("curriculum marks lessons with notes", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}, {}],
  });
  const hasNotes = async () => {
    const curriculum = ok(
      await flow
        .visitor()
        .get<{ sections: CourseSection[] }>(
          `/v1/courses/${course.slug}/curriculum`,
        ),
    );
    return curriculum.sections.flatMap((section) =>
      (section.lessons ?? []).map((lesson) => lesson.hasNotes),
    );
  };
  // Read once, so the course's content is cached before the notes change.
  assert.deepEqual(await hasNotes(), [false, false, false]);

  ok(await saveDraft(course, { doc: doc(para("draft only")) }, 0));
  ok(await saveDraft(course, { doc: doc(para("published")) }, 1));
  assert.deepEqual(
    await hasNotes(),
    [false, false, false],
    "drafts do not count",
  );

  ok(await publish(course, 1));
  assert.deepEqual(await hasNotes(), [false, true, false]);

  // The editor's curriculum says the same.
  const editor = ok(
    await admin.get<{ sections: CourseSection[] }>(
      `/v1/courses/${course.id}/editor`,
    ),
  );
  assert.deepEqual(
    editor.sections.flatMap((section) =>
      (section.lessons ?? []).map((lesson) => lesson.hasNotes),
    ),
    [false, true, false],
  );

  ok(await admin.request("DELETE", `${ownerPath(course, 1)}/draft`));
  assert.deepEqual(await hasNotes(), [false, false, false]);
});

await test("import-image refuses a source that is not Notion's", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const response = await admin.post(`${ownerPath(course)}/import-image`, {
    blockId: crypto.randomUUID(),
    source: "https://evil.example/x.png",
  });
  assert.equal(response.status, 400);
  const { client } = await signedUpLearner(flow);
  const learner = await client.post(`${ownerPath(course)}/import-image`, {
    blockId: crypto.randomUUID(),
    source: "https://www.notion.so/icons/compass_blue.svg",
  });
  assert.equal(learner.status, 403);
});

/** An instructor of their own: a learner given the instructor role. */
async function instructor(label: string) {
  const account = await signedUpLearner(flow, label);
  await grantPlatformRole(flow.database, {
    userId: account.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const client = flow.visitor();
  const signIn = await client.signIn(account.learner.email);
  assert.equal(signIn.status, 200, JSON.stringify(signIn.body));
  return { client, userId: account.userId };
}

/** A course `createCourse` made, handed to another creator. */
async function courseOf(creatorId: string) {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: creatorId })
    .where("id", "=", course.id)
    .execute();
  return course;
}

await test("an instructor edits notes on their own course and is refused on another's", async () => {
  const alice = await instructor("notesalice");
  const bob = await instructor("notesbob");
  const aliceCourse = await courseOf(alice.userId);
  const bobCourse = await courseOf(bob.userId);

  // Her own course: she saves and publishes.
  ok(
    await saveDraft(aliceCourse, { doc: doc(para("Alice")) }, 0, alice.client),
  );
  ok(await alice.client.post(`${ownerPath(aliceCourse)}/publish`, {}));

  // Bob's course: every owner route refuses her, and nothing is written.
  const bobNotes = ownerPath(bobCourse);
  const refusals = [
    await alice.client.get(`${bobNotes}/draft`),
    await saveDraft(
      bobCourse,
      { doc: doc(para("Not yours")) },
      0,
      alice.client,
    ),
    await alice.client.post(`${bobNotes}/publish`, {}),
    await alice.client.request("DELETE", `${bobNotes}/draft`),
    await alice.client.post(`${bobNotes}/import-image`, {
      blockId: crypto.randomUUID(),
      source: "https://www.notion.so/icons/compass_blue.svg",
    }),
  ];
  for (const response of refusals) {
    assert.equal(response.status, 403, JSON.stringify(response.body));
  }
  // Her course's id with his lesson's id is refused too.
  const mixed = await alice.client.request(
    "PUT",
    `/v1/courses/${aliceCourse.id}/lessons/${bobCourse.lessons[0]!.id}/notes/draft`,
    { doc: doc(para("Not yours either")) },
  );
  assert.ok(
    mixed.status === 403 || mixed.status === 404,
    `answered ${mixed.status}`,
  );
  const rows = await flow.database
    .selectFrom("course_lesson_notes")
    .select("lesson_id")
    .where("lesson_id", "=", bobCourse.lessons[0]!.id)
    .execute();
  assert.deepEqual(rows, []);

  // Bob's picture cannot go into Alice's notes.
  failsWith(
    await saveDraft(
      aliceCourse,
      { doc: doc(image({ mediaId: await imageAsset(bob.userId) })) },
      0,
      alice.client,
    ),
    400,
    "INVALID_MEDIA",
  );
  // Her own picture can.
  ok(
    await saveDraft(
      aliceCourse,
      { doc: doc(image({ mediaId: await imageAsset(alice.userId) })) },
      0,
      alice.client,
    ),
  );
});

await test("a picture deleted after the save is not published", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const mediaId = await imageAsset();
  ok(await saveDraft(course, { doc: doc(image({ mediaId })) }));
  await flow.database
    .deleteFrom("media_assets")
    .where("id", "=", mediaId)
    .execute();
  failsWith(await publish(course), 400, "INVALID_MEDIA");
  failsWith(
    await readNotes(flow.visitor(), course),
    404,
    "NOTES_NOT_PUBLISHED",
  );
});

await test("a second first save does not replace the first", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  // Two tabs opened on a lesson with no notes.
  const first = { doc: doc(para("first tab")), expectedUpdatedAt: null };
  ok(await saveDraft(course, first));
  failsWith(
    await saveDraft(course, { ...first, doc: doc(para("second tab")) }),
    409,
    "NOTES_CHANGED",
  );
  assert.deepEqual(
    ok(await admin.get<LessonNoteDraftResponse>(`${ownerPath(course)}/draft`))
      .doc,
    first.doc,
  );
});

await test("owner notes answers are never cached", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const saved = await saveDraft(course, { doc: doc(para("x")) });
  assert.equal(saved.headers["cache-control"], "private, no-store");
  const draft = await admin.get(`${ownerPath(course)}/draft`);
  assert.equal(draft.headers["cache-control"], "private, no-store");
  const published = await publish(course);
  assert.equal(published.headers["cache-control"], "private, no-store");
  const removed = await admin.request("DELETE", `${ownerPath(course)}/draft`);
  assert.equal(removed.headers["cache-control"], "private, no-store");
});

await flow.close();
