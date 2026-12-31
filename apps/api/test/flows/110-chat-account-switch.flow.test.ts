/**
 * Two people share one computer: a page still open for the first one asks
 * chat for something with the second one's session. The page says whose it is
 * (`x-chat-account`), so nothing is sent, uploaded or changed in the name of
 * the person who signed in meanwhile. Apps that do not say it work as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "Shared Computer Course",
  pricing: "free",
});
const first = await signedUpLearner(flow, "sharedfirst");
const second = await signedUpLearner(flow, "sharedsecond");
for (const learner of [first, second])
  await enrollForFree(learner.client, course);

const made = await admin.post<{ room: { id: string } }>(
  `/v1/chat/courses/${course.id}/room`,
);
assert.equal(made.status, 200);
const roomId = made.body.data!.room.id;
const opened = await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
  postingPolicy: "everyone",
});
assert.equal(opened.status, 200);

/** A request from a page that is open for `account`. */
const from = (
  client: FlowClient,
  account: string,
  url: string,
  payload: unknown,
) => client.request("POST", url, payload, { "x-chat-account": account });

const codeOf = (response: { body: unknown }) =>
  (response.body as { error?: { code?: string } }).error?.code;

async function bodies() {
  const { body } = await second.client.get<{ messages: { body: string }[] }>(
    `/v1/chat/rooms/${roomId}/messages`,
  );
  return body.data!.messages.map((message) => message.body);
}

const message = (body: string) => ({ clientId: crypto.randomUUID(), body });

await test("a message of the first person is not sent in the name of the second", async () => {
  const refused = await from(
    second.client,
    first.userId,
    `/v1/chat/rooms/${roomId}/messages`,
    message("written by the first"),
  );
  assert.equal(refused.status, 409);
  assert.equal(codeOf(refused), "CHAT_OTHER_ACCOUNT");
  assert.deepEqual(await bodies(), []);
});

await test("nor are a file, a forward and a first private message", async () => {
  const requests: [string, unknown][] = [
    [
      `/v1/chat/rooms/${roomId}/uploads`,
      { kind: "file", name: "a.pdf", mimeType: "application/pdf", size: 10 },
    ],
    [
      "/v1/chat/forward",
      { fromRoomId: roomId, seqs: [1], toRoomIds: [roomId] },
    ],
    ["/v1/chat/direct", { userId: first.userId, message: message("hi") }],
  ];
  for (const [url, payload] of requests) {
    const refused = await from(second.client, first.userId, url, payload);
    assert.equal(codeOf(refused), "CHAT_OTHER_ACCOUNT", url);
  }
});

await test("a message for later is not saved, changed, sent or deleted by a page of someone else", async () => {
  const later = (body: string) => ({
    ...message(body),
    roomId,
    sendAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const saved = await admin.post<{ scheduled: { id: string } }>(
    "/v1/chat/scheduled",
    later("tomorrow"),
  );
  assert.equal(saved.status, 201);
  const one = `/v1/chat/scheduled/${saved.body.data!.scheduled.id}`;
  const requests: ["POST" | "PATCH" | "DELETE", string, unknown][] = [
    ["POST", "/v1/chat/scheduled", later("by the first")],
    ["PATCH", one, { body: "changed" }],
    ["POST", `${one}/send`, undefined],
    ["DELETE", one, undefined],
  ];
  for (const [method, url, payload] of requests) {
    const refused = await admin.request(method, url, payload, {
      "x-chat-account": first.userId,
    });
    assert.equal(refused.status, 409, `${method} ${url}`);
    assert.equal(codeOf(refused), "CHAT_OTHER_ACCOUNT", `${method} ${url}`);
  }
  const list = await admin.get<{ messages: { body: string }[] }>(
    "/v1/chat/scheduled",
  );
  assert.deepEqual(
    list.body.data!.messages.map(({ body }) => body),
    ["tomorrow"],
  );
  assert.deepEqual(await bodies(), []);
});

await test("a page of the person signed in sends, and so does an app that does not say", async () => {
  const url = `/v1/chat/rooms/${roomId}/messages`;
  const own = await from(second.client, second.userId, url, message("own"));
  assert.equal(own.status, 201);
  const silent = await second.client.post(url, message("older app"));
  assert.equal(silent.status, 201);
  assert.deepEqual(await bodies(), ["own", "older app"]);
});

await flow.close();
