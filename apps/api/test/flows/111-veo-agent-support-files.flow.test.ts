/**
 * Files on a support ticket, sent through Veo or the support page: they take
 * none of the learner's storage, every type chat takes is accepted (ZIP and
 * code only as downloads), a file that fails is left out and named while the
 * ticket is still made, and one draft makes one ticket however often, from
 * wherever and after whatever failure Confirm is pressed.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  agentSaid,
  cardFor,
  cardsOf,
  ok,
  onCard,
  openChat,
  screenshot,
  standInForJev,
  startUpload,
  switchAiOn,
  withFileDownloads,
  write,
  type TestFile,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);
standInForJev(() => ({ intent: "support", problem_category: "video" }));

const WORDS = "The video in lesson 3 stops, see the files";

async function learnerChat(label: string) {
  const learner = await signedUpLearner(flow, label);
  return { ...learner, room: await openChat(learner.client) };
}
type Chat = Awaited<ReturnType<typeof learnerChat>>;

async function draft(chat: Chat, files: TestFile[]) {
  const seq = await write(flow, chat.client, chat.room, WORDS, files);
  return await cardFor(chat.client, chat.room, seq);
}

const ticketsOf = async (userId: string) =>
  await flow.database
    .selectFrom("support_tickets")
    .select("id")
    .where("user_id", "=", userId)
    .execute();

const filesOn = async (ticketId: string) =>
  await flow.database
    .selectFrom("support_attachments")
    .select(["id", "file_name", "mime_type"])
    .where("ticket_id", "=", ticketId)
    .orderBy("file_name")
    .execute();

const usedBytes = async (chat: Chat) =>
  ok<{ usedBytes: number }>(await chat.client.get("/v1/storage/me")).usedBytes;

async function limitTo(userId: string, values: object) {
  await flow.database
    .insertInto("user_storage")
    .values({ user_id: userId, ...values })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(values))
    .execute();
}

const anyFile = () => Buffer.from("the file's bytes");

/** The support page's own upload: one multipart request. */
async function uploadToSupport(chat: Chat, name: string, type: string) {
  const body = new FormData();
  body.append("file", new File([anyFile()], name, { type }));
  const encoded = new Response(body);
  return await chat.client.request<{ mimeType: string }>(
    "POST",
    "/v1/support/attachments",
    Buffer.from(await encoded.arrayBuffer()),
    { "content-type": encoded.headers.get("content-type")! },
  );
}

await test("a learner with no space left sends a file through Veo, and it takes none", async () => {
  const chat = await learnerChat("vffull");
  await limitTo(chat.userId, { limit_bytes: 1 });
  const card = await draft(chat, [screenshot()]);
  const made = await withFileDownloads(
    anyFile,
    async () => ok(await onCard(chat.client, `${card.id}/confirm`)).card,
  );
  assert.deepEqual(
    (await filesOn(made.result!.id)).map((file) => file.file_name),
    ["screen.png"],
  );
  assert.equal(made.result!.leftOutFiles, undefined);
  assert.equal(await usedBytes(chat), 0);
});

await test("the learner's other chats still count, and a blocked learner stays blocked", async () => {
  const chat = await learnerChat("vfblocked");
  await limitTo(chat.userId, { blocked_at: new Date() });
  const refused = await startUpload(chat.client, chat.room, screenshot());
  assert.equal(refused.status, 403);
  assert.equal(
    (refused.body.error as { code?: string }).code,
    "STORAGE_BLOCKED",
  );
});

await test("one bad file is left out and named; the ticket and the other files go", async () => {
  const chat = await learnerChat("vfonebad");
  const card = await draft(chat, [
    screenshot("a-broken.png"),
    screenshot("b-fine.png"),
  ]);
  let calls = 0;
  const made = await withFileDownloads(
    () => ((calls += 1) === 1 ? null : anyFile()),
    async () => ok(await onCard(chat.client, `${card.id}/confirm`)).card,
  );
  assert.equal(made.state, "confirmed");
  assert.deepEqual(made.result!.leftOutFiles, ["a-broken.png"]);
  assert.deepEqual(
    (await filesOn(made.result!.id)).map((file) => file.file_name),
    ["b-fine.png"],
  );
  const said = await agentSaid(chat.client, chat.room);
  assert.match(said.at(-1)!, /couldn't attach a-broken\.png/);
  const [again] = await cardsOf(chat.client, chat.room);
  assert.deepEqual(again!.result!.leftOutFiles, ["a-broken.png"]);
});

await test("ZIP and code go to support, and are only ever downloaded", async () => {
  const chat = await learnerChat("vfcode");
  const card = await draft(chat, [
    {
      kind: "file",
      name: "project.zip",
      mimeType: "application/zip",
      bytes: anyFile(),
    },
    {
      kind: "file",
      name: "page.html",
      mimeType: "application/octet-stream",
      bytes: anyFile(),
    },
  ]);
  const made = await withFileDownloads(
    anyFile,
    async () => ok(await onCard(chat.client, `${card.id}/confirm`)).card,
  );
  const files = await filesOn(made.result!.id);
  assert.deepEqual(
    files.map((file) => [file.file_name, file.mime_type]),
    [
      ["page.html", "application/octet-stream"],
      ["project.zip", "application/zip"],
    ],
  );
  for (const file of files) {
    const opened = await admin.get(`/v1/support/attachments/${file.id}`);
    assert.equal(opened.status, 200);
    assert.match(String(opened.headers["content-disposition"]), /^attachment;/);
    assert.equal(opened.headers["x-content-type-options"], "nosniff");
  }
});

await test("the support page takes them too, whatever type the browser gives", async () => {
  const chat = await learnerChat("vfpage");
  await limitTo(chat.userId, { limit_bytes: 1 });
  for (const [name, type, kept] of [
    ["work.zip", "application/x-zip-compressed", "application/zip"],
    ["logo.svg", "image/svg+xml", "application/octet-stream"],
    ["index.html", "text/html", "application/octet-stream"],
    // A type that lies about code is not believed.
    ["evil.html", "image/png", "application/octet-stream"],
    ["screen.png", "image/png", "image/png"],
  ] as const) {
    const response = await uploadToSupport(chat, name, type);
    assert.equal(ok(response, 201).mimeType, kept, name);
  }
  assert.equal((await uploadToSupport(chat, "page", "text/html")).status, 415);
  assert.equal(await usedBytes(chat), 0);
});

await test("two devices confirming at once make one ticket", async () => {
  const chat = await learnerChat("vftwice");
  const card = await draft(chat, []);
  const answers = await Promise.all(
    [1, 2, 3].map(() => onCard(chat.client, `${card.id}/confirm`)),
  );
  const ids = answers.map((answer) => ok(answer).card.result!.id);
  assert.equal(new Set(ids).size, 1);
  assert.equal((await ticketsOf(chat.userId)).length, 1);
});

await test("a failure right after the ticket is made leaves none; trying again makes one", async () => {
  const chat = await learnerChat("vfcrash");
  const card = await draft(chat, []);
  // The card cannot be saved as confirmed: what a crash there looks like.
  await sql`
    create function flow_refuse_confirm() returns trigger language plpgsql as
    $fn$ begin raise exception 'the card cannot be saved'; end $fn$
  `.execute(flow.database);
  await sql`
    create trigger flow_refuse_confirm before update on veo_agent_proposals
    for each row when (new.state = 'confirmed')
    execute function flow_refuse_confirm()
  `.execute(flow.database);
  try {
    const failed = await onCard(chat.client, `${card.id}/confirm`);
    assert.equal(failed.status, 500);
    assert.equal((await ticketsOf(chat.userId)).length, 0);
  } finally {
    await sql`drop function flow_refuse_confirm() cascade`.execute(
      flow.database,
    );
  }
  const made = ok(await onCard(chat.client, `${card.id}/confirm`)).card;
  const tickets = await ticketsOf(chat.userId);
  assert.deepEqual(tickets, [{ id: made.result!.id }]);
});

await test("copies of a ticket that was not made are removed, so they use up no allowance", async () => {
  const chat = await learnerChat("vfcopies");
  const card = await draft(chat, [screenshot()]);
  const answers = await withFileDownloads(anyFile, () =>
    Promise.all([1, 2, 3].map(() => onCard(chat.client, `${card.id}/confirm`))),
  );
  for (const answer of answers) ok(answer);
  const kept = await flow.database
    .selectFrom("support_attachments")
    .select("ticket_id")
    .where("owner_id", "=", chat.userId)
    .execute();
  assert.deepEqual(kept, [{ ticket_id: ok(answers[0]!).card.result!.id }]);
});

await test("a message deleted before Confirm is not sent", async () => {
  const chat = await learnerChat("vfdeleted");
  const card = await draft(chat, []);
  ok(
    await chat.client.delete(
      `/v1/chat/rooms/${chat.room}/messages/${card.sourceSeq}?for=everyone`,
    ),
  );
  const refused = await onCard(chat.client, `${card.id}/confirm`);
  assert.equal(refused.status, 409);
  assert.equal((await ticketsOf(chat.userId)).length, 0);
  const [after] = await cardsOf(chat.client, chat.room);
  assert.equal(after!.state, "cancelled");
});

await test("a file passed on from Veo's chat counts there, once, and needs the space", async () => {
  const chat = await learnerChat("vfforward");
  const course = await createCourse(flow, {
    title: "Passed on",
    pricing: "free",
  });
  await enrollForFree(chat.client, course);
  const other = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  ).room.id;
  ok(
    await admin.patch(`/v1/chat/rooms/${other}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  const seq = await write(flow, chat.client, chat.room, WORDS, [screenshot()]);
  const passOn = async () =>
    ok<{ results: Array<{ sent: number; error: string | null }> }>(
      await chat.client.post("/v1/chat/forward", {
        fromRoomId: chat.room,
        seqs: [seq],
        toRoomIds: [other],
      }),
    ).results[0]!;
  await limitTo(chat.userId, { limit_bytes: 1 });
  assert.equal((await passOn()).sent, 0);
  assert.equal(await usedBytes(chat), 0);
  await limitTo(chat.userId, { limit_bytes: 1_000_000 });
  const size = screenshot().bytes.length;
  assert.deepEqual(await passOn(), { roomId: other, sent: 1, error: null });
  assert.equal(await usedBytes(chat), size);
  assert.equal((await passOn()).sent, 1);
  assert.equal(await usedBytes(chat), size);
});

await test("the support page's report and reply go without a file that is gone", async () => {
  const chat = await learnerChat("vfgone");
  const gone = "00000000-0000-4000-8000-000000000001";
  const made = ok<{ id: string; leftOutAttachmentIds?: string[] }>(
    await chat.client.post("/v1/support/tickets", {
      kind: "problem",
      category: "video",
      content: WORDS,
      attachmentIds: [gone],
    }),
    201,
  );
  assert.deepEqual(made.leftOutAttachmentIds, [gone]);
  const reply = { content: "It still stops", attachmentIds: [gone] };
  ok(
    await chat.client.post(`/v1/support/tickets/${made.id}/messages`, reply),
    201,
  );
  // The team is asked to add it again.
  const staff = await admin.post(
    `/v1/support/tickets/${made.id}/messages?as=staff`,
    reply,
  );
  assert.equal(staff.status, 400);
});

await test("a file held for a message that is sent later still counts after a day", async () => {
  const counted = async (status: string, exempt: boolean) =>
    Number(
      (
        await sql<{ bytes: string }>`
          select storage_chat_upload_bytes(
            false, false, ${status}::text, now() - interval '2 days',
            100::bigint, ${exempt}::boolean
          ) as bytes`.execute(flow.database)
      ).rows[0]!.bytes,
    );
  assert.equal(await counted("waiting", false), 100);
  assert.equal(await counted("attached", false), 100);
  assert.equal(await counted("ready", false), 0, "never sent");
  assert.equal(await counted("attached", true), 0, "sent to Veo");
});

await flow.close();
