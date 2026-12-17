/**
 * Adding and removing people in a team group: the owner adds someone and
 * they see the group, the owner removes someone and it leaves their chats,
 * and a plain member is refused for both.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const member = await signedUpLearner(flow, "peoplemember");
const newcomer = await signedUpLearner(flow, "peoplenewcomer");

const created = await admin.post("/v1/chat/team-rooms", {
  title: "People team",
  memberIds: [member.userId],
});
const roomId = (created.body.data as { room: { id: string } }).room.id;

const sees = async (client: typeof admin) =>
  (
    (await client.get("/v1/chat/rooms")).body.data as {
      rooms: Array<{ id: string }>;
    }
  ).rooms.some((room) => room.id === roomId);

await test("the owner adds a person and they see the group", async () => {
  assert.equal(await sees(newcomer.client), false);
  const added = await admin.post(`/v1/chat/rooms/${roomId}/members`, {
    userIds: [newcomer.userId],
  });
  assert.equal(added.status, 200, JSON.stringify(added.body.error));
  assert.equal(await sees(newcomer.client), true);
});

await test("a plain member cannot add or remove people", async () => {
  const add = await member.client.post(`/v1/chat/rooms/${roomId}/members`, {
    userIds: [newcomer.userId],
  });
  assert.equal(add.status, 403);
  const remove = await member.client.delete(
    `/v1/chat/rooms/${roomId}/members/${newcomer.userId}`,
  );
  assert.equal(remove.status, 403);
  assert.equal(await sees(newcomer.client), true);
});

await test("the owner removes a person and the group leaves their chats", async () => {
  const removed = await admin.delete(
    `/v1/chat/rooms/${roomId}/members/${newcomer.userId}`,
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body.error));
  assert.equal(await sees(newcomer.client), false);
});

await flow.close();
