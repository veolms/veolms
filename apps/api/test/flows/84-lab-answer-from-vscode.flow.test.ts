/**
 * The lab answer route takes the VS Code extension's token as well as the
 * website's session: refused while locked, given after the set failed
 * attempts and marked seen like the website, a locked lesson still refused,
 * and no sign-in refused.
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

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const WRONG_CODE = "function sum(a, b) {\n  return 0;\n}\n";

interface Answer {
  files: { path: string; content: string }[];
  state: { solutionViewed: boolean };
}

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

/** A lab (default answer rule: after 3 failed attempts) and a learner with an editor token. */
async function setup(pricing: "free" | "paid", label: string) {
  const course = await createCourse(flow, { pricing });
  const lab = await createLab(flow, admin, course, course.lessons[1]!.id);
  const { client } = await signedUpLearner(flow, label);
  if (pricing === "free") {
    assert.equal((await enrollForFree(client, course)).status, 200);
  }
  const { editor, token } = await editorTokenFor(flow, client);
  const path = `/v1/coding-assignments/${lab.assignmentId}/solution`;
  return {
    client,
    lab,
    withToken: () => editor.request<Answer>("POST", path, {}, bearer(token)),
    withSession: () => client.post<Answer>(path, {}),
    /** One failing attempt, sealed the way the extension sends it. */
    failOnce: async () => {
      const opened = await client.get<{
        exercise: {
          versionId: string;
          suiteHash: string;
          tests: { cases: { id: string }[] };
        };
      }>(`/v1/coding-assignments/${lab.assignmentId}`);
      assert.equal(opened.status, 200, failure(opened));
      const { versionId, suiteHash, tests } = opened.body.data!.exercise;
      const key = await editor.request<{ kid: string; publicKey: string }>(
        "GET",
        "/v1/coding-attempts/sealing-key",
        undefined,
        bearer(token),
      );
      assert.equal(key.status, 200, failure(key));
      const envelope = sealAttempt(
        {
          attemptId: crypto.randomUUID(),
          assignmentId: lab.assignmentId,
          versionId,
          suiteHash,
          files: [{ path: "index.js", content: WRONG_CODE }],
          results: tests.cases.map((item) => ({ id: item.id, passed: false })),
          durationMs: 12,
          madeAt: new Date().toISOString(),
          nodeVersion: process.version,
        },
        key.body.data!,
      );
      const sent = await editor.request(
        "POST",
        `/v1/coding-assignments/${lab.assignmentId}/attempts`,
        { envelope },
        bearer(token),
      );
      assert.equal(sent.status, 200, failure(sent));
    },
  };
}

await test("the extension's token is refused the answer while it is locked", async () => {
  const s = await setup("free", "answerlocked");
  const answer = await s.withToken();
  assert.equal(answer.status, 403, failure(answer));
  assert.equal(
    (answer.body as { error?: { code?: string } }).error?.code,
    "CODING_SOLUTION_LOCKED",
  );
});

await test("after three failed attempts from VS Code the token gets the answer, and the website sees it as seen", async () => {
  const s = await setup("free", "answeropen");
  for (let i = 0; i < 3; i += 1) await s.failOnce();
  const answer = await s.withToken();
  assert.equal(answer.status, 200, failure(answer));
  assert.ok(answer.body.data!.files.length > 0);
  assert.equal(answer.body.data!.state.solutionViewed, true);
  const onWebsite = await s.client.get<{ state: { solutionViewed: boolean } }>(
    `/v1/coding-assignments/${s.lab.assignmentId}`,
  );
  assert.equal(onWebsite.status, 200, failure(onWebsite));
  assert.equal(onWebsite.body.data!.state.solutionViewed, true);
});

await test("a locked lesson's answer is still refused with the token", async () => {
  const s = await setup("paid", "answerpaid");
  const withSession = await s.withSession();
  assert.ok(
    withSession.status === 402 || withSession.status === 403,
    failure(withSession),
  );
  const withToken = await s.withToken();
  assert.equal(withToken.status, withSession.status, failure(withToken));
});

await test("no token and no session is refused", async () => {
  const s = await setup("free", "answernobody");
  const nobody = await flow
    .visitor()
    .post(`/v1/coding-assignments/${s.lab.assignmentId}/solution`, {});
  assert.equal(nobody.status, 401, failure(nobody));
});

await flow.close();
