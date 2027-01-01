/**
 * Clues and questions about a lab, written and read with the VS Code
 * extension's token: they are the lesson's own posts that also know their
 * lab. The token reaches a lab's posts only, is told "not found" (never 401,
 * which signs the extension out) for any other, and the course's settings,
 * suspensions, access and moderation hold as on the website.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { bearer, createLab, editorTokenFor } from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Post {
  id: string;
  kind: string;
  content: string;
  author: { username: string | null };
  isOwn?: boolean;
  likesCount: number;
  repliesCount: number;
}
interface Posts {
  threads: Post[];
}
interface Replies {
  replies: { id: string; content: string; isOwn?: boolean }[];
}
interface Outline {
  labPosts?: { comments: boolean; questions: boolean };
}

type Response = { status: number; body: unknown };

function failure(response: Response) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

function refused(response: Response, status: number, code?: string) {
  assert.equal(response.status, status, failure(response));
  if (code) {
    assert.equal(
      (response.body as { error?: { code?: string } }).error?.code,
      code,
      failure(response),
    );
  }
}

/** A free course: two labs on lesson 1, one on lesson 2. */
async function labCourse() {
  const course = await createCourse(flow, { pricing: "free" });
  const [first, second] = course.lessons.map((lesson) => lesson.id) as [
    string,
    string,
  ];
  const lab = (await createLab(flow, admin, course, first)).assignmentId;
  const other = await createLab(flow, admin, course, first, "Another lab");
  const elsewhere = await createLab(flow, admin, course, second, "Lesson two");
  const path = `/v1/courses/${course.id}/lessons/${first}/threads`;
  return {
    course,
    lessonId: first,
    path,
    lab,
    exerciseId: (
      await flow.database
        .selectFrom("coding_assignments")
        .select("exercise_id")
        .where("id", "=", lab)
        .executeTakeFirstOrThrow()
    ).exercise_id,
    otherLab: other.assignmentId,
    lessonTwoLab: elsewhere.assignmentId,
    post: (content: string, extra: Record<string, unknown> = {}) => ({
      courseId: course.id,
      lessonId: first,
      kind: "comment",
      content,
      visibility: "public",
      ...extra,
    }),
  };
}

type LabCourse = Awaited<ReturnType<typeof labCourse>>;

/** An enrolled learner, on the website and in the extension. */
async function classmate(s: LabCourse, label: string) {
  const { client, learner, userId } = await signedUpLearner(flow, label);
  assert.equal((await enrollForFree(client, s.course)).status, 200);
  const { editor, token } = await editorTokenFor(flow, client);
  const call = <T = unknown>(
    method: "GET" | "POST",
    url: string,
    body?: unknown,
  ) => editor.request<T>(method, url, body, bearer(token));
  return {
    client,
    learner,
    userId,
    token,
    call,
    list: (query = `?assignmentId=${s.lab}`) =>
      call<Posts>("GET", `${s.path}${query}`),
    send: (content: string, extra?: Record<string, unknown>) =>
      call<Post>("POST", s.path, s.post(content, extra)),
    like: (targetId: string, desiredLiked: boolean, targetType = "thread") =>
      call<{ liked: boolean }>("POST", "/v1/interactions/likes", {
        targetType,
        targetId,
        desiredLiked,
      }),
  };
}

async function sent(response: ReturnType<FlowClient["post"]>) {
  const answered = await response;
  assert.equal(answered.status, 201, failure(answered));
  return answered.body.data as { id: string };
}

const listedIds = async (response: ReturnType<FlowClient["get"]>) => {
  const answered = await response;
  assert.equal(answered.status, 200, failure(answered));
  return (answered.body.data as Posts).threads.map((post) => post.id);
};

await test("a clue and a question posted with the token are listed under their lab and on the lesson", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluea");
  const b = await classmate(s, "clueb");
  const clue = await sent(a.send("Check the sign", { assignmentId: s.lab }));
  const question = await sent(
    a.send("Why zero?", {
      assignmentId: s.lab,
      kind: "question",
      title: "Zero",
    }),
  );
  const plain = await sent(a.client.post(s.path, s.post("About the lesson")));
  const otherClue = await sent(
    a.send("For the other lab", { assignmentId: s.otherLab }),
  );

  const own = await a.list();
  assert.equal(own.status, 200, failure(own));
  assert.deepEqual(
    own.body.data!.threads.map((post) => ({
      id: post.id,
      kind: post.kind,
      author: post.author.username,
      isOwn: post.isOwn,
      likesCount: post.likesCount,
      repliesCount: post.repliesCount,
    })),
    [
      { id: question.id, kind: "question" },
      { id: clue.id, kind: "comment" },
    ].map((post) => ({
      ...post,
      author: a.learner.username,
      isOwn: true,
      likesCount: 0,
      repliesCount: 0,
    })),
  );
  const seen = await b.list();
  assert.deepEqual(
    seen.body.data!.threads.map((post) => post.isOwn),
    [false, false],
  );
  assert.deepEqual(
    await listedIds(a.list(`?assignmentId=${s.lab}&kind=comment`)),
    [clue.id],
  );
  assert.deepEqual(
    new Set(await listedIds(a.client.get(s.path))),
    new Set([clue.id, question.id, plain.id, otherClue.id]),
  );
});

await test("a lab must belong to the lesson, a comment from the editor needs one, and the list needs one", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluebad");
  for (const assignmentId of [s.lessonTwoLab, crypto.randomUUID()]) {
    refused(await a.send("Wrong lab", { assignmentId }), 400, "INVALID_LAB");
    refused(
      await a.client.post(s.path, s.post("Wrong lab", { assignmentId })),
      400,
      "INVALID_LAB",
    );
  }
  refused(await a.send("No lab"), 400, "INVALID_THREAD_KIND");
  refused(await a.list(""), 401, "UNAUTHORIZED");
  assert.deepEqual(
    await listedIds(a.list(`?assignmentId=${s.lessonTwoLab}`)),
    [],
  );
});

await test("a request with a session and the token counts as the session", async () => {
  const s = await labCourse();
  const a = await classmate(s, "clueboth");
  const both = <T>(method: "GET" | "POST", url: string, body?: unknown) =>
    a.client.request<T>(method, url, body, bearer(a.token));
  const plain = await sent(both("POST", s.path, s.post("No lab")));
  assert.deepEqual(await listedIds(both("GET", s.path)), [plain.id]);
  await sent(
    both("POST", `/v1/threads/${plain.id}/replies`, { content: "Reply" }),
  );
});

await test("the token likes, replies to and reads the replies of a lab's clue", async () => {
  const s = await labCourse();
  const a = await classmate(s, "clueown");
  const b = await classmate(s, "cluereply");
  const clue = await sent(a.send("Check the sign", { assignmentId: s.lab }));
  const replies = `/v1/threads/${clue.id}/replies`;

  const liked = await b.like(clue.id, true);
  assert.equal(liked.status, 200, failure(liked));
  assert.equal(liked.body.data!.liked, true);
  assert.equal((await b.list()).body.data!.threads[0]!.likesCount, 1);
  const unliked = await b.like(clue.id, false);
  assert.equal(unliked.status, 200, failure(unliked));
  assert.equal((await b.list()).body.data!.threads[0]!.likesCount, 0);

  const reply = await sent(
    b.call("POST", replies, { content: "Thanks, that was it" }),
  );
  const read = await b.call<Replies>("GET", replies);
  assert.equal(read.status, 200, failure(read));
  assert.deepEqual(
    read.body.data!.replies.map((row) => [row.id, row.isOwn]),
    [[reply.id, true]],
  );
  const other = await a.call<Replies>("GET", replies);
  assert.equal(other.body.data!.replies[0]!.isOwn, false);
  assert.equal((await a.list()).body.data!.threads[0]!.repliesCount, 1);

  refused(
    await b.call("POST", replies, {
      content: "With a file",
      attachmentIds: [crypto.randomUUID()],
    }),
    400,
    "INVALID_ATTACHMENT",
  );
  refused(await b.like(reply.id, true, "reply"), 404, "THREAD_NOT_FOUND");
});

await test("on a post without a lab the token is told not found; the website's session still works", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluenolab");
  const plain = await sent(a.client.post(s.path, s.post("About the lesson")));
  const replies = `/v1/threads/${plain.id}/replies`;

  refused(await a.call("GET", replies), 404, "THREAD_NOT_FOUND");
  refused(
    await a.call("POST", replies, { content: "From the editor" }),
    404,
    "THREAD_NOT_FOUND",
  );
  refused(await a.like(plain.id, true), 404, "THREAD_NOT_FOUND");
  refused(
    await a.like(crypto.randomUUID(), true, "note"),
    404,
    "THREAD_NOT_FOUND",
  );

  await sent(a.client.post(replies, { content: "From the website" }));
  const read = await a.client.get<Replies>(replies);
  assert.equal(read.body.data!.replies.length, 1, failure(read));
  const liked = await a.client.post("/v1/interactions/likes", {
    targetType: "thread",
    targetId: plain.id,
    desiredLiked: true,
  });
  assert.equal(liked.status, 200, failure(liked));
});

await test("comments turned off refuse a new clue, keep the list, and the outline says so", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluesoff");
  const clue = await sent(a.send("Before", { assignmentId: s.lab }));
  const outline = () =>
    a.call<Outline>("GET", `/v1/editor/courses/${s.course.id}/outline`);
  assert.deepEqual((await outline()).body.data!.labPosts, {
    comments: true,
    questions: true,
  });
  const off = await admin.put(`/v1/courses/${s.course.id}/settings`, {
    allowComments: false,
  });
  assert.equal(off.status, 200, failure(off));
  refused(await a.send("After", { assignmentId: s.lab }), 403);
  assert.deepEqual(await listedIds(a.list()), [clue.id]);
  assert.deepEqual((await outline()).body.data!.labPosts, {
    comments: false,
    questions: true,
  });
});

await test("a suspended learner cannot reply, and a learner without the course cannot list", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluebanned");
  const clue = await sent(a.send("Before", { assignmentId: s.lab }));
  const suspended = await admin.post(
    `/v1/courses/${s.course.id}/moderation/users/${a.userId}/suspend`,
    {
      reason: "Spam",
      scope: "all",
      duration: { type: "temporary", durationHours: 1 },
    },
  );
  assert.equal(suspended.status, 201, failure(suspended));
  refused(
    await a.call("POST", `/v1/threads/${clue.id}/replies`, { content: "No" }),
    403,
    "PARTICIPATION_SUSPENDED",
  );

  const paid = await createCourse(flow, { pricing: "paid" });
  const lab = await createLab(flow, admin, paid, paid.lessons[1]!.id);
  const { client } = await signedUpLearner(flow, "clueoutsider");
  const { editor, token } = await editorTokenFor(flow, client);
  const path = `/v1/courses/${paid.id}/lessons/${paid.lessons[1]!.id}/threads?assignmentId=${lab.assignmentId}`;
  refused(await editor.request("GET", path, undefined, bearer(token)), 403);
  refused(await client.get(path), 403);
});

await test("a learner who holds part of a course reads no clues of a lab they cannot open", async () => {
  const course = await createCourse(flow, { pricing: "paid" });
  const lessonId = course.lessons[1]!.id;
  const lab = await createLab(flow, admin, course, lessonId);
  const { client, userId } = await signedUpLearner(flow, "cluepart");
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: course.id,
  });
  assert.equal(granted.status, 201, failure(granted));
  // Their part of the course has no section in it.
  await flow.database
    .updateTable("access_grants")
    .set({ source: "linked_course", section_ids: [crypto.randomUUID()] })
    .where("course_id", "=", course.id)
    .execute();
  clearAllCaches();
  const { editor, token } = await editorTokenFor(flow, client);
  const path = `/v1/courses/${course.id}/lessons/${lessonId}/threads?assignmentId=${lab.assignmentId}`;
  refused(
    await editor.request("GET", path, undefined, bearer(token)),
    403,
    "LESSON_ACCESS_DENIED",
  );
  refused(await client.get(path), 403, "LESSON_ACCESS_DENIED");
});

await test("a hidden or deleted clue leaves the list", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluegone");
  const hidden = await sent(a.send("Hide me", { assignmentId: s.lab }));
  const deleted = await sent(a.send("Delete me", { assignmentId: s.lab }));
  const moderated = await admin.post(
    `/v1/courses/${s.course.id}/moderation/threads/${hidden.id}`,
    { action: "hide" },
  );
  assert.equal(moderated.status, 200, failure(moderated));
  const removed = await a.client.delete(`/v1/threads/${deleted.id}`);
  assert.equal(removed.status, 200, failure(removed));
  assert.deepEqual(await listedIds(a.list()), []);
  refused(
    await a.call("GET", `/v1/threads/${hidden.id}/replies`),
    404,
    "THREAD_NOT_FOUND",
  );
});

await test("removing the lab keeps the clue in the lesson's discussion", async () => {
  const s = await labCourse();
  const a = await classmate(s, "cluekept");
  const clue = await sent(a.send("Stays", { assignmentId: s.lab }));

  const removed = await admin.delete(`/v1/coding-exercises/${s.exerciseId}`);
  assert.equal(removed.status, 200, failure(removed));
  refused(await a.list(), 404, "CODING_ASSIGNMENT_NOT_FOUND");
  assert.deepEqual(await listedIds(a.client.get(s.path)), [clue.id]);

  // The placement itself gone: the post forgets its lab and stays.
  await flow.database
    .deleteFrom("coding_assignments")
    .where("id", "=", s.lab)
    .execute();
  assert.deepEqual(await listedIds(a.client.get(s.path)), [clue.id]);
  refused(
    await a.call("GET", `/v1/threads/${clue.id}/replies`),
    404,
    "THREAD_NOT_FOUND",
  );
});

await flow.close();
