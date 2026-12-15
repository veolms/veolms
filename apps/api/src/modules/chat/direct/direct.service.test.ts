/**
 * POST /chat/direct with a first message: a chat the request opened is
 * removed again when that message is refused and the chat is still empty,
 * so no empty chat or request is left behind; a chat that already existed,
 * or one another request has written in meanwhile, is never removed. (The
 * "still empty" check itself is one SQL statement, checked against Postgres
 * in test/flows/66-chat-first-message.flow.test.ts.)
 */
import assert from "node:assert/strict";
import { it } from "node:test";

import { sendIntoOpenedRoom } from "./direct.service.ts";

function unexpectedCleanupFailure(error: unknown) {
  assert.fail(`the clean-up failed: ${String(error)}`);
}

void it("returns the sent message and keeps the new chat", async () => {
  let removed = 0;
  const sent = await sendIntoOpenedRoom(
    true,
    async () => ({ seq: 1 }),
    async () => {
      removed += 1;
    },
    unexpectedCleanupFailure,
  );
  assert.deepEqual(sent, { seq: 1 });
  assert.equal(removed, 0);
});

void it("removes a chat it created when the first message is refused", async () => {
  let removed = 0;
  const refused = new Error("slow mode");
  await assert.rejects(
    sendIntoOpenedRoom(
      true,
      async () => {
        throw refused;
      },
      async () => {
        removed += 1;
      },
      unexpectedCleanupFailure,
    ),
    refused,
  );
  assert.equal(removed, 1);
});

void it("never removes a chat that already existed", async () => {
  let removed = 0;
  await assert.rejects(
    sendIntoOpenedRoom(
      false,
      async () => {
        throw new Error("blocked");
      },
      async () => {
        removed += 1;
      },
      unexpectedCleanupFailure,
    ),
  );
  assert.equal(removed, 0);
});

void it("reports the refusal, and logs a failed clean-up", async () => {
  const refused = new Error("repeated");
  const gone = new Error("database gone");
  const logged: unknown[] = [];
  await assert.rejects(
    sendIntoOpenedRoom(
      true,
      async () => {
        throw refused;
      },
      async () => {
        throw gone;
      },
      (error) => logged.push(error),
    ),
    refused,
  );
  assert.deepEqual(logged, [gone]);
});

void it("keeps a chat another request wrote in meanwhile, and reports the refusal", async () => {
  // Request B reused the chat and its message was sent; A's send failed.
  const room = { messages: ["B's message"] };
  let rooms = 1;
  const refused = new Error("slow mode");
  await assert.rejects(
    sendIntoOpenedRoom(
      true,
      async () => {
        throw refused;
      },
      async () => {
        if (room.messages.length > 0) return false;
        rooms -= 1;
        return true;
      },
      unexpectedCleanupFailure,
    ),
    refused,
  );
  assert.equal(rooms, 1);
  assert.deepEqual(room.messages, ["B's message"]);
});
