/**
 * Creating a team group: a chat manager makes one with the people they
 * picked and it shows in their chats and the members'; a learner is refused.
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
const member = await signedUpLearner(flow, "newgroupmember");
const learner = await signedUpLearner(flow, "newgrouplearner");

await test("a chat manager creates a group with the people they picked", async () => {
  const created = await admin.post("/v1/chat/team-rooms", {
    title: "Launch team",
    memberIds: [member.userId],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body.error));
  const roomId = (created.body.data as { room: { id: string } }).room.id;

  for (const client of [admin, member.client]) {
    const rooms = (await client.get("/v1/chat/rooms")).body.data as {
      rooms: Array<{ id: string; title: string }>;
    };
    assert.equal(
      rooms.rooms.find((room) => room.id === roomId)?.title,
      "Launch team",
    );
  }
});

await test("a learner cannot create a group", async () => {
  const refused = await learner.client.post("/v1/chat/team-rooms", {
    title: "Sneaky",
    memberIds: [member.userId],
  });
  assert.equal(refused.status, 403);
});

await flow.close();
