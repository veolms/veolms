/**
 * Signing in from the VS Code extension: the website hands a one-time code
 * to the editor, the editor swaps it for its own token, and that token (not a
 * cookie) opens the learner's data. The same token later asks for a one-time
 * link that signs an embedded page in. The token must never reach the account
 * settings that only a signed-in browser may change.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  myCourseIds,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();

interface Exchanged {
  token: string;
  user: { id: string; name: string };
}

/** The website's "open in VS Code" step, then the editor's exchange. */
async function signInEditor(browser: FlowClient) {
  const handoff = await browser.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  assert.equal(handoff.status, 200, JSON.stringify(handoff.body));
  const editor = flow.visitor();
  const exchanged = await editor.post<Exchanged>("/v1/auth/editor/exchange", {
    code: handoff.body.data!.code,
  });
  assert.equal(exchanged.status, 200, JSON.stringify(exchanged.body));
  return { editor, ...exchanged.body.data! };
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

function asEditor(editor: FlowClient, token: string, path: string) {
  return editor.request("GET", path, undefined, bearer(token));
}

function embedUrl(code: string, next: string) {
  return `/v1/auth/editor/embed?code=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}`;
}

await test("a learner opens the editor from the website and the editor then sees their courses", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const course = await createCourse(flow, { pricing: "free" });
  assert.equal((await enrollForFree(client, course)).status, 200);

  const { editor, token, user } = await signInEditor(client);
  assert.equal(user.id, userId);
  assert.ok(token.startsWith("veo_ed_"));

  const mine = await editor.request<{ courses: { courseId: string }[] }>(
    "GET",
    "/v1/enrollments/courses",
    undefined,
    bearer(token),
  );
  assert.equal(mine.status, 200);
  assert.deepEqual(
    mine.body.data!.courses.map((entry) => entry.courseId),
    await myCourseIds(client),
  );
  assert.ok(
    mine.body.data!.courses.some((entry) => entry.courseId === course.id),
  );
  assert.equal(editor.signedIn, false, "no cookie was given to the editor");
});

await test("a handoff code works once: a second exchange, or a made-up code, is refused", async () => {
  const { client } = await signedUpLearner(flow);
  const handoff = await client.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  const code = handoff.body.data!.code;
  const editor = flow.visitor();

  const first = await editor.post("/v1/auth/editor/exchange", { code });
  assert.equal(first.status, 200);
  const second = await editor.post("/v1/auth/editor/exchange", { code });
  assert.equal(second.status, 401);
  assert.equal(second.body.data, undefined, "no token on a used code");

  const unknown = await editor.post("/v1/auth/editor/exchange", {
    code: "not-a-real-code",
  });
  assert.equal(unknown.status, 401);
});

await test("a handoff code that ran out is refused", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const handoff = await client.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  await flow.database
    .updateTable("editor_embed_codes")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("user_id", "=", userId)
    .execute();

  const exchanged = await flow
    .visitor()
    .post("/v1/auth/editor/exchange", { code: handoff.body.data!.code });
  assert.equal(exchanged.status, 401);
});

await test("a token the learner signs out is refused at once", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);
  const tokenId = (
    await flow.database
      .selectFrom("editor_tokens")
      .select("id")
      .orderBy("created_at", "desc")
      .where("user_id", "=", (await client.whoAmI())!)
      .executeTakeFirstOrThrow()
  ).id;

  assert.equal(
    (await asEditor(editor, token, "/v1/enrollments/courses")).status,
    200,
  );
  assert.equal(
    (await client.delete(`/v1/auth/editor/tokens/${tokenId}`)).status,
    200,
  );
  assert.equal(
    (await asEditor(editor, token, "/v1/enrollments/courses")).status,
    401,
  );
});

await test("a token can sign itself out, but cannot sign out another learner's token", async () => {
  const mine = await signedUpLearner(flow);
  const other = await signedUpLearner(flow);
  const first = await signInEditor(mine.client);
  const second = await signInEditor(other.client);
  const secondId = (
    await flow.database
      .selectFrom("editor_tokens")
      .select("id")
      .where("user_id", "=", other.userId)
      .executeTakeFirstOrThrow()
  ).id;

  await first.editor.request(
    "DELETE",
    `/v1/auth/editor/tokens/${secondId}`,
    undefined,
    bearer(first.token),
  );
  assert.equal(
    (await asEditor(second.editor, second.token, "/v1/enrollments/courses"))
      .status,
    200,
    "the other learner's token still works",
  );

  const firstId = (
    await flow.database
      .selectFrom("editor_tokens")
      .select("id")
      .where("user_id", "=", mine.userId)
      .executeTakeFirstOrThrow()
  ).id;
  const own = await first.editor.request(
    "DELETE",
    `/v1/auth/editor/tokens/${firstId}`,
    undefined,
    bearer(first.token),
  );
  assert.equal(own.status, 200);
  assert.equal(
    (await asEditor(first.editor, first.token, "/v1/enrollments/courses"))
      .status,
    401,
  );
});

await test("the editor's token cannot mint more tokens or reach sign-in settings", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);

  const handoff = await editor.request(
    "POST",
    "/v1/auth/editor/handoff",
    {},
    bearer(token),
  );
  assert.ok([401, 403].includes(handoff.status), `handoff: ${handoff.status}`);
  assert.equal(handoff.body.data, undefined);

  for (const [method, path] of [
    ["POST", "/v1/auth/totp/setup"],
    ["POST", "/v1/auth/me/contact-changes"],
    ["GET", "/v1/auth/sessions"],
  ] as const) {
    const refused = await editor.request(
      method,
      path,
      method === "POST" ? { channel: "email" } : undefined,
      bearer(token),
    );
    assert.equal(refused.status, 401, `${method} ${path}`);
  }
});

await test("an embedded page is signed in by a one-time link, with a cookie made for embedding", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);

  const issued = await editor.request<{ code: string }>(
    "POST",
    "/v1/auth/editor/embed-code",
    {},
    bearer(token),
  );
  assert.equal(issued.status, 200);
  const code = issued.body.data!.code;

  const page = flow.visitor();
  const opened = await page.get(embedUrl(code, "/lessons/1?embed=editor"));
  assert.equal(opened.status, 302);
  const location = String(opened.headers.location);
  assert.ok(location.endsWith("/lessons/1?embed=editor"), location);
  const setCookie = String(
    ([] as unknown[]).concat(opened.headers["set-cookie"]).join("\n"),
  );
  assert.match(setCookie, /veolms-session=/);
  assert.match(setCookie, /SameSite=None/i);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /Partitioned/i);
  assert.equal(await page.whoAmI(), userId, "the page is signed in");

  const again = await flow.visitor().get(embedUrl(code, "/"));
  assert.notEqual(again.status, 400);
  assert.equal(
    String(again.headers["set-cookie"] ?? ""),
    "",
    "a used link sets no cookie",
  );
});

await test("an embed link with a bad code signs nobody in and does not show a blank page", async () => {
  const page = flow.visitor();
  const refused = await page.get(embedUrl("nope", "/lessons/1"));
  assert.ok([302, 401].includes(refused.status), String(refused.status));
  assert.equal(page.signedIn, false);
  assert.equal(String(refused.headers["set-cookie"] ?? ""), "");
  assert.ok(
    refused.status === 302 || String(refused.body.raw ?? "").length > 0,
    "it redirects or says something",
  );
});

await test("an embed link only goes to a page on this website", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);

  for (const next of [
    "https://evil.example/steal",
    "//evil.example/steal",
    "/\\evil.example/steal",
    "/\t/evil.example/steal",
    "evil.example",
    "javascript:alert(1)",
    "",
  ]) {
    const issued = await editor.request<{ code: string }>(
      "POST",
      "/v1/auth/editor/embed-code",
      {},
      bearer(token),
    );
    const page = flow.visitor();
    const refused = await page.get(embedUrl(issued.body.data!.code, next));
    assert.equal(refused.status, 400, `next=${JSON.stringify(next)}`);
    assert.equal(page.signedIn, false, `no cookie for ${JSON.stringify(next)}`);
    assert.equal(String(refused.headers["set-cookie"] ?? ""), "");
  }
});

await flow.close();
