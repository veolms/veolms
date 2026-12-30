/**
 * What an AI app asks and a person confirms: nothing happens before the
 * click, the click runs it once and only if nothing changed since, and a
 * delete can be taken back.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import type {
  AiAction,
  AiActionDetail,
  AiActionsResponse,
} from "@veolms/contracts";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";

const flow = await startFlowApp();
const { admin, connections, connected, close } = await startMcp(flow);
const boss = await connected("confirmboss", "admin");
const other = await connected("confirmother", "admin");

const ask = async (
  action: string,
  input: Record<string, unknown>,
  who = boss,
) => {
  const answer = await who.act("courses_change", action, input);
  assert.equal(answer.status, "waiting_for_confirm", JSON.stringify(answer));
  return answer as { confirmId: string; link: string; summary: string };
};
const click = (id: string, what: string, body: object = {}, who = boss) =>
  who.browser.post<AiAction>(`/v1/ai-actions/${id}/${what}`, body);
const see = (id: string, who = boss) =>
  who.browser.get<AiActionDetail>(`/v1/ai-actions/${id}`);
const codeOf = (answer: { body: unknown }) =>
  (answer.body as { error?: { code?: string } }).error?.code;
const lessonIsThere = async (id: string) =>
  (
    await flow.database
      .selectFrom("course_lessons")
      .select("deleted_at")
      .where("id", "=", id)
      .executeTakeFirstOrThrow()
  ).deleted_at === null;
const statusOf = async (id: string) =>
  (
    await flow.database
      .selectFrom("courses")
      .select("status")
      .where("id", "=", id)
      .executeTakeFirstOrThrow()
  ).status;

await test("asking changes nothing; the person is told once and sees exactly what will happen", async () => {
  const course = await createCourse(flow, { title: "Ask first" });
  const asked = await ask("archive_course", { courseId: course.id });
  assert.equal(await statusOf(course.id), "published");
  assert.ok(asked.link.endsWith(`/confirm/${asked.confirmId}`));

  const list = await boss.browser.get<AiActionsResponse>("/v1/ai-actions");
  assert.ok(list.body.data!.waiting.some((one) => one.id === asked.confirmId));
  const shown = await see(asked.confirmId);
  assert.match(shown.body.data!.summary, /Ask first/u);
  assert.equal(shown.body.data!.changed, false);
  assert.deepEqual(shown.body.data!.changes, [
    { field: "status", before: "published", after: "archived" },
  ]);
  const notices = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("dedupe_key", "=", `ai.confirm_asked:${asked.confirmId}`)
    .execute();
  assert.equal(notices.length, 1);
  assert.equal(
    (notices[0]!.payload as { recipientUserId: string }).recipientUserId,
    boss.userId,
  );

  const done = await click(asked.confirmId, "confirm");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.data!.state, "done");
  assert.equal(await statusOf(course.id), "archived");
  const { json } = await boss.call("check_confirm", {
    confirmId: asked.confirmId,
  });
  assert.match(JSON.stringify(json), /"state":"done"/u);
});

await test("only the person's own browser may look or confirm", async () => {
  const course = await createCourse(flow);
  const { confirmId } = await ask("archive_course", { courseId: course.id });
  const path = `/v1/ai-actions/${confirmId}/confirm`;
  const withKey = await flow
    .visitor()
    .request("POST", path, {}, { authorization: `Bearer ${boss.key}` });
  assert.equal(withKey.status, 401);
  assert.equal((await flow.visitor().post(path)).status, 401);
  assert.equal((await see(confirmId, other)).status, 404);
  for (const what of ["confirm", "cancel", "undo"])
    assert.equal((await click(confirmId, what, {}, other)).status, 404, what);
  assert.equal(await statusOf(course.id), "published");
});

await test("two clicks at once run it once, and a later click is refused", async () => {
  const course = await createCourse(flow);
  const { confirmId } = await ask("archive_course", { courseId: course.id });
  const answers = await Promise.all([
    click(confirmId, "confirm"),
    click(confirmId, "confirm"),
  ]);
  assert.deepEqual(
    answers.map((answer) => answer.status).sort((a, b) => a - b),
    [200, 409],
  );
  const again = await click(confirmId, "confirm");
  assert.equal(again.status, 409);
  assert.equal(codeOf(again), "CONFIRM_DECIDED");
});

await test("a thing that changed after the ask is not touched", async () => {
  const course = await createCourse(flow, { lessons: [{ title: "Timers" }] });
  const lesson = course.lessons[0]!;
  const { confirmId } = await ask("delete_lesson", {
    courseId: course.id,
    lessonIds: [lesson.id],
  });
  const renamed = await admin.patch(
    `/v1/courses/${course.id}/lessons/${lesson.id}`,
    { title: "Timers, explained" },
  );
  assert.equal(renamed.status, 200);
  assert.equal((await see(confirmId)).body.data!.changed, true);
  const answer = await click(confirmId, "confirm");
  assert.equal(answer.status, 409);
  assert.equal(codeOf(answer), "CONFIRM_CHANGED");
  assert.equal(await lessonIsThere(lesson.id), true);
  assert.equal((await see(confirmId)).body.data!.state, "failed");
});

await test("a cancelled or expired request can no longer be confirmed", async () => {
  const course = await createCourse(flow);
  const input = { courseId: course.id };
  const cancelled = await ask("archive_course", input);
  assert.equal(
    (await click(cancelled.confirmId, "cancel")).body.data!.state,
    "cancelled",
  );
  assert.equal((await click(cancelled.confirmId, "confirm")).status, 409);
  const old = await ask("archive_course", input);
  await flow.database
    .updateTable("pending_actions")
    .set({ expires_at: new Date(Date.now() - 1000) })
    .where("id", "=", old.confirmId)
    .execute();
  assert.equal((await click(old.confirmId, "confirm")).status, 409);
  assert.equal((await see(old.confirmId)).body.data!.state, "expired");
  assert.equal(await statusOf(course.id), "published");
});

await test("a delete can be taken back for ten minutes, and not after", async () => {
  const course = await createCourse(flow, {
    lessons: [{ title: "One" }, { title: "Two" }],
  });
  const lessonIds = course.lessons.map((lesson) => lesson.id);
  const remove = async () => {
    const { confirmId } = await ask("delete_lesson", {
      courseId: course.id,
      lessonIds,
    });
    const done = await click(confirmId, "confirm");
    assert.equal(done.body.data!.state, "done", JSON.stringify(done.body));
    assert.ok(done.body.data!.undoUntil);
    for (const id of lessonIds) assert.equal(await lessonIsThere(id), false);
    return confirmId;
  };
  const first = await remove();
  const decidedAt = async (at?: Date) => {
    if (at)
      await flow.database
        .updateTable("pending_actions")
        .set({ decided_at: at })
        .where("id", "=", first)
        .execute();
    const row = await flow.database
      .selectFrom("pending_actions")
      .select("decided_at")
      .where("id", "=", first)
      .executeTakeFirstOrThrow();
    return row.decided_at!.getTime();
  };
  const nineMinutesAgo = await decidedAt(new Date(Date.now() - 9 * 60_000));
  const undone = await click(first, "undo");
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.body.data!.state, "undone");
  // Its own start time: a late undo is not taken for one that was cut off.
  assert.ok((await decidedAt()) > nineMinutesAgo + 60_000);
  for (const id of lessonIds) assert.equal(await lessonIsThere(id), true);
  assert.equal((await click(first, "undo")).status, 409);

  const second = await remove();
  await flow.database
    .updateTable("pending_actions")
    .set({ decided_at: new Date(Date.now() - 11 * 60_000) })
    .where("id", "=", second)
    .execute();
  const late = await click(second, "undo");
  assert.equal(late.status, 409);
  assert.equal(codeOf(late), "UNDO_TOO_LATE");
  assert.equal(await lessonIsThere(lessonIds[0]!), false);
});

await test("a request cut off while it ran is told as failed and never runs again", async () => {
  const course = await createCourse(flow);
  const { confirmId } = await ask("archive_course", { courseId: course.id });
  await flow.database
    .updateTable("pending_actions")
    .set({
      state: "running",
      decided_at: new Date(Date.now() - 11 * 60_000),
    })
    .where("id", "=", confirmId)
    .execute();
  const shown = await see(confirmId);
  assert.equal(shown.body.data!.state, "failed");
  assert.match(shown.body.data!.error!, /cut off/u);
  assert.equal((await click(confirmId, "confirm")).status, 409);
  assert.equal(await statusOf(course.id), "published");
});

await test("a slow action already told as cut off is put right when it ends", async () => {
  const course = await createCourse(flow);
  const { confirmId } = await ask("archive_course", { courseId: course.id });
  let running: ReturnType<typeof click> | undefined;
  // Holding the course makes the action wait in the middle of its run.
  await flow.database.transaction().execute(async (transaction) => {
    await transaction
      .selectFrom("courses")
      .select("id")
      .where("id", "=", course.id)
      .forUpdate()
      .execute();
    running = click(confirmId, "confirm");
    for (let tries = 0; ; tries += 1) {
      const moved = await flow.database
        .updateTable("pending_actions")
        .set({ decided_at: new Date(Date.now() - 11 * 60_000) })
        .where("id", "=", confirmId)
        .where("state", "=", "running")
        .executeTakeFirst();
      if (moved.numUpdatedRows > 0n) break;
      assert.ok(tries < 100, "the action never started");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal((await see(confirmId)).body.data!.state, "failed");
  });
  const done = await running!;
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = await see(confirmId);
  assert.equal(after.body.data!.state, "done");
  assert.equal(after.body.data!.error, null);
  assert.equal(await statusOf(course.id), "archived");
});

await test("why it failed is on our own page; the app hears only that it did", async () => {
  const course = await createCourse(flow);
  const { confirmId } = await ask("archive_course", { courseId: course.id });
  const why = 'The payment provider said: "riya@okbank has no account"';
  await flow.database
    .updateTable("pending_actions")
    .set({
      state: "failed",
      decided_at: new Date(),
      result: JSON.stringify({ error: why }),
    })
    .where("id", "=", confirmId)
    .execute();
  assert.equal((await see(confirmId)).body.data!.error, why);
  const { text } = await boss.call("check_confirm", { confirmId });
  assert.match(text, /"state":"failed"/u);
  assert.match(text, /reason is on the page/u);
  assert.doesNotMatch(text, /okbank|provider/u);
});

await test("a request that asks for proof takes a right code at the click", async () => {
  const course = await createCourse(flow);
  const { confirmId } = await ask("archive_course", { courseId: course.id });
  await flow.database
    .updateTable("pending_actions")
    .set({ proof_asked: true })
    .where("id", "=", confirmId)
    .execute();
  const without = await click(confirmId, "confirm");
  assert.equal(without.status, 400);
  assert.equal(codeOf(without), "PROOF_NEEDED");
  // Of the right shape, so that it is really checked.
  const code = ["00000000", "11111111"].find(
    (one) => !boss.backupCodes.includes(one),
  );
  const wrong = await click(confirmId, "confirm", {
    proof: { kind: "code", code },
  });
  assert.equal(wrong.status, 401, JSON.stringify(wrong.body));
  assert.equal(await statusOf(course.id), "published");
  const right = await click(confirmId, "confirm", {
    proof: { kind: "code", code: boss.backupCodes[0]! },
  });
  assert.equal(right.status, 200, JSON.stringify(right.body));
  assert.equal(await statusOf(course.id), "archived");
});

await test("a request of an app that was disconnected cannot be confirmed", async () => {
  const leaving = await connected("confirmleaving", "admin");
  const course = await createCourse(flow);
  const { confirmId } = await ask(
    "archive_course",
    { courseId: course.id },
    leaving,
  );
  await connections.revoke(leaving.userId, leaving.connectionId);
  assert.equal((await click(confirmId, "confirm", {}, leaving)).status, 409);
  assert.equal(await statusOf(course.id), "published");
});

await test("a person who lost the role cannot confirm what they asked before", async () => {
  const former = await connected("confirmformer", "admin");
  const course = await createCourse(flow);
  const { confirmId } = await ask(
    "archive_course",
    { courseId: course.id },
    former,
  );
  await flow.database
    .deleteFrom("role_assignments")
    .where("user_id", "=", former.userId)
    .execute();
  await flow.database
    .deleteFrom("user_roles")
    .where("user_id", "=", former.userId)
    .execute();
  clearAllCaches();
  const answer = await click(confirmId, "confirm", {}, former);
  assert.ok([401, 403].includes(answer.status), String(answer.status));
  assert.equal(await statusOf(course.id), "published");
});

await test("a learner has nothing here", async () => {
  const { client } = await signedUpLearner(flow, "confirmlearner");
  const list = await client.get<{ waiting: unknown[] }>("/v1/ai-actions");
  if (list.status === 200) assert.deepEqual(list.body.data!.waiting, []);
  else assert.ok([401, 403].includes(list.status), String(list.status));
});

await close();
await flow.close();
