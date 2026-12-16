/**
 * Renaming a team group: the owner renames it and the chat list shows the
 * new name; a plain member is refused and the name stays.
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
const member = await signedUpLearner(flow, "renamemember");

const created = await admin.post("/v1/chat/team-rooms", {
  title: "Old name",
  memberIds: [member.userId],
});
const roomId = (created.body.data as { room: { id: string } }).room.id;

const titleFor = async (client: typeof admin) =>
  (
    (await client.get("/v1/chat/rooms")).body.data as {
      rooms: Array<{ id: string; title: string }>;
    }
  ).rooms.find((room) => room.id === roomId)?.title;

await test("the owner renames the group and everyone's list shows it", async () => {
  const renamed = await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
    title: "  New name  ",
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body.error));
  assert.equal(await titleFor(admin), "New name");
  assert.equal(await titleFor(member.client), "New name");
});

await test("a plain member cannot rename the group", async () => {
  const refused = await member.client.patch(
    `/v1/chat/rooms/${roomId}/settings`,
    { title: "Hijacked" },
  );
  assert.equal(refused.status, 403);
  assert.equal(await titleFor(admin), "New name");
});

await flow.close();
