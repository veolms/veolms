import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mock, test } from "node:test";

import type { ChatHub, ChatStreamConnection } from "./chat-hub.ts";
import { createChatHub } from "./chat-hub.ts";
import { createChatStreamHandler } from "./chat-stream.ts";

const CHECK_MS = 5 * 60 * 1000;
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** A stream opened in a hub that never reaches a database. */
async function openStream(loadRooms: () => Promise<string[]>) {
  const hub: ChatHub = createChatHub({
    // Nothing listens there: the hub's own connection is not under test.
    connectionString: "postgresql://nobody@127.0.0.1:9/none",
    logger: { info() {}, warn() {} },
  });
  let stream: ChatStreamConnection | undefined;
  const add = hub.add.bind(hub);
  hub.add = (connection, heads) => {
    stream = connection;
    add(connection, heads);
  };
  const written: string[] = [];
  const raw = Object.assign(new EventEmitter(), {
    writableLength: 0,
    writeHead() {},
    write: (chunk: Buffer | string) => written.push(String(chunk)),
    end() {},
    destroy() {},
  });
  await createChatStreamHandler({
    hub,
    enabled: () => true,
    maxStreamsPerUser: 5,
    maxStreamsPerProcess: 5,
    loadRooms: async () =>
      (await loadRooms()).map((id) => ({ id, lastSeq: 0, lastEventSeq: 0 })),
    stillSignedIn: async () => true,
  })(
    { user: { id: "learner" } } as never,
    { raw, getHeader: () => undefined, hijack() {} } as never,
  );
  return { hub, stream: stream!, text: () => written.join("") };
}

await test("a chat the person may no longer read leaves their open stream", async () => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  try {
    let rooms = ["kept", "lost"];
    const { hub, stream, text } = await openStream(async () => rooms);
    mock.timers.tick(CHECK_MS);
    await settle();
    assert.deepEqual([...stream.rooms], ["kept", "lost"]);

    rooms = ["kept"];
    mock.timers.tick(CHECK_MS);
    await settle();
    assert.deepEqual([...stream.rooms], ["kept"]);
    assert.ok(text().includes(`event: chat.removed\ndata: {"roomId":"lost"}`));
    await hub.stop();
  } finally {
    mock.timers.reset();
  }
});

await test("a chat joined since the last check is given until the next one", async () => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  try {
    const { hub, stream } = await openStream(async () => ["kept"]);
    // As the hub does when the person is added to a chat.
    stream.rooms.add("new");
    mock.timers.tick(CHECK_MS);
    await settle();
    assert.ok(stream.rooms.has("new"));
    mock.timers.tick(CHECK_MS);
    await settle();
    assert.equal(stream.rooms.has("new"), false);
    await hub.stop();
  } finally {
    mock.timers.reset();
  }
});

await test("a check the database does not answer changes nothing", async () => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  try {
    let fail = false;
    const { hub, stream } = await openStream(async () => {
      if (fail) throw new Error("database busy");
      return ["kept"];
    });
    fail = true;
    mock.timers.tick(CHECK_MS);
    await settle();
    assert.deepEqual([...stream.rooms], ["kept"]);
    await hub.stop();
  } finally {
    mock.timers.reset();
  }
});
