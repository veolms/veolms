/**
 * A learner's personal notes written in the notes editor, through the real
 * API: a note posted as a document comes back with its Markdown digest and
 * its words, a document too large, hostile or empty is refused before it
 * is stored, a note keeps the format it was written in, who may read a
 * private or a shared one, a mention in a shared note's document
 * reaches the person named, and a picture brought in from Notion becomes
 * the learner's own upload (Notion itself is replaced; nothing else is).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  ImportLearnerNoteImageResponse,
  LearningNote,
  LessonDiscussionsListResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
} from "./setup/flow-courses.ts";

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

function heading(text: string) {
  return {
    type: "heading",
    level: 2,
    id: "steeping-basics",
    toggle: false,
    content: [{ type: "text", text }],
  };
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

function doc(...blocks: unknown[]) {
  return { schemaVersion: 1, blocks };
}

/** A toggle in a toggle, `depth` times, around one paragraph. */
function toggles(depth: number): unknown {
  let block: unknown = para("deep");
  for (let i = 0; i < depth; i += 1) {
    block = { type: "toggle", summary: [], open: false, children: [block] };
  }
  return block;
}

const TEA_DOC = doc(
  heading("Steeping basics"),
  para("Always use fresh water."),
  image({ svg: SVG, alt: "A small tea pot" }),
);

const JS_LINK_DOC = doc({
  type: "paragraph",
  content: [
    {
      type: "text",
      text: "click",
      marks: [{ type: "link", href: "javascript:alert(1)" }],
    },
  ],
});

/** About 560,000 bytes: over a note's 500,000, under the request limit. */
const sevenParagraphsOf80k = Array.from({ length: 7 }, () =>
  para("x".repeat(80_000)),
);

type Learner = Awaited<ReturnType<typeof signedUpLearner>>;

/** A learner who joined `course` with "Enroll for free". */
async function enrolledLearner(
  course: FlowCourse,
  label: string,
): Promise<Learner> {
  const account = await signedUpLearner(flow, label);
  ok(await enrollForFree(account.client, course));
  return account;
}

/** A learner given access to `course` by staff. */
async function grantedLearner(
  course: FlowCourse,
  label: string,
): Promise<Learner> {
  const account = await signedUpLearner(flow, label);
  ok(
    await admin.post("/v1/access/grants", {
      userId: account.userId,
      courseId: course.id,
    }),
    201,
  );
  return account;
}

function createNote(who: Learner, body: Record<string, unknown>) {
  return who.client.post<LearningNote>("/v1/notes", body);
}

function updateNote(who: Learner, noteId: string, body: unknown) {
  return who.client.patch<LearningNote>(`/v1/notes/${noteId}`, body);
}

/** Every note stored for the learner, whatever the API answered. */
function notesOf(userId: string) {
  return flow.database
    .selectFrom("learning_notes")
    .select("id")
    .where("user_id", "=", userId)
    .execute();
}

/** A discussion upload as `processUpload` leaves it; `fields` override. */
async function upload(
  ownerId: string,
  fields: Record<string, unknown> = {},
): Promise<string> {
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("learning_attachments")
    .values({
      id,
      owner_id: ownerId,
      kind: "image",
      file_name: "leaves.png",
      storage_key: `protected/discussion-uploads/${id}.png`,
      file_url: `/v1/discussion-uploads/${id}.png`,
      mime_type: "image/png",
      file_size: 2048,
      status: "ready",
      metadata: JSON.stringify({}),
      ...fields,
    } as never)
    .execute();
  return id;
}

/** What an upload is linked to, whatever the API answered. */
function targetOf(attachmentId: string) {
  return flow.database
    .selectFrom("learning_attachments")
    .select(["target_type", "target_id"])
    .where("id", "=", attachmentId)
    .executeTakeFirstOrThrow();
}

/** Every upload stored for the learner, whatever the API answered. */
function uploadsOf(ownerId: string) {
  return flow.database
    .selectFrom("learning_attachments")
    .select("id")
    .where("owner_id", "=", ownerId)
    .execute();
}

/**
 * Notion, as the API meets it while `run` runs: every address the API
 * fetches is answered by `answer`. (The flow client injects its requests;
 * it never fetches.)
 */
async function withNotion<T>(
  answer: (url: string) => Response,
  run: () => Promise<T>,
): Promise<T> {
  const network = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) =>
    answer(String(input))) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = network;
  }
}

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);

const course = await createCourse(flow, {
  pricing: "free",
  lessons: [{ preview: true }],
});
const lessonId = course.lessons[0]!.id;
const where = { courseId: course.id, lessonId };

await test("a learner posts a note as a document and gets it back with its digest", async () => {
  const a = await enrolledLearner(course, "notesdoc");
  const note = ok(
    await createNote(a, { ...where, visibility: "private", doc: TEA_DOC }),
    201,
  );
  assert.deepEqual(note.doc, TEA_DOC);
  assert.equal(
    note.content,
    "## Steeping basics\n\nAlways use fresh water.\n\n[A small tea pot]",
  );
  assert.equal(
    note.plainText,
    "Steeping basics\nAlways use fresh water.\nA small tea pot",
  );
  assert.deepEqual(
    ok(await a.client.get<LearningNote>(`/v1/notes/${note.id}`)).doc,
    TEA_DOC,
  );

  const edited = ok(
    await updateNote(a, note.id, {
      doc: doc(heading("Steeping basics"), para("Use water at 80 degrees.")),
    }),
  );
  assert.equal(
    edited.content,
    "## Steeping basics\n\nUse water at 80 degrees.",
  );
  const shared = ok(await updateNote(a, note.id, { visibility: "public" }));
  assert.deepEqual(shared.doc, edited.doc);
});

await test("a note's document is refused when too large, hostile, empty or sent with content", async () => {
  const a = await enrolledLearner(course, "notesbad");
  failsWith(
    await createNote(a, { ...where, doc: doc(...sevenParagraphsOf80k) }),
    413,
    "NOTES_TOO_LARGE",
  );
  failsWith(
    await createNote(a, { ...where, doc: JS_LINK_DOC }),
    400,
    "NOTES_INVALID",
  );
  failsWith(
    await createNote(a, {
      ...where,
      doc: doc(image({ svg: "<html><script>alert(1)</script></html>" })),
    }),
    400,
    "NOTES_INVALID",
  );
  failsWith(
    await createNote(a, { ...where, doc: doc(toggles(40)) }),
    400,
    "NOTES_INVALID",
  );
  failsWith(
    await createNote(a, { ...where, doc: doc(para("   ")) }),
    400,
    "NOTE_EMPTY",
  );
  failsWith(
    await createNote(a, { ...where, content: "Both", doc: doc(para("Both")) }),
    400,
    "REQUEST_VALIDATION_FAILED",
  );
  assert.deepEqual(await notesOf(a.userId), []); // nothing stored
});

await test("a note keeps the format it was written in", async () => {
  const a = await enrolledLearner(course, "notesformat");
  const markdown = ok(
    await createNote(a, { ...where, content: "Plain **bold** words" }),
    201,
  );
  assert.equal(markdown.doc, null);
  failsWith(
    await updateNote(a, markdown.id, { doc: doc(para("Rich now")) }),
    409,
    "NOTE_FORMAT_MISMATCH",
  );
  ok(await updateNote(a, markdown.id, { content: "Still **Markdown**" }));

  const rich = ok(
    await createNote(a, { ...where, doc: doc(para("Rich")) }),
    201,
  );
  failsWith(
    await updateNote(a, rich.id, { content: "Markdown now" }),
    409,
    "NOTE_FORMAT_MISMATCH",
  );
});

await test("a private note is 404 to others; a public one is read by a course member, not an outsider", async () => {
  // A course only its members may open. (A free course's shared notes are
  // open to every signed-in learner, as its lessons are.)
  const membersOnly = await createCourse(flow, {
    lessons: [{ preview: true }],
  });
  const there = {
    courseId: membersOnly.id,
    lessonId: membersOnly.lessons[0]!.id,
  };
  const a = await grantedLearner(membersOnly, "notesowner");
  const b = await grantedLearner(membersOnly, "notesmate");
  const outsider = await signedUpLearner(flow, "notesout");

  const hidden = ok(
    await createNote(a, { ...there, visibility: "private", doc: TEA_DOC }),
    201,
  );
  failsWith(
    await b.client.get(`/v1/notes/${hidden.id}`),
    404,
    "NOTE_NOT_FOUND",
  );

  const open = ok(
    await createNote(a, { ...there, visibility: "public", doc: TEA_DOC }),
    201,
  );
  assert.deepEqual(
    ok(await b.client.get<LearningNote>(`/v1/notes/${open.id}`)).doc,
    TEA_DOC,
  );
  const feed = ok(
    await b.client.get<LessonDiscussionsListResponse>(
      `/v1/courses/${there.courseId}/lessons/${there.lessonId}/discussions?kind=note`,
    ),
  );
  const item = feed.items.find((entry) => entry.entityId === open.id);
  assert.ok(item?.sourceType === "note", "the shared note is in the feed");
  assert.deepEqual(item.note.doc, TEA_DOC);
  assert.equal((await outsider.client.get(`/v1/notes/${open.id}`)).status, 403);
});

await test("a learner's SVG with script is saved without it, also for the course member who reads it", async () => {
  const a = await enrolledLearner(course, "notessvg");
  const b = await enrolledLearner(course, "notessvgmate");
  const unsafe =
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">' +
    "<script>alert(1)</script>" +
    '<a href="javascript:alert(1)"><circle r="4"/></a>' +
    '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>' +
    "</svg>";
  const clean =
    '<svg xmlns="http://www.w3.org/2000/svg"><a><circle r="4"/></a></svg>';

  const note = ok(
    await createNote(a, {
      ...where,
      visibility: "public",
      doc: doc(para("My diagram"), image({ svg: unsafe })),
    }),
    201,
  );
  const expected = doc(para("My diagram"), image({ svg: clean }));
  assert.deepEqual(note.doc, expected);
  assert.deepEqual(
    ok(await b.client.get<LearningNote>(`/v1/notes/${note.id}`)).doc,
    expected,
  );

  // An edit is cleaned the same way.
  const edited = ok(
    await updateNote(a, note.id, {
      doc: doc(para("Edited"), image({ svg: unsafe })),
    }),
  );
  assert.deepEqual(edited.doc, doc(para("Edited"), image({ svg: clean })));
});

await test("a mention in a shared note's document reaches the person named", async () => {
  const a = await enrolledLearner(course, "notesmention");
  const b = await enrolledLearner(course, "notesnamed");
  const note = ok(
    await createNote(a, {
      ...where,
      visibility: "public",
      doc: doc(para(`Thanks @${b.learner.username}`)),
    }),
    201,
  );
  const rows = await flow.database
    .selectFrom("learning_mentions")
    .select("mentioned_user_id")
    .where("source_type", "=", "note")
    .where("source_id", "=", note.id)
    .execute();
  assert.deepEqual(
    rows.map((row) => row.mentioned_user_id),
    [b.userId],
  );
});

await test("pictures in a note are the learner's own uploads, and are linked to it", async () => {
  const a = await enrolledLearner(course, "notespicsa");
  const b = await enrolledLearner(course, "notespicsb");
  const mine = await upload(a.userId);
  const note = ok(
    await createNote(a, {
      ...where,
      visibility: "public",
      doc: doc(para("Leaves"), image({ mediaId: mine, alt: "Leaves" })),
    }),
    201,
  );
  assert.deepEqual(
    note.attachments.map((x) => x.id),
    [mine],
  );
  assert.deepEqual(await targetOf(mine), {
    target_type: "note",
    target_id: note.id,
  });
  for (const bad of [
    await upload(b.userId),
    await upload(a.userId, { status: "uploading" }),
    await upload(a.userId, { mime_type: "application/pdf", kind: "document" }),
    mine,
  ]) {
    failsWith(
      await createNote(a, {
        ...where,
        doc: doc(image({ mediaId: bad, alt: "x" })),
      }),
      400,
      "NOTE_PICTURE_INVALID",
    );
  }
  const many = await Promise.all(
    Array.from({ length: 21 }, () => upload(a.userId)),
  );
  failsWith(
    await createNote(a, {
      ...where,
      doc: doc(
        ...many.map((id, i) => image({ mediaId: id, alt: `Photo ${i + 1}` })),
      ),
    }),
    400,
    "NOTE_TOO_MANY_PICTURES",
  );
  const seen = ok(await b.client.get<LearningNote>(`/v1/notes/${note.id}`));
  assert.equal(seen.attachments[0]?.id, mine);
  assert.ok(seen.attachments[0]?.fileUrl);
});

await test("a picture taken out of a note is let go; one the learner deleted still lets the note be edited", async () => {
  const a = await enrolledLearner(course, "notespicsedit");
  const [first, second] = [await upload(a.userId), await upload(a.userId)] as [
    string,
    string,
  ];
  const note = ok(
    await createNote(a, {
      ...where,
      doc: doc(
        image({ mediaId: first, alt: "Leaves" }),
        image({ mediaId: second, alt: "Pot" }),
      ),
    }),
    201,
  );
  const trimmed = ok(
    await updateNote(a, note.id, {
      doc: doc(image({ mediaId: first, alt: "Leaves" })),
    }),
  );
  assert.deepEqual(
    trimmed.attachments.map((x) => x.id),
    [first],
  );
  assert.deepEqual(await targetOf(second), {
    target_type: null,
    target_id: null,
  });
  await flow.database
    .updateTable("learning_attachments")
    .set({ status: "deleted" })
    .where("id", "=", first)
    .execute();
  const kept = ok(
    await updateNote(a, note.id, {
      doc: doc(para("Still here"), image({ mediaId: first, alt: "Leaves" })),
    }),
  );
  assert.deepEqual(kept.attachments, []);
});

await test("an edit that would pass 20 pictures and files is refused and changes nothing", async () => {
  const a = await enrolledLearner(course, "notespicscap");
  const ids = await Promise.all(
    Array.from({ length: 20 }, () => upload(a.userId)),
  );
  const note = ok(
    await createNote(a, {
      ...where,
      doc: doc(...ids.map((id) => image({ mediaId: id, alt: "p" }))),
    }),
    201,
  );
  assert.equal(note.attachments.length, 20);
  const extra = await upload(a.userId);
  failsWith(
    await updateNote(a, note.id, {
      doc: doc(
        ...ids.map((id) => image({ mediaId: id, alt: "p" })),
        image({ mediaId: extra, alt: "extra" }),
      ),
    }),
    400,
    "NOTE_TOO_MANY_PICTURES",
  );
  assert.deepEqual(await targetOf(extra), {
    target_type: null,
    target_id: null,
  });
  // Swapping one for another stays at 20.
  const swapped = ok(
    await updateNote(a, note.id, {
      doc: doc(
        ...ids.slice(1).map((id) => image({ mediaId: id, alt: "p" })),
        image({ mediaId: extra, alt: "extra" }),
      ),
    }),
  );
  assert.equal(swapped.attachments.length, 20);
});

await test("an edit that only adds files past 20 is refused and changes nothing", async () => {
  const a = await enrolledLearner(course, "notesfilescap");
  const pictures = await Promise.all(
    Array.from({ length: 20 }, () => upload(a.userId)),
  );
  const docNote = ok(
    await createNote(a, {
      ...where,
      doc: doc(...pictures.map((id) => image({ mediaId: id, alt: "p" }))),
    }),
    201,
  );
  const files = await Promise.all(
    Array.from({ length: 20 }, () => upload(a.userId)),
  );
  const markdownNote = ok(
    await createNote(a, { ...where, content: "Files", attachmentIds: files }),
    201,
  );
  assert.equal(markdownNote.attachments.length, 20);
  for (const note of [docNote, markdownNote]) {
    const extra = await upload(a.userId);
    failsWith(
      await updateNote(a, note.id, { attachmentIds: [extra] }),
      400,
      "NOTE_TOO_MANY_PICTURES",
    );
    assert.deepEqual(await targetOf(extra), {
      target_type: null,
      target_id: null,
    });
  }
  // An edit that adds nothing still saves a note already holding 20.
  const retitled = ok(
    await updateNote(a, markdownNote.id, { content: "Files, renamed" }),
  );
  assert.equal(retitled.attachments.length, 20);
});

await test("import-image refuses an address that is not Notion's, and anyone outside the course", async () => {
  const a = await enrolledLearner(course, "notesimport");
  const outsider = await signedUpLearner(flow, "notesimportout");
  const body = {
    ...where,
    blockId: crypto.randomUUID(),
    source: "https://evil.example/x.png",
  };
  assert.equal(
    (await a.client.post("/v1/notes/import-image", body)).status,
    400,
  );
  assert.deepEqual(await uploadsOf(a.userId), []);
  const icon = {
    ...where,
    blockId: crypto.randomUUID(),
    source: "https://www.notion.so/icons/compass_blue.svg",
  };
  assert.equal(
    (await outsider.client.post("/v1/notes/import-image", icon)).status,
    403,
  );
  assert.equal(
    (await flow.visitor().post("/v1/notes/import-image", icon)).status,
    401,
  );
  // The outsider is refused before anything is fetched: Notion is never asked.
  const fetched: string[] = [];
  const refused = await withNotion(
    (url) => (
      fetched.push(url),
      new Response(SVG, { headers: { "content-type": "image/svg+xml" } })
    ),
    () => outsider.client.post("/v1/notes/import-image", icon),
  );
  assert.equal(refused.status, 403);
  assert.deepEqual(fetched, []);
});

await test("import-image keeps a Notion picture as the learner's upload, and an SVG as text", async () => {
  const a = await enrolledLearner(course, "notesimportpng");
  const picture = {
    ...where,
    blockId: crypto.randomUUID(),
    source: "attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:leaves.png",
  };
  const response = await withNotion(
    () => new Response(PNG, { headers: { "content-type": "image/png" } }),
    () =>
      a.client.post<ImportLearnerNoteImageResponse>(
        "/v1/notes/import-image",
        picture,
      ),
  );
  assert.equal(response.headers["cache-control"], "private, no-store");
  const imported = ok(response);
  assert.ok(imported.kind === "media", "the picture is stored");
  assert.equal(imported.attachment.id, imported.mediaId);
  assert.equal(imported.attachment.mimeType, "image/png");
  assert.equal(imported.attachment.fileSize, PNG.length);
  assert.deepEqual(await uploadsOf(a.userId), [{ id: imported.mediaId }]);
  // It is the learner's own ready upload, so a note may show it.
  const note = ok(
    await createNote(a, {
      ...where,
      doc: doc(image({ mediaId: imported.mediaId, alt: "Leaves" })),
    }),
    201,
  );
  assert.deepEqual(
    note.attachments.map((x) => x.id),
    [imported.mediaId],
  );

  const icon = {
    ...where,
    blockId: crypto.randomUUID(),
    source: "https://www.notion.so/icons/compass_blue.svg",
  };
  assert.deepEqual(
    ok(
      await withNotion(
        () =>
          new Response(SVG, { headers: { "content-type": "image/svg+xml" } }),
        () => a.client.post("/v1/notes/import-image", icon),
      ),
    ),
    { kind: "svg", svg: SVG },
  );
  // Said to be a PNG, but is not one: refused, and nothing more is stored.
  failsWith(
    await withNotion(
      () =>
        new Response("<html></html>", {
          headers: { "content-type": "image/png" },
        }),
      () => a.client.post("/v1/notes/import-image", picture),
    ),
    422,
    "NOTION_IMAGE_NOT_SUPPORTED",
  );
  assert.deepEqual(await uploadsOf(a.userId), [{ id: imported.mediaId }]);
});

await flow.close();
