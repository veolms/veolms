/**
 * Signing in from the VS Code extension: the website hands a one-time code
 * to the editor, the editor swaps it for its own token, and that token (not a
 * cookie) is accepted only by the few routes the extension calls. The same
 * token later asks for a one-time link that signs an embedded page in. Neither
 * the token nor an embedded page's login may reach account settings, and both
 * stop when the person is suspended, signed out everywhere, or two-factor
 * rules grow stricter than the login the token came from.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { config } from "../../src/config.ts";
import {
  deleteAllUserSessions,
  revokeOtherUserSessions,
} from "../../src/modules/auth/session/session.repository.ts";
import {
  signedInAdmin,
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
  tokenId: string;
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

/** The one route a token may use today: ask for an embed link. */
function embedCodeAs(editor: FlowClient, token: string) {
  return editor.request<{ code: string }>(
    "POST",
    "/v1/auth/editor/embed-code",
    {},
    bearer(token),
  );
}

/** Whether the token is accepted. */
async function accepted(editor: FlowClient, token: string) {
  const answer = await embedCodeAs(editor, token);
  assert.ok([200, 401].includes(answer.status), String(answer.status));
  return answer.status === 200;
}

function embedUrl(code: string, next: string) {
  return `/v1/auth/editor/embed?code=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}`;
}

const SIGNED_OUT = `${config.WEB_URL}/editor/signed-out?embed=editor`;

/** What a browser sends for a page loaded inside an iframe. */
const IN_FRAME = { "sec-fetch-dest": "iframe" };

/** Opens an embedded page the way the extension does, in a browser of its own. */
async function openEmbed(
  editor: FlowClient,
  token: string,
  next = "/lessons/1?embed=editor",
) {
  const issued = await embedCodeAs(editor, token);
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const page = flow.visitor();
  const response = await page.request(
    "GET",
    embedUrl(issued.body.data!.code, next),
    undefined,
    IN_FRAME,
  );
  return { page, response, code: issued.body.data!.code };
}

function cookiesSet(response: { headers: Record<string, unknown> }) {
  return ([] as unknown[])
    .concat(response.headers["set-cookie"] ?? [])
    .join("\n");
}

await test("a learner opens the editor from the website; the token asks for embed links and nothing else", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const { editor, token, tokenId, user } = await signInEditor(client);
  assert.equal(user.id, userId);
  assert.ok(token.startsWith("veo_ed_"));
  assert.ok(tokenId);
  assert.equal(editor.signedIn, false, "no cookie was given to the editor");

  assert.equal(await accepted(editor, token), true);
  // A cookie has no business asking for an embed link either.
  assert.equal(
    (await client.post("/v1/auth/editor/embed-code", {})).status,
    401,
  );
});

await test("the editor's token is refused on staff, admin and commerce routes", async () => {
  const admin = await signedInAdmin(flow);
  const staff = await signInEditor(admin);
  const learner = await signedUpLearner(flow);
  const course = await createCourse(flow, { pricing: "free" });
  assert.equal((await enrollForFree(learner.client, course)).status, 200);
  const editorLearner = await signInEditor(learner.client);

  for (const { editor, token } of [staff, editorLearner]) {
    for (const [method, path] of [
      ["GET", "/v1/team/roles"],
      ["GET", "/v1/enrollments/courses"],
      ["POST", "/v1/checkout/orders"],
      ["GET", "/v1/auth/me"],
    ] as const) {
      const refused = await editor.request(
        method,
        path,
        method === "POST" ? { items: [] } : undefined,
        bearer(token),
      );
      if (path === "/v1/auth/me") {
        assert.equal(refused.body.data ?? null, null, "no user for a token");
      } else {
        assert.equal(refused.status, 401, `${method} ${path}`);
      }
    }
  }
  assert.ok((await myCourseIds(learner.client)).includes(course.id));
});

await test("when the editor's token was last used is written at most every 15 minutes", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token, tokenId } = await signInEditor(client);
  const lastUsed = async () =>
    (
      await flow.database
        .selectFrom("editor_tokens")
        .select("last_used_at")
        .where("id", "=", tokenId)
        .executeTakeFirstOrThrow()
    ).last_used_at?.getTime() ?? 0;
  const setLastUsed = async (minutesAgo: number) => {
    const at = new Date(Date.now() - minutesAgo * 60_000);
    await flow.database
      .updateTable("editor_tokens")
      .set({ last_used_at: at })
      .where("id", "=", tokenId)
      .execute();
    return at.getTime();
  };
  // The write is not awaited by the request: give it a moment.
  const writtenAfter = async (time: number) => {
    for (let i = 0; i < 40 && (await lastUsed()) <= time; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return (await lastUsed()) > time;
  };

  assert.equal(await accepted(editor, token), true);
  assert.ok(await writtenAfter(0), "the first use is written");

  const recent = await setLastUsed(5);
  assert.equal(await accepted(editor, token), true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await lastUsed(), recent, "five minutes old: left alone");

  const old = await setLastUsed(16);
  assert.equal(await accepted(editor, token), true);
  assert.ok(await writtenAfter(old), "sixteen minutes old: written again");
});

await test("a handoff code works once: a second exchange, or a made-up code, is refused", async () => {
  const { client } = await signedUpLearner(flow);
  const handoff = await client.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  const code = handoff.body.data!.code;
  const editor = flow.visitor();

  assert.equal(
    (await editor.post("/v1/auth/editor/exchange", { code })).status,
    200,
  );
  const second = await editor.post("/v1/auth/editor/exchange", { code });
  assert.equal(second.status, 401);
  assert.equal(second.body.data, undefined, "no token on a used code");
  assert.equal(
    (await editor.post("/v1/auth/editor/exchange", { code: "not-a-real-code" }))
      .status,
    401,
  );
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

await test("an embed code cannot be swapped for a token, and a handoff code cannot sign a page in", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);

  const embed = await embedCodeAs(editor, token);
  const tokensBefore = await flow.database
    .selectFrom("editor_tokens")
    .select("id")
    .execute();
  const exchanged = await flow
    .visitor()
    .post("/v1/auth/editor/exchange", { code: embed.body.data!.code });
  assert.equal(exchanged.status, 401);
  assert.equal(exchanged.body.data, undefined);
  assert.equal(
    (await flow.database.selectFrom("editor_tokens").select("id").execute())
      .length,
    tokensBefore.length,
    "no new token",
  );

  const handoff = await client.post<{ code: string }>(
    "/v1/auth/editor/handoff",
  );
  const page = flow.visitor();
  const opened = await page.request(
    "GET",
    embedUrl(handoff.body.data!.code, "/lessons/1"),
    undefined,
    IN_FRAME,
  );
  assert.equal(opened.status, 302);
  assert.equal(opened.headers.location, SIGNED_OUT);
  assert.equal(page.signedIn, false);
  assert.equal(cookiesSet(opened), "");
});

await test("a token the learner signs out is refused at once, and so is its embedded page", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token, tokenId } = await signInEditor(client);
  const { page, response } = await openEmbed(editor, token);
  assert.equal(response.status, 302);
  assert.ok(await page.whoAmI(), "the embedded page is signed in");
  assert.equal(await accepted(editor, token), true);

  assert.equal(
    (await client.delete(`/v1/auth/editor/tokens/${tokenId}`)).status,
    200,
  );
  assert.equal(await accepted(editor, token), false);
  assert.equal(await page.whoAmI(), null, "its embedded page is signed out");
});

await test("a token can sign itself out, but cannot sign out another learner's token", async () => {
  const mine = await signedUpLearner(flow);
  const other = await signedUpLearner(flow);
  const first = await signInEditor(mine.client);
  const second = await signInEditor(other.client);

  await first.editor.request(
    "DELETE",
    `/v1/auth/editor/tokens/${second.tokenId}`,
    undefined,
    bearer(first.token),
  );
  assert.equal(await accepted(second.editor, second.token), true);

  const own = await first.editor.request(
    "DELETE",
    `/v1/auth/editor/tokens/${first.tokenId}`,
    undefined,
    bearer(first.token),
  );
  assert.equal(own.status, 200);
  assert.equal(await accepted(first.editor, first.token), false);
});

await test("a token stops working 90 days after it was made", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token, tokenId } = await signInEditor(client);
  const row = await flow.database
    .selectFrom("editor_tokens")
    .select(["created_at", "expires_at"])
    .where("id", "=", tokenId)
    .executeTakeFirstOrThrow();
  const days =
    (row.expires_at.getTime() - row.created_at.getTime()) / 86_400_000;
  assert.ok(Math.abs(days - 90) < 0.01, `lasts ${days} days`);

  const { page } = await openEmbed(editor, token);
  await flow.database
    .updateTable("editor_tokens")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("id", "=", tokenId)
    .execute();
  assert.equal(await accepted(editor, token), false);
  const expired = await flow
    .visitor()
    .request("GET", embedUrl("whatever", "/lessons/1"), undefined, IN_FRAME);
  assert.equal(expired.headers.location, SIGNED_OUT);
  void page;
});

await test("an expired token cannot start an embedded page", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token, tokenId } = await signInEditor(client);
  const issued = await embedCodeAs(editor, token);
  await flow.database
    .updateTable("editor_tokens")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("id", "=", tokenId)
    .execute();
  const page = flow.visitor();
  const opened = await page.request(
    "GET",
    embedUrl(issued.body.data!.code, "/lessons/1"),
    undefined,
    IN_FRAME,
  );
  assert.equal(opened.headers.location, SIGNED_OUT);
  assert.equal(page.signedIn, false);
});

await test("the editor's token cannot mint more tokens or reach sign-in settings", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);

  for (const [method, path, body] of [
    ["POST", "/v1/auth/editor/handoff", {}],
    ["POST", "/v1/auth/totp/setup", {}],
    ["POST", "/v1/auth/me/contact-changes", { channel: "email" }],
    ["GET", "/v1/auth/sessions", undefined],
  ] as const) {
    const refused = await editor.request(method, path, body, bearer(token));
    assert.equal(refused.status, 401, `${method} ${path}`);
    assert.equal(refused.body.data, undefined);
  }
});

await test("an embedded page's login cannot mint tokens or reach sign-in settings, but learner pages work", async () => {
  const { client } = await signedUpLearner(flow);
  const course = await createCourse(flow, { pricing: "free" });
  await enrollForFree(client, course);
  const { editor, token } = await signInEditor(client);
  const { page, response } = await openEmbed(editor, token);
  assert.equal(response.status, 302);

  assert.equal((await page.get("/v1/enrollments/courses")).status, 200);
  for (const [method, path, body] of [
    ["POST", "/v1/auth/editor/handoff", {}],
    ["POST", "/v1/auth/totp/setup", {}],
    ["POST", "/v1/auth/me/contact-changes", { channel: "email" }],
    ["GET", "/v1/auth/sessions", undefined],
  ] as const) {
    const refused = await page.request(method, path, body);
    assert.equal(refused.status, 401, `${method} ${path}`);
    assert.equal(refused.body.data, undefined);
  }
});

await test("an embedded page is signed in by a one-time link, with a cookie made for embedding", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);

  const { page, response, code } = await openEmbed(editor, token);
  assert.equal(response.status, 302);
  assert.equal(
    response.headers.location,
    `${config.WEB_URL}/lessons/1?embed=editor`,
  );
  const cookies = cookiesSet(response);
  assert.match(cookies, /veolms-session=/);
  assert.match(cookies, /SameSite=None/i);
  assert.match(cookies, /Secure/);
  assert.match(cookies, /Partitioned/i);
  assert.equal(await page.whoAmI(), userId, "the page is signed in");

  const again = flow.visitor();
  const reused = await again.request(
    "GET",
    embedUrl(code, "/"),
    undefined,
    IN_FRAME,
  );
  assert.equal(reused.status, 302);
  assert.equal(reused.headers.location, SIGNED_OUT, "a used link");
  assert.equal(cookiesSet(reused), "", "a used link sets no cookie");
  assert.equal(again.signedIn, false);
});

await test("an embed link with a bad code sends the frame to the signed-out page and signs nobody in", async () => {
  const page = flow.visitor();
  const refused = await page.request(
    "GET",
    embedUrl("nope", "/lessons/1"),
    undefined,
    IN_FRAME,
  );
  assert.equal(refused.status, 302);
  assert.equal(refused.headers.location, SIGNED_OUT);
  assert.equal(page.signedIn, false);
  assert.equal(cookiesSet(refused), "");
});

await test("an embed link that ran out sends the frame to the signed-out page", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);
  const issued = await embedCodeAs(editor, token);
  await flow.database
    .updateTable("editor_embed_codes")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("purpose", "=", "embed")
    .where("used_at", "is", null)
    .execute();
  const page = flow.visitor();
  const refused = await page.request(
    "GET",
    embedUrl(issued.body.data!.code, "/x"),
    undefined,
    IN_FRAME,
  );
  assert.equal(refused.status, 302);
  assert.equal(refused.headers.location, SIGNED_OUT);
  assert.equal(page.signedIn, false);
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
    const issued = await embedCodeAs(editor, token);
    const page = flow.visitor();
    const refused = await page.get(embedUrl(issued.body.data!.code, next));
    assert.equal(refused.status, 400, `next=${JSON.stringify(next)}`);
    assert.equal(page.signedIn, false, `no cookie for ${JSON.stringify(next)}`);
    assert.equal(cookiesSet(refused), "");
  }
});

await test("a dot-segment path that becomes //host is refused before the code is used", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);
  const issued = await embedCodeAs(editor, token);
  const code = issued.body.data!.code;

  for (const next of ["/.//evil.example/x", "/a/..//evil.example/x"]) {
    const page = flow.visitor();
    const refused = await page.get(embedUrl(code, next));
    assert.equal(refused.status, 400, `next=${JSON.stringify(next)}`);
    assert.equal(page.signedIn, false, `no cookie for ${JSON.stringify(next)}`);
    assert.equal(cookiesSet(refused), "");
  }

  // The refusals did not use the code up.
  const page = flow.visitor();
  const opened = await page.request(
    "GET",
    embedUrl(code, "/courses"),
    undefined,
    IN_FRAME,
  );
  assert.equal(opened.status, 302);
  assert.equal(page.signedIn, true);
});

/** Makes the learner a TA of someone else, as an admin's "make TA" does. */
async function makeTa(userId: string, mainUserId: string) {
  await flow.database
    .insertInto("ta_accounts")
    .values({ user_id: userId, main_user_id: mainUserId, status: "active" })
    .execute();
}

await test("a suspended TA's token and embedded page stop, and stay stopped when resumed", async () => {
  const admin = await signedInAdmin(flow);
  const main = await signedUpLearner(flow);
  const ta = await signedUpLearner(flow);
  await makeTa(ta.userId, main.userId);
  const { editor, token } = await signInEditor(ta.client);
  const { page } = await openEmbed(editor, token);
  assert.equal(await page.whoAmI(), ta.userId);
  assert.equal(await accepted(editor, token), true);

  // The TA is suspended behind the API's back: only the sign-in rules stop it.
  await flow.database
    .updateTable("ta_accounts")
    .set({ status: "suspended" })
    .where("user_id", "=", ta.userId)
    .execute();
  assert.equal(await accepted(editor, token), false, "token refused");
  const issued = await flow.database
    .selectFrom("editor_tokens")
    .select("id")
    .where("user_id", "=", ta.userId)
    .executeTakeFirstOrThrow();
  assert.ok(issued.id);
  const second = flow.visitor();
  const code = await (async () => {
    // an embed code made before the suspension
    await flow.database
      .updateTable("ta_accounts")
      .set({ status: "active" })
      .where("user_id", "=", ta.userId)
      .execute();
    const made = await embedCodeAs(editor, token);
    await flow.database
      .updateTable("ta_accounts")
      .set({ status: "suspended" })
      .where("user_id", "=", ta.userId)
      .execute();
    return made.body.data!.code;
  })();
  const refused = await second.request(
    "GET",
    embedUrl(code, "/lessons/1"),
    undefined,
    IN_FRAME,
  );
  assert.equal(refused.headers.location, SIGNED_OUT);
  assert.equal(second.signedIn, false);

  // Suspending through the admin signs the person out everywhere: the token
  // does not come back when the TA is resumed.
  await flow.database
    .updateTable("ta_accounts")
    .set({ status: "active" })
    .where("user_id", "=", ta.userId)
    .execute();
  const fresh = await signInEditor(ta.client).catch(() => null);
  void fresh;
  const suspended = await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
    status: "suspended",
  });
  assert.equal(suspended.status, 200, JSON.stringify(suspended.body));
  const resumed = await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
    status: "active",
  });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  assert.equal(await accepted(editor, token), false, "still signed out");
});

await test("signing out everywhere signs the editor out too", async () => {
  const admin = await signedInAdmin(flow);
  const main = await signedUpLearner(flow);
  const ta = await signedUpLearner(flow);
  await makeTa(ta.userId, main.userId);
  const { editor, token } = await signInEditor(ta.client);
  assert.equal(await accepted(editor, token), true);

  assert.equal(
    (
      await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
        status: "suspended",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
        status: "active",
      })
    ).status,
    200,
  );
  assert.equal(await accepted(editor, token), false);
  const row = await flow.database
    .selectFrom("editor_tokens")
    .select("revoked_at")
    .where("user_id", "=", ta.userId)
    .executeTakeFirstOrThrow();
  assert.ok(row.revoked_at, "the token itself is revoked");
});

await test("a token made before two-factor was needed is signed out when it becomes needed", async () => {
  const admin = await signedInAdmin(flow);
  const learner = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(learner.client);
  const embed = await embedCodeAs(editor, token);
  assert.equal(embed.status, 200);

  // The learner joins the team; staff two-factor is on, as in production.
  const made = await admin.put(`/v1/team/members/${learner.userId}/roles`, {
    roleIds: [SYSTEM_ROLES.instructor.id],
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  Object.assign(config, { SKIP_ADMIN_MFA: false });
  clearAllCaches();
  try {
    assert.equal(await accepted(editor, token), false, "bearer refused");
    const page = flow.visitor();
    const opened = await page.request(
      "GET",
      embedUrl(embed.body.data!.code, "/lessons/1"),
      undefined,
      IN_FRAME,
    );
    assert.equal(opened.headers.location, SIGNED_OUT, "no embedded login");
    assert.equal(page.signedIn, false);
  } finally {
    Object.assign(config, { SKIP_ADMIN_MFA: true });
    clearAllCaches();
  }
});

/** A learner's embedded page: signed in by an embed link, as the editor does. */
async function embeddedPageOf(browser: FlowClient) {
  const { editor, token, tokenId } = await signInEditor(browser);
  const { page, response } = await openEmbed(editor, token);
  assert.equal(response.status, 302);
  return { editor, token, tokenId, page };
}

await test("an embedded page starts, answers and submits a quiz like the browser does", async () => {
  const admin = await signedInAdmin(flow);
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { client } = await signedUpLearner(flow, "embedquiz");
  assert.equal((await enrollForFree(client, course)).status, 200);

  const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Embedded quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const published = await admin.post<{
    versions: { id: string; publishedAt: string | null }[];
  }>(`/v1/quizzes/${created.body.data!.id}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const versionId = published.body.data!.versions.find(
    (v) => v.publishedAt,
  )!.id;
  const attached = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: versionId, feedbackMode: "after_submit" },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));

  const { page } = await embeddedPageOf(client);
  const mine = await page.get("/v1/me/quizzes");
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  const started = await page.post<{
    id: string;
    questions: { id: string; options: { id: string; text: string }[] }[];
  }>(`/v1/quiz-assignments/${attached.body.data!.id}/attempts`, {});
  assert.ok([200, 201].includes(started.status), JSON.stringify(started.body));
  const attempt = started.body.data!;
  const question = attempt.questions[0]!;
  const saved = await page.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: question.id,
        responseValue: {
          selectedOptionIds: [
            question.options.find((option) => option.text === "4")!.id,
          ],
        },
      },
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const submitted = await page.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(
    (await page.get(`/v1/quiz-attempts/${attempt.id}/result`)).status,
    200,
  );
});

await test("an embedded page is still refused handoff, contact changes, two-factor and the sign-in list", async () => {
  const { client } = await signedUpLearner(flow);
  const { page } = await embeddedPageOf(client);
  for (const [method, path, body] of [
    ["POST", "/v1/auth/editor/handoff", {}],
    ["POST", "/v1/auth/me/contact-changes", { channel: "email" }],
    ["POST", "/v1/auth/totp/setup", {}],
    ["GET", "/v1/auth/sessions", undefined],
    ["POST", "/v1/auth/sessions/revoke-all", {}],
    ["POST", "/v1/auth/me/phone/otp/send", { phoneNo: "+919876543210" }],
    ["POST", "/v1/auth/me/email/otp/send", {}],
    ["POST", "/v1/auth/me/email/otp/verify", { code: "123456" }],
  ] as const) {
    const refused = await page.request(method, path, body);
    assert.equal(refused.status, 401, `${method} ${path}`);
  }
});

await test("a second embedded page of the same token signs the first one out", async () => {
  const { client } = await signedUpLearner(flow);
  const { editor, token, tokenId, page: first } = await embeddedPageOf(client);
  assert.ok(await first.whoAmI());

  const { page: second } = await openEmbed(editor, token);
  assert.ok(await second.whoAmI(), "the new one is signed in");
  assert.equal(await first.whoAmI(), null, "the old one is signed out");
  const live = await flow.database
    .selectFrom("sessions")
    .select("id")
    .where("editor_token_id", "=", tokenId)
    .where("revoked_at", "is", null)
    .execute();
  assert.equal(live.length, 1, "one live embedded login per token");
});

await test("handing a student's sign-in to the editor counts as a device, and the device used longest ago makes way", async () => {
  const admin = await signedInAdmin(flow);
  assert.equal(
    (
      await admin.patch("/v1/platform/settings", {
        security: { maxDevicesPerStudent: 2 },
      })
    ).status,
    200,
  );
  try {
    const { client: phone, learner, userId } = await signedUpLearner(flow);
    const laptop = flow.visitor();
    assert.equal((await laptop.signIn(learner.email)).status, 200);
    // The phone is in use; the laptop was used longest ago.
    await flow.database
      .updateTable("sessions")
      .set({ last_used_at: new Date(Date.now() + 60_000) })
      .where("user_id", "=", userId)
      .where(
        "id",
        "=",
        (
          await flow.database
            .selectFrom("sessions")
            .select("id")
            .where("user_id", "=", userId)
            .orderBy("created_at")
            .executeTakeFirstOrThrow()
        ).id,
      )
      .execute();

    const { editor, token, tokenId } = await signInEditor(phone);
    assert.equal(await laptop.whoAmI(), null, "the laptop made way");
    assert.equal(await phone.whoAmI(), userId);
    assert.equal(await accepted(editor, token), true);

    // An embedded page is not another device.
    const { page } = await openEmbed(editor, token);
    assert.equal(await page.whoAmI(), userId);
    assert.equal(await phone.whoAmI(), userId);

    // A new browser sign-in: the editor (used after the laptop, before the
    // phone's later use) is now the one used longest ago, and goes with its page.
    await flow.database
      .updateTable("editor_tokens")
      .set({ last_used_at: new Date(Date.now() - 3_600_000) })
      .where("id", "=", tokenId)
      .execute();
    const tablet = flow.visitor();
    assert.equal((await tablet.signIn(learner.email)).status, 200);
    assert.equal(await accepted(editor, token), false, "the token made way");
    assert.equal(await page.whoAmI(), null, "and so did its embedded page");
    assert.equal(await phone.whoAmI(), userId);
    assert.equal(await tablet.whoAmI(), userId);
  } finally {
    assert.equal(
      (
        await admin.patch("/v1/platform/settings", {
          security: { maxDevicesPerStudent: null },
        })
      ).status,
      200,
    );
  }
});

await test("an embed link opened as a page instead of in a frame signs nobody in and keeps its code", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);
  const issued = await embedCodeAs(editor, token);
  const url = embedUrl(issued.body.data!.code, "/lessons/1?embed=editor");

  // A link someone else sent: the browser asks for a top-level page.
  const notFrames: Record<string, string>[] = [
    {},
    { "sec-fetch-dest": "document" },
    { "sec-fetch-dest": "empty" },
  ];
  for (const headers of notFrames) {
    const victim = flow.visitor();
    const refused = await victim.request("GET", url, undefined, headers);
    assert.equal(refused.status, 302, JSON.stringify(headers));
    assert.equal(refused.headers.location, SIGNED_OUT);
    assert.equal(
      cookiesSet(refused),
      "",
      "no cookie for a page that is no frame",
    );
    assert.equal(victim.signedIn, false);
  }

  // The code was not used up: the editor's frame still opens with it.
  const frame = flow.visitor();
  const opened = await frame.request("GET", url, undefined, IN_FRAME);
  assert.equal(opened.status, 302);
  assert.equal(
    opened.headers.location,
    `${config.WEB_URL}/lessons/1?embed=editor`,
  );
  assert.equal(await frame.whoAmI(), userId);
});

await test("signing out inside the editor's page also clears the cookie made for embedding", async () => {
  const { client } = await signedUpLearner(flow);
  const { page } = await embeddedPageOf(client);
  const out = await page.post("/v1/auth/logout");
  assert.equal(out.status, 200);
  const cleared = ([] as unknown[])
    .concat(out.headers["set-cookie"] ?? [])
    .map(String)
    .filter((line) => line.startsWith("veolms-session="));
  assert.ok(
    cleared.some((line) => !/partitioned/i.test(line)),
    "the usual cookie is cleared",
  );
  const partitioned = cleared.filter((line) => /partitioned/i.test(line));
  assert.equal(partitioned.length, 1, "the embedded cookie is cleared");
  assert.match(partitioned[0]!, /Max-Age=0/i);
  assert.match(partitioned[0]!, /SameSite=None/i);
  assert.match(partitioned[0]!, /Secure/);
});

/** Opens the learner's active sessions, as the sign-out-others screen does. */
async function signOutOtherDevices(client: FlowClient, email: string) {
  assert.equal(
    (await client.post("/v1/auth/sessions/verification/send")).status,
    200,
  );
  const verified = await client.post("/v1/auth/sessions/verification/verify", {
    code: flow.email.lastCodeFor(email),
  });
  assert.equal(verified.status, 200);
  const revoked = await client.post("/v1/auth/sessions/revoke-all");
  assert.equal(revoked.status, 200);
}

await test("signing out of every other device signs the editor and its embedded page out too", async () => {
  const { client: phone, learner } = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(phone);
  const { page } = await openEmbed(editor, token);
  assert.equal(await accepted(editor, token), true);
  assert.ok(await page.whoAmI());

  await signOutOtherDevices(phone, learner.email);

  assert.equal(await accepted(editor, token), false, "the token is refused");
  assert.equal(await page.whoAmI(), null, "so is its embedded page");
  assert.notEqual(await phone.whoAmI(), null, "this device stays");
});

await test("the other ways of signing a person out of other devices end the editor's token too", async () => {
  // Contact change, two-factor enrolment and the mfa-reset command all go
  // through these two repository calls.
  const { client, userId } = await signedUpLearner(flow);
  const first = await signInEditor(client);
  const sessionId = (
    await flow.database
      .selectFrom("sessions")
      .select("id")
      .where("user_id", "=", userId)
      .where("editor_token_id", "is", null)
      .executeTakeFirstOrThrow()
  ).id;
  await revokeOtherUserSessions(flow.database, userId, sessionId);
  assert.equal(await accepted(first.editor, first.token), false, "others");
  assert.notEqual(await client.whoAmI(), null, "the kept session stays");

  const second = await signInEditor(client);
  assert.equal(await accepted(second.editor, second.token), true);
  await deleteAllUserSessions(flow.database, userId);
  assert.equal(await accepted(second.editor, second.token), false, "all");
});

await test("a new embed or handoff code clears that person's expired codes", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const other = await signedUpLearner(flow);
  const { editor, token } = await signInEditor(client);
  await signInEditor(other.client);
  const codesOf = (id: string) =>
    flow.database
      .selectFrom("editor_embed_codes")
      .select("expires_at")
      .where("user_id", "=", id)
      .execute();
  const expireAll = (id: string) =>
    flow.database
      .updateTable("editor_embed_codes")
      .set({ expires_at: new Date(Date.now() - 1_000) })
      .where("user_id", "=", id)
      .execute();

  await expireAll(userId);
  await expireAll(other.userId);
  assert.ok((await codesOf(userId)).length >= 1);
  await embedCodeAs(editor, token);
  const left = await codesOf(userId);
  assert.equal(left.length, 1, "only the new code is left");
  assert.ok(left[0]!.expires_at.getTime() > Date.now());
  assert.ok(
    (await codesOf(other.userId)).length >= 1,
    "others are not touched",
  );

  await expireAll(userId);
  assert.equal((await client.post("/v1/auth/editor/handoff")).status, 200);
  assert.equal((await codesOf(userId)).length, 1, "a handoff code clears too");
});

await flow.close();
