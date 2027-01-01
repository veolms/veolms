/**
 * (Also: the token saves a lab's draft and reads lesson notes; a learner's
 * first lab pass tells their streams.)
 * The labs the VS Code extension shows: the editor outline lists each open
 * lesson's published labs with whether the learner passed them (none on a
 * locked lesson), and a lab's files come by the extension's token with the
 * starter and the learner's draft only, never tests or hidden files. The
 * token gets the same lock answers as a browser cookie.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { clearAllCaches } from "@veolms/api-core";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";
import {
  bearer,
  createLab,
  editorTokenFor,
  openStream,
} from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Lab {
  assignmentId: string;
  title: string;
  kind: string;
  done: boolean;
}
interface Outline {
  sections: { lessons: { id: string; labs?: Lab[] }[] }[];
}
interface LabFiles {
  editable: { path: string; content: string }[];
  draft: { versionId: string; files: unknown[]; updatedAt: string } | null;
  versionId: string;
}

const PASSING_CODE = "function sum(a, b) {\n  return a + b;\n}\n";

async function grantedLearner(course: FlowCourse, label: string) {
  const learner = await signedUpLearner(flow, label);
  const granted = await admin.post("/v1/access/grants", {
    userId: learner.userId,
    courseId: course.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  clearAllCaches();
  return learner.client;
}

const outlineBy = (client: FlowClient, course: FlowCourse, token?: string) =>
  client.request<Outline>(
    "GET",
    `/v1/editor/courses/${course.id}/outline`,
    undefined,
    token ? bearer(token) : undefined,
  );

const labFilesBy = (client: FlowClient, assignmentId: string, token?: string) =>
  client.request<LabFiles>(
    "GET",
    `/v1/editor/labs/${assignmentId}/files`,
    undefined,
    token ? bearer(token) : undefined,
  );

const labsOf = (outline: Outline) =>
  outline.sections.flatMap((section) => section.lessons).map((l) => l.labs);

/** Paid course, lab on lessons 1 (a preview) and 2, none on 3. */
const course = await createCourse(flow, {
  pricing: "paid",
  lessons: [{ preview: true }, {}, {}],
});
const lab1 = await createLab(flow, admin, course, course.lessons[0]!.id);
const lab2 = await createLab(flow, admin, course, course.lessons[1]!.id);
const b = await grantedLearner(course, "labsb");
const a = (await signedUpLearner(flow, "labsa")).client;
// One token each: a student's device limit signs the oldest session out.
const aEditor = await editorTokenFor(flow, a);
const bEditor = await editorTokenFor(flow, b);

await test("the outline lists a lesson's labs, none on a locked lesson; cookie and token agree", async () => {
  const { editor, token } = bEditor;
  const byToken = await outlineBy(editor, course, token);
  assert.equal(byToken.status, 200, JSON.stringify(byToken.body));
  const labs = labsOf(byToken.body.data!);
  assert.deepEqual(labs[0], [
    {
      assignmentId: lab1.assignmentId,
      title: "Add two numbers",
      kind: "function",
      done: false,
    },
  ]);
  assert.equal(labs[1]!.length, 1);
  assert.deepEqual(labs[2], []);
  assert.deepEqual((await outlineBy(b, course)).body.data, byToken.body.data);

  const outsider = aEditor;
  assert.equal(
    (await outlineBy(outsider.editor, course, outsider.token)).status,
    403,
  );
  assert.equal((await outlineBy(a, course)).status, 403);
});

await test("a draft lab is not listed; a lab flipped to web is listed as web; a locked lesson lists none", async () => {
  const small = await createCourse(flow, {
    pricing: "paid",
    lessons: [{ preview: true }, {}, {}],
  });
  const first = await flow.database
    .selectFrom("course_sections")
    .select("id")
    .where("course_id", "=", small.id)
    .executeTakeFirstOrThrow();
  const second = crypto.randomUUID();
  await flow.database
    .insertInto("course_sections")
    .values({
      id: second,
      course_id: small.id,
      title: "Section 2",
      position: 2,
      deleted_at: null,
    })
    .execute();
  await flow.database
    .updateTable("course_lessons")
    .set({ section_id: second })
    .where("id", "=", small.lessons[2]!.id)
    .execute();
  const web = await createLab(flow, admin, small, small.lessons[0]!.id);
  const locked = await createLab(flow, admin, small, small.lessons[2]!.id);
  const unpublished = await admin.post(
    `/v1/courses/${small.id}/coding-exercises`,
    { lessonId: small.lessons[1]!.id, title: "Not yet", kind: "function" },
  );
  assert.equal(unpublished.status, 201);
  await flow.database
    .updateTable("coding_exercises")
    .set({ kind: "web" })
    .where("id", "=", web.exerciseId)
    .execute();
  // Enrolled in the first section only: lesson 3 is locked for them.
  const client = await grantedLearner(small, "labspart");
  await flow.database
    .updateTable("access_grants")
    .set({ source: "linked_course", section_ids: [first.id] })
    .where("course_id", "=", small.id)
    .execute();
  clearAllCaches();

  const outline = await outlineBy(client, small);
  assert.equal(outline.status, 200, JSON.stringify(outline.body));
  const labs = labsOf(outline.body.data!);
  assert.deepEqual(
    labs[0]!.map((lab) => [lab.assignmentId, lab.kind]),
    [[web.assignmentId, "web"]],
  );
  assert.deepEqual(labs[1], [], "an unpublished lab is not listed");
  assert.deepEqual(labs[2], [], "a locked lesson lists no labs");
  const refused = await labFilesBy(client, locked.assignmentId);
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.data, undefined);
});

await test("a lab's done flag follows a passing submit", async () => {
  const practice = await b.get<{
    exercise: {
      versionId: string;
      suiteHash: string;
      tests: { cases: { id: string }[] };
    };
  }>(`/v1/coding-assignments/${lab1.assignmentId}`);
  assert.equal(practice.status, 200, JSON.stringify(practice.body));
  const { exercise } = practice.body.data!;
  const submitted = await b.post(
    `/v1/coding-assignments/${lab1.assignmentId}/submissions`,
    {
      versionId: exercise.versionId,
      suiteHash: exercise.suiteHash,
      files: [{ path: "index.js", content: PASSING_CODE }],
      results: exercise.tests.cases.map((c) => ({ id: c.id, passed: true })),
    },
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const { editor, token } = bEditor;
  const outline = await outlineBy(editor, course, token);
  assert.equal(labsOf(outline.body.data!)[0]![0]!.done, true);
});

await test("the files route gives starter and draft, never tests or hidden files", async () => {
  const { editor, token } = bEditor;
  const first = await labFilesBy(editor, lab2.assignmentId, token);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(Object.keys(first.body.data!).sort(), [
    "assignmentId",
    "courseId",
    "draft",
    "editable",
    "entry",
    "kind",
    "lessonId",
    "readOnly",
    "title",
    "versionId",
  ]);
  assert.deepEqual(first.body.data!.editable, [
    { path: "index.js", content: "function sum(a, b) {\n}\n" },
  ]);
  assert.equal(first.body.data!.draft, null);
  const text = JSON.stringify(first.body);
  for (const secret of ["t2", "expected", "Negatives"]) {
    assert.ok(!text.includes(secret), `${secret} is not sent`);
  }

  const saved = await b.put<{ savedAt: string }>(
    `/v1/coding-assignments/${lab2.assignmentId}/draft`,
    {
      versionId: first.body.data!.versionId,
      files: [{ path: "index.js", content: "x" }],
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const again = await labFilesBy(editor, lab2.assignmentId, token);
  assert.deepEqual(again.body.data!.draft!.files, [
    { path: "index.js", content: "x" },
  ]);
  assert.equal(again.body.data!.draft!.updatedAt, saved.body.data!.savedAt);
});

await test("the files route sends a readOnly file but never a hidden or support file", async () => {
  const seeded = await createLab(
    flow,
    admin,
    course,
    course.lessons[1]!.id,
    "With extra files",
    [
      { path: "index.js", content: "function sum(a, b) {\n}\n" },
      { path: "notes.txt", content: "READONLY-MARKER-71", readOnly: true },
      { path: "helper.js", content: "HIDDEN-MARKER-72", hidden: true },
      {
        path: "support.js",
        content: "SUPPORT-MARKER-73",
        hidden: true,
        readOnly: true,
      },
    ],
  );
  const { editor, token } = bEditor;
  const res = await labFilesBy(editor, seeded.assignmentId, token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const raw = JSON.stringify(res.body);
  const files = [
    ...res.body.data!.editable,
    ...(
      res.body.data as unknown as {
        readOnly: { path: string; content: string }[];
      }
    ).readOnly,
  ];
  for (const marker of ["HIDDEN-MARKER-72", "SUPPORT-MARKER-73"]) {
    assert.ok(!raw.includes(marker), `${marker} is not in the body`);
    assert.ok(
      !files.some((file) => file.content.includes(marker)),
      `${marker} is not in any parsed file`,
    );
  }
  assert.ok(!raw.includes("helper.js") && !raw.includes("support.js"));
  assert.deepEqual(
    (res.body.data as unknown as { readOnly: unknown[] }).readOnly,
    [{ path: "notes.txt", content: "READONLY-MARKER-71" }],
  );
  assert.deepEqual(
    res.body.data!.editable.map((file) => file.path),
    ["index.js"],
  );
});

await test("the token gets the same lock answers as the cookie", async () => {
  const webLab = await createLab(flow, admin, course, course.lessons[2]!.id);
  await flow.database
    .updateTable("coding_exercises")
    .set({ kind: "web" })
    .where("id", "=", webLab.exerciseId)
    .execute();
  const ghost = crypto.randomUUID();
  const mine = aEditor;
  const theirs = bEditor;

  const cases: [string, FlowClient, string, string, number, string?][] = [
    ["A on a preview lab", a, mine.token, lab1.assignmentId, 200],
    [
      "A on a locked lab",
      a,
      mine.token,
      lab2.assignmentId,
      403,
      "COURSE_ACCESS_REQUIRED",
    ],
    ["B on lab 2", b, theirs.token, lab2.assignmentId, 200],
    [
      "B on a web lab",
      b,
      theirs.token,
      webLab.assignmentId,
      400,
      "LAB_ONLINE_ONLY",
    ],
    ["B on an unknown lab", b, theirs.token, ghost, 404],
  ];
  for (const [what, browser, token, id, status, code] of cases) {
    const asCookie = await labFilesBy(browser, id);
    const asToken = await labFilesBy(
      browser === a ? mine.editor : theirs.editor,
      id,
      token,
    );
    assert.equal(asCookie.status, status, `${what}: cookie`);
    assert.equal(asToken.status, status, `${what}: token`);
    assert.equal(asToken.body.error?.code, asCookie.body.error?.code, what);
    if (code) assert.equal(asToken.body.error?.code, code, what);
  }
  assert.equal(
    (await flow.visitor().get(`/v1/editor/labs/${lab1.assignmentId}/files`))
      .status,
    401,
  );
});

const draftBy = (
  client: FlowClient,
  assignmentId: string,
  body: unknown,
  token?: string,
) =>
  client.request<{ savedAt: string }>(
    "PUT",
    `/v1/coding-assignments/${assignmentId}/draft`,
    body,
    token ? bearer(token) : undefined,
  );

interface Practice {
  exercise: {
    versionId: string;
    suiteHash: string;
    tests: { cases: { id: string }[] };
  };
}

/** A passing submit by the browser cookie, as the lab page sends it. */
async function submitPassing(client: FlowClient, assignmentId: string) {
  const practice = await client.get<Practice>(
    `/v1/coding-assignments/${assignmentId}`,
  );
  assert.equal(practice.status, 200, JSON.stringify(practice.body));
  const { exercise } = practice.body.data!;
  return client.post(`/v1/coding-assignments/${assignmentId}/submissions`, {
    versionId: exercise.versionId,
    suiteHash: exercise.suiteHash,
    files: [{ path: "index.js", content: PASSING_CODE }],
    results: exercise.tests.cases.map((c) => ({ id: c.id, passed: true })),
  });
}

await test("a token saves a lab draft with the cookie's lock answers", async () => {
  const learner = await grantedLearner(course, "labsdraft");
  const { editor, token } = await editorTokenFor(flow, learner);
  const before = await labFilesBy(editor, lab2.assignmentId, token);
  const versionId = before.body.data!.versionId;
  const files = [{ path: "index.js", content: "// by token" }];

  const saved = await draftBy(
    editor,
    lab2.assignmentId,
    { versionId, files },
    token,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.ok(saved.body.data!.savedAt);
  const after = await labFilesBy(editor, lab2.assignmentId, token);
  assert.deepEqual(after.body.data!.draft!.files, files);

  const bad = {
    versionId,
    files: [{ path: "elsewhere.js", content: "x" }],
  };
  for (const [who, answer] of [
    ["token", await draftBy(editor, lab2.assignmentId, bad, token)],
    ["cookie", await draftBy(learner, lab2.assignmentId, bad)],
  ] as const) {
    assert.equal(answer.status, 400, who);
    assert.equal(answer.body.error?.code, "CODING_UNKNOWN_FILE", who);
  }

  // No grant: the lock answers the same for a cookie and a token.
  const outsider = (await signedUpLearner(flow, "labsdraftout")).client;
  const outsiderEditor = await editorTokenFor(flow, outsider);
  const byToken = await draftBy(
    outsiderEditor.editor,
    lab2.assignmentId,
    { versionId, files },
    outsiderEditor.token,
  );
  const byCookie = await draftBy(outsider, lab2.assignmentId, {
    versionId,
    files,
  });
  assert.equal(byCookie.status, 403);
  assert.equal(byToken.status, 403);
  assert.equal(byCookie.body.error?.code, "COURSE_ACCESS_REQUIRED");
  assert.equal(byToken.body.error?.code, "COURSE_ACCESS_REQUIRED");
  // Nothing is signed in: still 401.
  assert.equal(
    (await draftBy(flow.visitor(), lab2.assignmentId, { versionId, files }))
      .status,
    401,
  );
});

await test("a page signed in by an embed code reads a lab, saves a draft and submits", async () => {
  const learner = await grantedLearner(course, "labsembed");
  const { editor, token } = await editorTokenFor(flow, learner);
  const issued = await editor.request<{ code: string }>(
    "POST",
    "/v1/auth/editor/embed-code",
    {},
    bearer(token),
  );
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const page = flow.visitor();
  await page.request(
    "GET",
    `/v1/auth/editor/embed?code=${encodeURIComponent(issued.body.data!.code)}&next=${encodeURIComponent("/lessons/1?embed=editor")}`,
    undefined,
    { "sec-fetch-dest": "iframe" },
  );
  const practice = await page.get<Practice>(
    `/v1/coding-assignments/${lab2.assignmentId}`,
  );
  assert.equal(practice.status, 200, JSON.stringify(practice.body));
  const saved = await draftBy(page, lab2.assignmentId, {
    versionId: practice.body.data!.exercise.versionId,
    files: [{ path: "index.js", content: "// in the page" }],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const submitted = await submitPassing(page, lab2.assignmentId);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
});

await test("a token reads a lesson's published notes; anonymous previews still read", async () => {
  for (const index of [0, 1]) {
    const path = `/v1/courses/${course.id}/lessons/${course.lessons[index]!.id}/notes`;
    const body = {
      doc: {
        schemaVersion: 1,
        blocks: [
          { type: "paragraph", content: [{ type: "text", text: "Notes" }] },
        ],
      },
    };
    assert.equal((await admin.put(`${path}/draft`, body)).status, 200);
    assert.equal((await admin.post(`${path}/publish`, {})).status, 200);
  }
  const notesPath = (index: number) =>
    `/v1/courses/${course.id}/lessons/${course.lessons[index]!.id}/notes`;
  const notesBy = (client: FlowClient, index: number, token?: string) =>
    client.request<unknown>(
      "GET",
      notesPath(index),
      undefined,
      token ? bearer(token) : undefined,
    );

  const learner = await grantedLearner(course, "labsnotes");
  const mine = await editorTokenFor(flow, learner);
  for (const index of [0, 1]) {
    assert.equal(
      (await notesBy(mine.editor, index, mine.token)).status,
      200,
      `token, lesson ${index + 1}`,
    );
  }

  const outsider = (await signedUpLearner(flow, "labsnotesout")).client;
  const theirs = await editorTokenFor(flow, outsider);
  assert.equal((await notesBy(theirs.editor, 0, theirs.token)).status, 200);
  const byCookie = await notesBy(outsider, 1);
  const byToken = await notesBy(theirs.editor, 1, theirs.token);
  assert.equal(byToken.status, byCookie.status);
  assert.equal(byToken.body.error?.code, byCookie.body.error?.code);
  assert.equal(byToken.status, 403);

  const anonymous = flow.visitor();
  assert.equal((await notesBy(anonymous, 0)).status, 200);
  assert.equal((await notesBy(anonymous, 1)).status, 401);
});

await test("a learner's first lab pass tells their streams, a second pass does not", async () => {
  const learner = await grantedLearner(course, "labssignal");
  const { editor, token } = await editorTokenFor(flow, learner);
  const stream = await openStream(flow, bearer(token));
  const event = `event: learning.changed\ndata: {"courseId":"${course.id}"}\n\n`;
  const count = () => stream.text().split(event).length - 1;
  const settle = async (wanted: number) => {
    for (let i = 0; i < 80 && count() < wanted; i += 1) await sleep(100);
    await sleep(500); // a stray extra event would land by now
    assert.equal(count(), wanted);
  };
  try {
    assert.equal((await submitPassing(learner, lab1.assignmentId)).status, 200);
    await settle(1);
    // The same lab again: not a first pass.
    assert.equal((await submitPassing(learner, lab1.assignmentId)).status, 200);
    await settle(1);
    // A different lab's first pass is signalled again, so the count moves.
    assert.equal((await submitPassing(learner, lab2.assignmentId)).status, 200);
    await settle(2);
  } finally {
    stream.close();
  }
});

await test("the extension's token reads a lab and submits it, and the page's own session still can", async () => {
  const learner = await grantedLearner(course, "labssubmit");
  const { editor, token } = await editorTokenFor(flow, learner);
  const practice = await editor.request<Practice>(
    "GET",
    `/v1/coding-assignments/${lab2.assignmentId}`,
    undefined,
    bearer(token),
  );
  assert.equal(practice.status, 200, JSON.stringify(practice.body));
  const { exercise } = practice.body.data!;
  assert.ok(exercise.tests.cases.length > 0, "the token reads the checks");
  const body = {
    versionId: exercise.versionId,
    suiteHash: exercise.suiteHash,
    files: [{ path: "index.js", content: PASSING_CODE }],
    results: exercise.tests.cases.map((c) => ({ id: c.id, passed: true })),
  };
  const byToken = await editor.request<{ passed: boolean }>(
    "POST",
    `/v1/coding-assignments/${lab2.assignmentId}/submissions`,
    body,
    bearer(token),
  );
  assert.equal(byToken.status, 200, JSON.stringify(byToken.body));
  assert.equal(byToken.body.data!.passed, true);
  // The same body from the page's own session works too.
  const byPage = await learner.post(
    `/v1/coding-assignments/${lab2.assignmentId}/submissions`,
    body,
  );
  assert.equal(byPage.status, 200, JSON.stringify(byPage.body));
});

await test("a token without the course gets the cookie's refusal on reading and submitting a lab", async () => {
  const outsider = (await signedUpLearner(flow, "labsreadout")).client;
  const { editor, token } = await editorTokenFor(flow, outsider);
  const path = `/v1/coding-assignments/${lab2.assignmentId}`;
  const body = {
    versionId: "00000000-0000-4000-8000-000000000000",
    suiteHash: "x",
    files: [{ path: "index.js", content: PASSING_CODE }],
    results: [],
  };
  const answers = [
    [
      "read",
      await editor.request("GET", path, undefined, bearer(token)),
      await outsider.request("GET", path),
    ],
    [
      "submit",
      await editor.request("POST", `${path}/submissions`, body, bearer(token)),
      await outsider.request("POST", `${path}/submissions`, body),
    ],
  ] as const;
  for (const [what, byToken, byCookie] of answers) {
    assert.equal(byCookie.status, 403, `${what} by cookie`);
    assert.equal(byToken.status, byCookie.status, `${what}: token matches`);
    assert.equal(byToken.body.error?.code, byCookie.body.error?.code, what);
  }
});

await test("the course list says which courses may have labs", async () => {
  const none = await createCourse(flow, { pricing: "paid" });
  // Made but never published: the outline shows no lab for it.
  const unpublished = await admin.post(
    `/v1/courses/${none.id}/coding-exercises`,
    { lessonId: none.lessons[0]!.id, title: "Not yet", kind: "function" },
  );
  assert.equal(unpublished.status, 201);
  const client = await grantedLearner(course, "labslist");
  const granted = await admin.post("/v1/access/grants", {
    userId: await client.whoAmI(),
    courseId: none.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  clearAllCaches();
  const listed = await client.get<{
    courses: { id: string; hasLabs: boolean }[];
  }>("/v1/editor/courses");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.deepEqual(
    new Map(listed.body.data!.courses.map((row) => [row.id, row.hasLabs])),
    new Map([
      [course.id, true],
      [none.id, false],
    ]),
  );
});

await test("a lab's files, its page and the learner's attempts are 304 when already held", async () => {
  const { editor, token } = bEditor;
  for (const url of [
    `/v1/editor/labs/${lab1.assignmentId}/files`,
    `/v1/coding-assignments/${lab1.assignmentId}`,
    `/v1/coding-assignments/${lab1.assignmentId}/submissions`,
  ]) {
    const first = await editor.request("GET", url, undefined, bearer(token));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const again = await editor.request("GET", url, undefined, {
      ...bearer(token),
      "if-none-match": String(first.headers.etag),
    });
    assert.equal(again.status, 304, url);
    assert.deepEqual(again.body, {}, "no body");
  }
});

await flow.close();
