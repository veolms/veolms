/**
 * Posts about one coding question. The server decides what a learner reads:
 * everything once they solved it, the words without the code before that,
 * nothing while the question holds its help back. The posts turn up nowhere
 * else, and their notifications quote nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import type {
  ChallengeDefinitionInput,
  CodingLesson,
  DiscussionsWorkspaceResponse,
  ImportChallengeResponse,
  LearningRepliesListResponse,
  LearningReply,
  LearningThread,
  SubmitCodingResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient, FlowResponse } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { createLab, editorTokenFor } from "./setup/flow-labs.ts";

const { setCodeCheckRunnerForTests } =
  await import("../../src/modules/coding-practice/check/check-runner.ts");
const { inProcessRunner } =
  await import("../../src/modules/coding-practice/check/in-process-runner.ts");
const { discussionUploadStorageKey } =
  await import("../../src/modules/discussion-uploads/discussion-upload.storage.ts");
const { listLessonComments } =
  await import("../../src/modules/veo-ai/confusion/confusion.repository.ts");

setCodeCheckRunnerForTests(inProcessRunner);

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

// Free and open: nobody has to join it to practise, or to post.
const course = await createCourse(flow, {
  pricing: "free",
  lessons: [{}, {}],
});
const [day1, day2] = course.lessons.map((lesson) => lesson.id) as [
  string,
  string,
];
const A = (await createLab(flow, admin, course, day1, "Add the pair"))
  .assignmentId;
/** Its pattern is hidden until the learner names it. */
const B = (await createLab(flow, admin, course, day2, "Add once more"))
  .assignmentId;

const pattern = (key: string, name: string) => ({
  key,
  phaseKey: "p1",
  name,
  group: "Start here",
  meaning: "m",
  whenToUse: "w",
  example: "e",
  realWork: "r",
});
const definition: ChallengeDefinitionInput = {
  slug: "question-posts",
  title: "Question posts",
  intro: "Intro",
  whyPatterns: "Why",
  howADay: [{ title: "Solve", minutes: 30, body: "Solve the labs." }],
  settings: { solvesToFind: 1 },
  phases: [
    {
      key: "p1",
      title: "Phase one",
      fromDay: 1,
      toDay: 2,
      projectKey: "pr1",
    },
  ],
  projects: [{ key: "pr1", name: "First project", description: "d" }],
  patterns: [pattern("aa", "Two Pointers"), pattern("bb", "Sliding Window")],
  parts: [],
  dayPlan: [
    { day: 1, kind: "learn", lessonId: day1 },
    { day: 2, kind: "review", lessonId: day2 },
  ],
  items: [
    { day: 1, position: 1, assignmentId: A, patternKey: "aa", type: "core" },
    {
      day: 2,
      position: 1,
      assignmentId: B,
      patternKey: "bb",
      type: "interview",
      hidePattern: true,
    },
  ],
};
const staffPath = `/v1/courses/${course.id}/challenge`;
const imported = await admin.put<ImportChallengeResponse>(staffPath, {
  definition,
});
assert.equal(imported.body.data?.saved, true, JSON.stringify(imported.body));
assert.equal((await admin.post(`${staffPath}/publish`)).status, 200);

type Listed = {
  access: { state: string; reason: string | null };
  threads: (LearningThread & { coveredParts?: number })[];
  nextCursor: string | null;
  total: number;
};
type Replies = LearningRepliesListResponse & {
  replies: (LearningReply & { coveredParts?: number })[];
};

function ok<T>(response: FlowResponse<T>, status = 200): T {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body.data!;
}

/** The same answer as for a thread that does not exist. */
async function notFound(client: FlowClient, ...urls: string[]) {
  for (const url of urls) {
    const response = await client.get(url);
    assert.equal(response.status, 404, `${url} ${JSON.stringify(response)}`);
  }
}

const RIGHT = "function sum(a, b) {\n  return a + b;\n}\n";

async function solve(client: FlowClient, id: string) {
  const { exercise } = ok(
    await client.get<CodingLesson>(`/v1/coding-assignments/${id}`),
  );
  const cases = exercise.tests.format === "cases" ? exercise.tests.cases : [];
  const answer = ok(
    await client.post<SubmitCodingResponse>(
      `/v1/coding-assignments/${id}/submissions`,
      {
        attemptId: crypto.randomUUID(),
        versionId: exercise.versionId,
        suiteHash: exercise.suiteHash,
        files: [{ path: "index.js", content: RIGHT }],
        results: cases.map((one) => ({ id: one.id, passed: true, ms: 1 })),
      },
    ),
  );
  assert.equal(answer.passed, true, JSON.stringify(answer.check));
}

const threadsUrl = (assignmentId: string) =>
  `/v1/coding-assignments/${assignmentId}/threads`;
const list = async (client: FlowClient, assignmentId: string, query = "") =>
  ok(await client.get<Listed>(`${threadsUrl(assignmentId)}${query}`));

async function reply(
  client: FlowClient,
  threadId: string,
  content: string,
  extra: object = {},
) {
  return ok(
    await client.post<LearningReply>(`/v1/threads/${threadId}/replies`, {
      content,
      ...extra,
    }),
    201,
  );
}

/** A ready upload of the learner's own, not attached to anything yet. */
async function upload(ownerId: string) {
  const id = crypto.randomUUID();
  const storageKey = discussionUploadStorageKey(`${id}.png`);
  flow.storage.put(storageKey, Buffer.from("picture"), "image/png");
  await flow.database
    .insertInto("learning_attachments")
    .values({
      id,
      owner_id: ownerId,
      target_type: null,
      target_id: null,
      kind: "screenshot",
      storage_key: storageKey,
      file_name: "screen.png",
      file_url: `/v1/discussion-uploads/${id}.png`,
      mime_type: "image/png",
      file_size: 7,
      status: "ready",
      metadata: null,
    })
    .execute();
  return { id, url: `/v1/discussion-uploads/${id}.png` };
}

// The solver writes; the reader has not solved anything.
const solver = await signedUpLearner(flow, "solver");
const reader = await signedUpLearner(flow, "reader");
// Joined, so the solver can @mention them.
ok(await enrollForFree(reader.client, course));
await solve(solver.client, A);

const SECRET = "secretAnswerCode";
const TITLE = "Zebra question title";
const picture = await upload(solver.userId);

const posted = ok(
  await solver.client.post<LearningThread>(threadsUrl(A), {
    title: TITLE,
    content: `Flamingo words.\n\n\`\`\`js\n${SECRET}()\n\`\`\`\n\n@${reader.learner.username} look`,
    attachmentIds: [picture.id],
    // Ignored: the server knows where the question is.
    lessonId: day2,
    courseId: crypto.randomUUID(),
  }),
  201,
);
const T = posted.id;
const answer = await reply(
  solver.client,
  T,
  `Pelican words.\n\n    ${SECRET}(1);`,
);
ok(await solver.client.post(`/v1/replies/${answer.id}/accept`));

/** Another post on the same lesson, to show the lists still work. */
const lessonPost = ok(
  await reader.client.post<LearningThread>(
    `/v1/courses/${course.id}/lessons/${day1}/threads`,
    {
      courseId: course.id,
      lessonId: day1,
      kind: "question",
      title: "An ordinary lesson question",
      content: "Nothing to do with a problem.",
    },
  ),
  201,
);

await test("a post about a question belongs to its lab's lesson, and its writer and whoever solved it see it whole", async () => {
  assert.equal(posted.lessonId, day1);
  assert.equal(posted.courseId, course.id);
  assert.equal(posted.kind, "question");

  const mine = await list(solver.client, A);
  assert.deepEqual(mine.access, { state: "open", reason: null });
  assert.equal(mine.total, 1);
  assert.equal(mine.threads[0]!.id, T);
  assert.ok(mine.threads[0]!.content.includes(SECRET));
  assert.equal(mine.threads[0]!.attachments!.length, 1);
  assert.equal(mine.threads[0]!.coveredParts, undefined);
});

await test("before solving it, a learner reads the words but no code and no picture of others", async () => {
  const listed = await list(reader.client, A);
  assert.deepEqual(listed.access, { state: "covered", reason: null });
  assert.equal(listed.total, 1);
  const thread = listed.threads[0]!;
  const byId = ok(
    await reader.client.get<LearningThread>(`/v1/threads/${T}`),
  ) as Listed["threads"][number];
  for (const view of [thread, byId]) {
    assert.ok(view.content.includes("Flamingo words."), view.content);
    assert.ok(view.content.includes("```covered"), view.content);
    assert.ok(!JSON.stringify(view).includes(SECRET), JSON.stringify(view));
    assert.deepEqual(view.attachments, []);
    assert.equal(view.coveredParts, 2);
    assert.equal(view.title, TITLE);
  }
  const replies = ok(
    await reader.client.get<Replies>(`/v1/threads/${T}/replies`),
  );
  assert.ok(!JSON.stringify(replies).includes(SECRET));
  assert.equal(replies.replies[0]!.isAccepted, true);
  assert.equal(replies.replies[0]!.coveredParts, 1);
  assert.ok(replies.replies[0]!.plainText.includes("Pelican words."));
  // The picture itself is not handed over either.
  assert.equal((await reader.client.get(picture.url)).status, 404);
  assert.equal((await solver.client.get(picture.url)).status, 200);

  // Their own post is theirs to see, code and all.
  const own = await reply(reader.client, T, "```\nmyOwnGuess()\n```");
  assert.ok(own.content.includes("myOwnGuess"));
  const after = ok(
    await reader.client.get<Replies>(`/v1/threads/${T}/replies`),
  );
  assert.ok(
    after.replies.find((one) => one.id === own.id)!.content.includes("myOwn"),
  );
});

await test("these posts turn up only with their question, never in the lesson's or the learner's other lists", async () => {
  // Liking, saving and following a readable post works.
  ok(
    await reader.client.post("/v1/interactions/likes", {
      targetType: "thread",
      targetId: T,
    }),
  );
  ok(await reader.client.post(`/v1/threads/${T}/bookmark`));
  ok(await reader.client.post(`/v1/threads/${T}/follow`));

  const lesson = `/v1/courses/${course.id}/lessons/${day1}`;
  const hidden = [TITLE, "Flamingo", "Pelican", SECRET, T];
  for (const url of [
    `${lesson}/threads`,
    `${lesson}/discussions`,
    "/v1/threads",
    "/v1/threads?search=Flamingo",
    "/v1/discussions/popular",
    "/v1/discussions/workspace?tab=all",
    "/v1/discussions/workspace?tab=q-and-a",
    "/v1/discussions/workspace?tab=q-and-a&search=Pelican",
    "/v1/discussions/workspace?tab=following",
    "/v1/discussions/workspace?tab=saved",
    "/v1/discussions/workspace?tab=mentions",
    `/v1/discussions/workspace?tab=mentions&courseId=${course.id}&search=Flamingo`,
  ]) {
    const response = await reader.client.get(url);
    assert.equal(response.status, 200, `${url} ${JSON.stringify(response)}`);
    const body = JSON.stringify(response.body);
    for (const word of hidden)
      assert.ok(!body.includes(word), `${url} shows ${word}`);
  }
  const counts = ok(
    await reader.client.get<{ total: number; questions: number }>(
      `${lesson}/discussions/counts`,
    ),
  );
  assert.equal(counts.questions, 1);
  assert.equal(counts.total, 1);
  const feed = await reader.client.get(`${lesson}/discussions`);
  assert.ok(JSON.stringify(feed.body).includes(lessonPost.id));

  // Nor in what the AI reads of a lesson to write its quiz and notes.
  const readByAi = await listLessonComments(flow.database, course.id, day1, 50);
  assert.deepEqual(
    readByAi.map((one) => one.id),
    [lessonPost.id],
  );

  // The writer's own list keeps it; a search there finds nobody's code.
  const own = await solver.client.get("/v1/discussions/workspace?tab=all");
  assert.ok(JSON.stringify(own.body).includes(T));
  const searched = await solver.client.get(
    "/v1/discussions/workspace?tab=all&search=myOwnGuess",
  );
  assert.ok(!JSON.stringify(searched.body).includes("myOwnGuess"));
  // Staff see them where they see everyone's posts.
  const staff = await admin.get("/v1/discussions/workspace?tab=q-and-a");
  assert.ok(JSON.stringify(staff.body).includes(T));
});

await test("a row about a question says which problem it is, and names no lesson", async () => {
  assert.equal(posted.codingAssignmentId, A);
  const byId = ok(await reader.client.get<LearningThread>(`/v1/threads/${T}`));
  assert.equal(byId.codingAssignmentId, A);
  assert.ok(!("codingAssignmentId" in lessonPost));

  const mention = await reply(solver.client, T, "@flow_admin look");
  ok(await admin.post(`/v1/threads/${T}/bookmark`));
  const rows = async (client: FlowClient, tab: string) =>
    ok(
      await client.get<DiscussionsWorkspaceResponse>(
        `/v1/discussions/workspace?tab=${tab}`,
      ),
    ).items;
  for (const [client, tab, id] of [
    [solver.client, "all", T],
    [admin, "q-and-a", T],
    [admin, "saved", T],
    [admin, "mentions", mention.id],
  ] as const) {
    const row = (await rows(client, tab)).find((one) => one.id === id)!;
    assert.deepEqual(
      [
        row.codingAssignmentId,
        row.courseSlug,
        row.lessonTitle,
        row.lessonNumber,
      ],
      [A, course.slug, null, null],
      tab,
    );
  }
  const ordinary = (await rows(reader.client, "all")).find(
    (one) => one.id === lessonPost.id,
  )!;
  assert.ok(
    !("codingAssignmentId" in ordinary) && ordinary.courseSlug === course.slug,
  );
  assert.ok(ordinary.lessonTitle);
});

await test("notifications about these posts quote no text and no title, and lead to the problem", async () => {
  const readerAnswer = await reply(reader.client, T, "Thanks");
  await reply(solver.client, T, `Again ${SECRET}`, {
    replyToReplyId: readerAnswer.id,
  });
  ok(await admin.post(`/v1/replies/${readerAnswer.id}/accept`));
  const rows = await flow.database
    .selectFrom("outbox_events")
    .select(["event_type", "payload"])
    .where("event_type", "in", [
      "user.mentioned",
      "discussion.reply_created",
      "discussion.answer_accepted",
    ])
    .execute();
  const about = rows.filter((row) =>
    String((row.payload as { deepLink: string }).deepLink).includes(T),
  );
  assert.deepEqual([...new Set(about.map((row) => row.event_type))].sort(), [
    "discussion.answer_accepted",
    "discussion.reply_created",
    "user.mentioned",
  ]);
  for (const row of about) {
    const text = JSON.stringify(row.payload);
    for (const word of [SECRET, "Flamingo", "Pelican", "Thanks", TITLE])
      assert.ok(!text.includes(word), `${row.event_type} quotes ${word}`);
    assert.match(
      (row.payload as { deepLink: string }).deepLink,
      new RegExp(
        `^/practice/${course.slug}/${A}\\?panel=discussion&thread=${T}(&reply=[0-9a-f-]{36})?$`,
      ),
    );
  }
});

await test("while the question holds its help back, there are no posts at all, and no count", async () => {
  // The solver reaches B and solves it, then posts there.
  ok(
    await solver.client.post(`/v1/coding-assignments/${B}/pattern-pick`, {
      patternKey: "bb",
      reason: "The window slides over the values one at a time.",
    }),
  );
  await solve(solver.client, B);
  const other = ok(
    await solver.client.post<LearningThread>(threadsUrl(B), {
      title: "Walrus",
      content: "Walrus words",
      attachmentIds: [(await upload(solver.userId)).id],
    }),
    201,
  );
  const hint = await reply(solver.client, other.id, "Narwhal words");
  const attachment = other.attachments![0]!.fileUrl;

  const closed = await list(reader.client, B);
  assert.deepEqual(closed, {
    access: { state: "closed", reason: "hidden_pattern" },
    threads: [],
    nextCursor: null,
    total: 0,
  });
  await notFound(
    reader.client,
    `/v1/threads/${other.id}`,
    `/v1/threads/${other.id}/replies`,
    `/v1/interactions/reactions?targetType=thread&targetId=${other.id}`,
    `/v1/interactions/reactions?targetType=reply&targetId=${hint.id}`,
    attachment.slice(attachment.indexOf("/v1/discussion-uploads")),
  );
  await notFound(flow.visitor(), `/v1/threads/${other.id}`);
  for (const [url, body] of [
    ["/v1/interactions/likes", { targetType: "thread", targetId: other.id }],
    ["/v1/interactions/likes", { targetType: "reply", targetId: hint.id }],
    [`/v1/threads/${other.id}/follow`, {}],
    [`/v1/threads/${other.id}/bookmark`, {}],
    [`/v1/threads/${other.id}/replies`, { content: "Me too" }],
    [
      "/v1/reports",
      { targetType: "thread", targetId: other.id, reason: "spam" },
    ],
    ["/v1/reports", { targetType: "reply", targetId: hint.id, reason: "spam" }],
  ] as const) {
    const response = await reader.client.post(url, body);
    assert.equal(response.status, 404, `${url} ${JSON.stringify(response)}`);
  }
  const refused = await reader.client.post(threadsUrl(B), { content: "Hi" });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "DISCUSSION_CLOSED");
});

await test("a learner's own post stays readable when the question closes, with only their own replies", async () => {
  const mine = ok(
    await reader.client.post<LearningThread>(threadsUrl(A), {
      content: "My own question",
    }),
    201,
  );
  const theirs = await reply(solver.client, mine.id, "Octopus words");
  await reply(reader.client, mine.id, "My follow up");
  // As if the question this post is about had closed to them since.
  await flow.database
    .updateTable("learning_threads")
    .set({ question_assignment_id: B })
    .where("id", "=", mine.id)
    .execute();

  ok(await reader.client.get(`/v1/threads/${mine.id}`));
  const replies = ok(
    await reader.client.get<Replies>(`/v1/threads/${mine.id}/replies`),
  );
  assert.deepEqual(
    replies.replies.map((one) => one.plainText),
    ["My follow up"],
  );
  assert.equal(replies.totalCount, 1);
  const liked = await reader.client.post("/v1/interactions/likes", {
    targetType: "reply",
    targetId: theirs.id,
  });
  assert.equal(liked.status, 404, JSON.stringify(liked.body));
  const more = await reader.client.post(`/v1/threads/${mine.id}/replies`, {
    content: "Still here?",
  });
  assert.equal(more.status, 409, JSON.stringify(more.body));
  const searched = await reader.client.get(
    "/v1/discussions/workspace?tab=all&search=Octopus",
  );
  assert.ok(!JSON.stringify(searched.body).includes("Octopus"));
});

await test("whoever may post about a question may add a picture and mention people there, joined or not, and nobody while it is closed", async () => {
  const visitor = (await signedUpLearner(flow, "notjoined")).client;
  const picture = (client: FlowClient, about: object) =>
    client.post("/v1/attachments/initiate", {
      courseId: course.id,
      lessonId: day1,
      fileName: "screen.png",
      mimeType: "image/png",
      fileSize: 7,
      width: 1,
      height: 1,
      ...about,
    });
  const mention = (client: FlowClient, about = "") =>
    client.get<{ users: { username: string }[] }>(
      `/v1/interactions/users/autocomplete?courseId=${course.id}&query=${reader.learner.username}${about}`,
    );
  ok(await picture(visitor, { codingAssignmentId: A }), 201);
  assert.equal(
    ok(await mention(visitor, `&codingAssignmentId=${A}`)).users[0]?.username,
    reader.learner.username,
  );
  // A paid course shows its people to nobody who has not bought it.
  const paid = await createCourse(flow, {
    price: 900,
    lessons: [{ preview: true }],
  });
  const sample = (
    await createLab(flow, admin, paid, paid.lessons[0]!.id, "A free sample")
  ).assignmentId;
  assert.equal((await list(visitor, sample)).access.state, "covered");
  const people = await visitor.get(
    `/v1/interactions/users/autocomplete?courseId=${paid.id}&query=reader&codingAssignmentId=${sample}`,
  );
  assert.equal(people.status, 403, JSON.stringify(people.body));
  // On the lesson itself they still have to join first.
  assert.equal((await picture(visitor, {})).status, 403);
  assert.equal((await mention(visitor)).status, 403);
  for (const client of [visitor, reader.client]) {
    const closed = [
      await picture(client, { lessonId: day2, codingAssignmentId: B }),
      await mention(client, `&codingAssignmentId=${B}`),
    ];
    for (const { status, body } of closed)
      assert.deepEqual([status, body.error?.code], [409, "DISCUSSION_CLOSED"]);
  }
});

await test("a lab with a post about it cannot be deleted, and a challenge without a first course has an empty one", async () => {
  const lab = await createLab(flow, admin, course, day1, "Only talked about");
  ok(
    await solver.client.post(threadsUrl(lab.assignmentId), { content: "Hm" }),
    201,
  );
  const gone = await admin.delete(`/v1/coding-exercises/${lab.exerciseId}`);
  assert.equal(gone.status, 409, JSON.stringify(gone.body));
  const basics = await reader.client.get<{ course: null; groups: [] }>(
    "/v1/challenges/question-posts/basics",
  );
  assert.deepEqual([ok(basics).course, ok(basics).groups], [null, []]);
});

await test("moderation, suspension and the course's switches work on these posts as on any other", async () => {
  const poster = await signedUpLearner(flow, "poster");
  const off = (body: object) =>
    admin.put(`/v1/courses/${course.id}/settings`, body);
  ok(await off({ allowQa: false }));
  const noQuestions = await poster.client.post(threadsUrl(A), {
    content: "A question",
  });
  assert.equal(noQuestions.status, 403, JSON.stringify(noQuestions.body));
  ok(await off({ allowQa: true }));

  const moderate = `/v1/courses/${course.id}/moderation/threads/${T}`;
  ok(await admin.post(moderate, { action: "lock" }));
  const locked = await reader.client.post(`/v1/threads/${T}/replies`, {
    content: "Locked out?",
  });
  assert.equal(locked.status, 400, JSON.stringify(locked.body));
  ok(await admin.post(moderate, { action: "hide" }));
  await notFound(solver.client, `/v1/threads/${T}`);
  assert.equal((await list(solver.client, A)).total, 0);
  const whole = ok(await admin.get<LearningThread>(`/v1/threads/${T}`));
  assert.ok(whole.content.includes(SECRET));
});

await test("a question asked from VS Code belongs to its problem, and a challenge's lessons refuse the old way", async () => {
  const { editor, token } = await editorTokenFor(flow, reader.client);
  const ask = (url: string, place: object = {}) =>
    editor.request<LearningThread>(
      "POST",
      url,
      {
        kind: "question",
        title: "Help with a check",
        content: "Why?\n\n```js\nmyVsCodeAnswer()\n```",
        visibility: "public",
        ...place,
      },
      { authorization: `Bearer ${token}` },
    );
  const onLesson = (where: typeof course) =>
    ask(`/v1/courses/${where.id}/lessons/${where.lessons[0]!.id}/threads`, {
      courseId: where.id,
      lessonId: where.lessons[0]!.id,
    });

  const old = await onLesson(course);
  assert.equal(old.status, 409, JSON.stringify(old.body));
  assert.equal(old.body.error?.code, "ASK_ABOUT_QUESTION");
  assert.match(old.body.error?.message ?? "", /update the extension/);
  const asked = ok(await ask(threadsUrl(A)), 201);

  const other = (await signedUpLearner(flow, "nosolve")).client;
  const seen = JSON.stringify(await list(other, A));
  assert.ok(seen.includes(asked.id) && !seen.includes("myVsCodeAnswer"));
  await notFound(flow.visitor(), `/v1/threads/${asked.id}`);

  const comment = await ask(threadsUrl(A), { kind: "comment" });
  assert.equal(comment.status, 400, JSON.stringify(comment.body));

  const hidden = await ask(threadsUrl(B));
  assert.equal(hidden.status, 409, JSON.stringify(hidden.body));
  assert.equal(hidden.body.error?.code, "DISCUSSION_CLOSED");

  // Any other course keeps the question on its lesson.
  const plain = await createCourse(flow, { pricing: "free", lessons: [{}] });
  ok(await enrollForFree(reader.client, plain));
  ok(await onLesson(plain), 201);
});

await test("a challenge's course has no clues from the class: they are refused, listed nowhere, and VS Code is told of none", async () => {
  const { editor, token } = await editorTokenFor(flow, reader.client);
  const fromEditor = <T>(method: "GET" | "POST", url: string, body?: object) =>
    editor.request<T>(method, url, body, { authorization: `Bearer ${token}` });
  const fromWebsite = <T>(method: "GET" | "POST", url: string, body?: object) =>
    reader.client.request<T>(method, url, body);

  for (const [lab, lessonId] of [
    [A, day1],
    [B, day2],
  ] as const) {
    const path = `/v1/courses/${course.id}/lessons/${lessonId}/threads`;
    // One from before the course was a challenge's.
    const before = ok(
      await reader.client.post<LearningThread>(path, {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "An early clue",
      }),
      201,
    );
    await flow.database
      .updateTable("learning_threads")
      .set({ coding_assignment_id: lab })
      .where("id", "=", before.id)
      .execute();
    for (const call of [fromEditor, fromWebsite]) {
      const refused = await call("POST", path, {
        courseId: course.id,
        lessonId,
        assignmentId: lab,
        kind: "comment",
        content: "Two pointers",
        visibility: "public",
      });
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.equal(refused.body.error?.code, "ASK_ABOUT_QUESTION");
      const listed = ok(
        await call<{ threads: LearningThread[] }>(
          "GET",
          `${path}?assignmentId=${lab}`,
        ),
      );
      assert.deepEqual(listed.threads, []);
    }
    // The website's list over all courses names no course.
    const everywhere = ok(
      await reader.client.get<{ threads: LearningThread[] }>(
        `/v1/threads?assignmentId=${lab}`,
      ),
    );
    assert.deepEqual(everywhere.threads, []);
  }

  const outline = ok(
    await fromEditor<{ sections: unknown[]; labPosts?: object }>(
      "GET",
      `/v1/editor/courses/${course.id}/outline`,
    ),
  );
  assert.ok(outline.sections.length > 0);
  assert.equal(outline.labPosts, undefined);
});

await test("the database changes for these posts and for a lab's clues run in either order, and undoing one leaves the other", async () => {
  const folder = "../../../../packages/database/migrations";
  const ours = await import(`${folder}/20261229100000-coding-challenges.ts`);
  const clues = await import(`${folder}/20261229120000-thread-lab.ts`);
  const undone = new Error("undo it all");
  const trial = flow.database.transaction().execute(async (trx) => {
    const posts = async (column: string) =>
      (
        await sql<{ id: string }>`
          select id from learning_threads where ${sql.ref(column)} is not null
        `.execute(trx)
      ).rows.length;
    const onDelete = async () =>
      (
        await sql<{ column: string; rule: string }>`
          select a.attname as "column", c.confdeltype::text as rule
          from pg_constraint c
          join pg_attribute a
            on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
          where c.contype = 'f'
            and c.conrelid = 'learning_threads'::regclass
            and c.confrelid = 'coding_assignments'::regclass
          order by a.attname
        `.execute(trx)
      ).rows;
    // A removed lab keeps its clues ("n") and takes its questions along ("c").
    const both = [
      { column: "coding_assignment_id", rule: "n" },
      { column: "question_assignment_id", rule: "c" },
    ];
    assert.deepEqual(await onDelete(), both);
    const kept = await posts("coding_assignment_id");
    assert.ok(kept > 0 && (await posts("question_assignment_id")) > 0);

    await ours.down(trx);
    assert.equal(await posts("coding_assignment_id"), kept);
    // The clues were there first, as on a site that already has them.
    await ours.up(trx);
    assert.deepEqual(await onDelete(), both);
    await clues.down(trx);
    assert.deepEqual(await onDelete(), both.slice(1));
    await clues.up(trx);
    assert.deepEqual(await onDelete(), both);
    throw undone;
  });
  await assert.rejects(trial, undone);
});

await flow.close();
