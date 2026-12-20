/**
 * The learner's goal and streak summary can be read with the VS Code
 * extension's token as well as the website's session: same answer, lab time
 * from a confirmed pass shows in today's completions, the token cannot change the
 * goal, and no sign-in is refused.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { sealAttempt } from "@veolms/code-checker/seal";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { bearer, createLab, editorTokenFor } from "./setup/flow-labs.ts";
import type { LearningSummary } from "./setup/streak-scenario.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

async function setup(label: string) {
  const course = await createCourse(flow, { pricing: "free" });
  const lab = await createLab(flow, admin, course, course.lessons[1]!.id);
  const { client } = await signedUpLearner(flow, label);
  assert.equal((await enrollForFree(client, course)).status, 200);
  const { editor, token } = await editorTokenFor(flow, client);
  return {
    client,
    editor,
    token,
    lab,
    withToken: () =>
      editor.request<LearningSummary>(
        "GET",
        "/v1/learning/summary",
        undefined,
        bearer(token),
      ),
  };
}

await test("the extension's token reads the learner's goal and streak", async () => {
  const s = await setup("goalread");
  const withToken = await s.withToken();
  assert.equal(withToken.status, 200, failure(withToken));
  const withSession = await s.client.get<LearningSummary>(
    "/v1/learning/summary",
  );
  assert.equal(withSession.status, 200, failure(withSession));
  assert.deepEqual(withToken.body.data, withSession.body.data);
});

await test("a confirmed lab pass sent with the token shows in today's completions", async () => {
  const s = await setup("goalpass");
  const opened = await s.client.get<{
    exercise: {
      versionId: string;
      suiteHash: string;
      tests: { cases: { id: string }[] };
    };
  }>(`/v1/coding-assignments/${s.lab.assignmentId}`);
  assert.equal(opened.status, 200, failure(opened));
  const { versionId, suiteHash, tests } = opened.body.data!.exercise;
  // Read first, with nothing else crediting the day: only the pass can move it.
  const before = await s.withToken();
  assert.equal(before.status, 200, failure(before));
  assert.equal(before.body.data!.todayCompletions, 0);
  const key = await s.editor.request<{ kid: string; publicKey: string }>(
    "GET",
    "/v1/coding-attempts/sealing-key",
    undefined,
    bearer(s.token),
  );
  assert.equal(key.status, 200, failure(key));
  const envelope = sealAttempt(
    {
      attemptId: crypto.randomUUID(),
      assignmentId: s.lab.assignmentId,
      versionId,
      suiteHash,
      files: [
        { path: "index.js", content: "function sum(a, b) { return a + b; }" },
      ],
      results: tests.cases.map((item) => ({ id: item.id, passed: true })),
      durationMs: 12,
      madeAt: new Date().toISOString(),
      nodeVersion: process.version,
    },
    key.body.data!,
  );
  const sent = await s.editor.request(
    "POST",
    `/v1/coding-assignments/${s.lab.assignmentId}/attempts`,
    { envelope },
    bearer(s.token),
  );
  assert.equal(sent.status, 200, failure(sent));
  // The server's own check settles the attempt; the day then counts the pass.
  let after = await s.withToken();
  for (let i = 0; i < 50 && after.body.data!.todayCompletions < 1; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    after = await s.withToken();
  }
  assert.equal(after.status, 200, failure(after));
  assert.equal(
    after.body.data!.todayCompletions,
    1,
    "the confirmed pass counts today",
  );
});

await test("the token cannot change the goal", async () => {
  const s = await setup("goalwrite");
  const before = await s.withToken();
  const put = await s.editor.request(
    "PUT",
    "/v1/learning/goal-settings",
    { dailyGoalMinutes: 5 },
    bearer(s.token),
  );
  assert.ok(put.status === 401 || put.status === 403, failure(put));
  const after = await s.withToken();
  assert.equal(
    after.body.data!.todayGoalMinutes,
    before.body.data!.todayGoalMinutes,
  );
});

await test("no token and no session is refused", async () => {
  const nobody = await flow.visitor().get("/v1/learning/summary");
  assert.equal(nobody.status, 401, failure(nobody));
});

await flow.close();
