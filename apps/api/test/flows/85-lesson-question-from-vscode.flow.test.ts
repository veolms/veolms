/**
 * A lesson question can be posted with the VS Code extension's token as well
 * as the website's session: it lands on the lesson like the website's, a
 * course with Q&A turned off and a suspended learner are refused the same,
 * beside a lab's posts (flow 95) the token reaches no other discussion route,
 * and no sign-in is refused.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { bearer, editorTokenFor } from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Thread {
  id: string;
  title?: string | null;
  content: string;
  kind: string;
  author: { username: string | null };
}

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

/** A free course, an enrolled learner with an editor token, and the post. */
async function setup(label: string) {
  const course = await createCourse(flow, { pricing: "free" });
  const lessonId = course.lessons[0]!.id;
  const { client, learner, userId } = await signedUpLearner(flow, label);
  assert.equal((await enrollForFree(client, course)).status, 200);
  const { editor, token } = await editorTokenFor(flow, client);
  const path = `/v1/courses/${course.id}/lessons/${lessonId}/threads`;
  const body = {
    courseId: course.id,
    lessonId,
    kind: "question",
    title: "Help with Add two numbers: adds",
    content: "My check fails",
    visibility: "public",
  };
  return {
    course,
    client,
    learner,
    userId,
    editor,
    token,
    path,
    withToken: () => editor.request<Thread>("POST", path, body, bearer(token)),
    withSession: () => client.post<Thread>(path, body),
  };
}

await test("the extension's token posts a question on a lesson", async () => {
  const s = await setup("askok");
  const posted = await s.withToken();
  assert.equal(posted.status, 201, failure(posted));
  const listed = await s.client.get<{ threads: Thread[] }>(
    `${s.path}?kind=question`,
  );
  assert.equal(listed.status, 200, failure(listed));
  const found = listed.body.data!.threads.find(
    (thread) => thread.id === posted.body.data!.id,
  );
  assert.ok(found, "the question is on the lesson");
  assert.equal(found.title, "Help with Add two numbers: adds");
  assert.equal(found.content, "My check fails");
  assert.equal(found.author.username, s.learner.username);
});

await test("the token posts questions only: a comment is refused, the website's session may post one", async () => {
  const s = await setup("askkind");
  const comment = {
    courseId: s.course.id,
    lessonId: s.course.lessons[0]!.id,
    kind: "comment",
    content: "A plain comment",
    visibility: "public",
  };
  const withToken = await s.editor.request(
    "POST",
    s.path,
    comment,
    bearer(s.token),
  );
  assert.equal(withToken.status, 400, failure(withToken));
  assert.equal(
    (withToken.body as { error?: { code?: string } }).error?.code,
    "INVALID_THREAD_KIND",
  );
  const withSession = await s.client.post<Thread>(s.path, comment);
  assert.equal(withSession.status, 201, failure(withSession));
});

await test("the token cannot post where the course turned Q&A off", async () => {
  const s = await setup("askqaoff");
  const off = await admin.put(`/v1/courses/${s.course.id}/settings`, {
    allowQa: false,
  });
  assert.equal(off.status, 200, failure(off));
  const withSession = await s.withSession();
  assert.equal(withSession.status, 403, failure(withSession));
  const withToken = await s.withToken();
  assert.equal(withToken.status, withSession.status, failure(withToken));
  assert.deepEqual(
    (withToken.body as { error?: { code?: string } }).error?.code,
    (withSession.body as { error?: { code?: string } }).error?.code,
  );
});

await test("a suspended learner is refused with the token too", async () => {
  const s = await setup("asksuspended");
  const suspended = await admin.post(
    `/v1/courses/${s.course.id}/moderation/users/${s.userId}/suspend`,
    {
      reason: "Spam",
      scope: "all",
      duration: { type: "temporary", durationHours: 1 },
    },
  );
  assert.equal(suspended.status, 201, failure(suspended));
  const withSession = await s.withSession();
  assert.equal(withSession.status, 403, failure(withSession));
  const withToken = await s.withToken();
  assert.equal(withToken.status, 403, failure(withToken));
});

await test("on a paid course the learner has not joined, the token is refused like the website's session", async () => {
  const course = await createCourse(flow, { pricing: "paid" });
  const { client } = await signedUpLearner(flow, "askpaid");
  const { editor, token } = await editorTokenFor(flow, client);
  const path = `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/threads`;
  const body = {
    courseId: course.id,
    lessonId: course.lessons[0]!.id,
    kind: "question",
    title: "Help",
    content: "My check fails",
    visibility: "public",
  };
  const withSession = await client.post<Thread>(path, body);
  assert.equal(withSession.status, 403, failure(withSession));
  const withToken = await editor.request<Thread>(
    "POST",
    path,
    body,
    bearer(token),
  );
  assert.equal(withToken.status, 403, failure(withToken));
  assert.deepEqual(
    (withToken.body as { error?: { code?: string } }).error?.code,
    (withSession.body as { error?: { code?: string } }).error?.code,
  );
});

await test("the token reaches only this route", async () => {
  const s = await setup("askonly");
  const hub = await s.editor.request(
    "GET",
    "/v1/threads",
    undefined,
    bearer(s.token),
  );
  assert.equal(hub.status, 401, failure(hub));
  const list = await s.editor.request(
    "GET",
    s.path,
    undefined,
    bearer(s.token),
  );
  assert.equal(list.status, 401, failure(list));
});

await test("no token and no session is refused", async () => {
  const s = await setup("asknobody");
  const nobody = await flow.visitor().post(s.path, {
    courseId: s.course.id,
    kind: "question",
    content: "Hello?",
  });
  assert.equal(nobody.status, 401, failure(nobody));
});

await flow.close();
