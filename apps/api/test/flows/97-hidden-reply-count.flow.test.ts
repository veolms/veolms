/**
 * A reply a moderator hides is not counted: its question says how many
 * replies can be read, and is answered only while there is one. Shown again
 * it counts again; hidden, shown or deleted twice it counts once.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { up as correctCounts } from "../../../../packages/database/migrations/20261228100000-hidden-replies-not-counted.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, { pricing: "free" });
const learner = await signedUpLearner(flow, "replycount");
await enrollForFree(learner.client, course);
const lessonId = course.lessons[0]!.id;
const threadsUrl = `/v1/courses/${course.id}/lessons/${lessonId}/threads`;

test.after(async () => {
  await flow.close();
});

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

/** A question with `count` replies; their ids, oldest first. */
async function questionWithReplies(count: number) {
  const threadId = ok<{ id: string }>(
    await learner.client.post(threadsUrl, {
      courseId: course.id,
      lessonId,
      kind: "question",
      title: "Why?",
      content: "Why does it do that?",
    }),
    201,
  ).id;
  const replyIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    replyIds.push(
      ok<{ id: string }>(
        await learner.client.post(`/v1/threads/${threadId}/replies`, {
          content: `Because ${i}`,
        }),
        201,
      ).id,
    );
  }
  return { threadId, replyIds };
}

async function moderate(replyId: string, action: "hide" | "unhide" | "delete") {
  const { status, body } = await admin.post(
    `/v1/courses/${course.id}/moderation/replies/${replyId}`,
    { action },
  );
  assert.ok(status < 300, `${action} answered ${JSON.stringify(body)}`);
}

/** What the learner is told: the count, and the replies they can open. */
async function seen(threadId: string) {
  const thread = ok<{ repliesCount: number }>(
    await learner.client.get(`/v1/threads/${threadId}`),
  );
  const { replies } = ok<{ replies: unknown[] }>(
    await learner.client.get(`/v1/threads/${threadId}/replies`),
  );
  const listed = async (status: string) =>
    ok<{ threads: Array<{ id: string }> }>(
      await learner.client.get(`${threadsUrl}?status=${status}`),
    ).threads.some((item) => item.id === threadId);
  return {
    count: thread.repliesCount,
    readable: replies.length,
    answered: await listed("answered"),
    open: await listed("open"),
  };
}

const NONE = { count: 0, readable: 0, answered: false, open: true };
const ONE = { count: 1, readable: 1, answered: true, open: false };

test("a question whose only reply is hidden has none, until it is shown again", async () => {
  const { threadId, replyIds } = await questionWithReplies(1);
  assert.deepEqual(await seen(threadId), ONE);

  await moderate(replyIds[0]!, "hide");
  assert.deepEqual(await seen(threadId), NONE);
  await moderate(replyIds[0]!, "unhide");
  assert.deepEqual(await seen(threadId), ONE);
});

test("hiding or showing a reply twice counts it once", async () => {
  const { threadId, replyIds } = await questionWithReplies(2);
  await moderate(replyIds[0]!, "hide");
  await moderate(replyIds[0]!, "hide");
  assert.deepEqual(await seen(threadId), ONE);
  await moderate(replyIds[0]!, "unhide");
  await moderate(replyIds[0]!, "unhide");
  assert.equal((await seen(threadId)).count, 2);
});

test("deleting a hidden reply does not take it off the count again", async () => {
  const { threadId, replyIds } = await questionWithReplies(2);
  await moderate(replyIds[0]!, "hide");
  await moderate(replyIds[0]!, "delete");
  assert.deepEqual(await seen(threadId), ONE);

  // The other one, deleted by its author.
  const gone = await learner.client.delete(`/v1/replies/${replyIds[1]}`);
  assert.ok(gone.status < 300, JSON.stringify(gone.body));
  assert.deepEqual(await seen(threadId), NONE);
});

test("a reply hidden before this was counted right is corrected", async () => {
  const { threadId, replyIds } = await questionWithReplies(2);
  const other = await questionWithReplies(1);
  await moderate(replyIds[0]!, "hide");
  await flow.database
    .updateTable("learning_threads")
    .set({ replies_count: 2 })
    .where("id", "=", threadId)
    .execute();

  await correctCounts(flow.database as never);
  assert.deepEqual(await seen(threadId), ONE);
  assert.deepEqual(await seen(other.threadId), ONE);
});

test("two replies hidden at once are both taken off", async () => {
  const { threadId, replyIds } = await questionWithReplies(3);
  await Promise.all([
    moderate(replyIds[0]!, "hide"),
    moderate(replyIds[1]!, "hide"),
  ]);
  assert.deepEqual(await seen(threadId), ONE);
});
