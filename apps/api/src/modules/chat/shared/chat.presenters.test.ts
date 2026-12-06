import assert from "node:assert/strict";
import { test } from "node:test";

import { directKey } from "./chat.access.ts";
import { presentMessage, presentPerson, preview } from "./chat.presenters.ts";
import type { MessageRow } from "./chat.repository.ts";

function row(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    room_id: "0b0b8c7e-4a8f-4bb0-9d2e-3a1c2b4d5e6f",
    seq: "4",
    id: "9a9a9a9a-1111-4111-8111-111111111111",
    version_seq: "10",
    sender_id: "11111111-1111-4111-8111-111111111111",
    sender_role: "learner",
    kind: "text",
    body: "secret text",
    reply_to_seq: null,
    mentions: ["22222222-2222-4222-8222-222222222222"],
    mention_all: false,
    reaction_counts: { "👍": 3 },
    attachments: [],
    pinned_at: null,
    created_at: new Date("2026-11-08T10:00:00Z"),
    edited_at: null,
    deleted_at: null,
    deleted_by: null,
    deleted_reason: null,
    sender_name: "Neha",
    sender_avatar: null,
    sender_deleted: false,
    sender_title: null,
    deleted_by_name: null,
    reply_body: null,
    reply_attachments: null,
    reply_deleted_at: null,
    reply_sender_name: null,
    ...overrides,
  };
}

await test("a sender carries their team title, except once their account is deleted", () => {
  const titled = presentMessage(
    row({ sender_role: "staff", sender_title: "Lead Engineer" }),
  );
  assert.equal(titled.sender?.role, "staff");
  assert.equal(titled.sender?.title, "Lead Engineer");
  assert.equal(presentMessage(row()).sender?.title, null);
  const gone = presentMessage(
    row({ sender_title: "Lead Engineer", sender_deleted: true }),
  );
  assert.equal(gone.sender?.title, null);
  assert.equal(gone.sender?.name, "Deleted user");
});

await test("a deleted message never carries its text, mentions or reactions", () => {
  const message = presentMessage(
    row({
      deleted_at: new Date(),
      deleted_by: "33333333-3333-4333-8333-333333333333",
      deleted_reason: "admin",
      deleted_by_name: "Vikram",
      pinned_at: new Date(),
    }),
  );
  assert.equal(message.body, "");
  assert.deepEqual(message.mentions, []);
  assert.deepEqual(message.reactions, {});
  assert.equal(message.pinned, false);
  assert.deepEqual(message.deleted, {
    by: "admin",
    byName: "Vikram",
    restorable: true,
  });
});

await test("a message names who it really mentions; a deleted one names nobody", () => {
  const mentioned = [
    { id: "22222222-2222-4222-8222-222222222222", name: "Neha Sharma" },
  ];
  assert.deepEqual(presentMessage(row({ mentioned })).mentioned, mentioned);
  // Nobody with an account: nothing to highlight.
  assert.deepEqual(presentMessage(row()).mentioned, []);
  assert.deepEqual(
    presentMessage(row({ mentioned, deleted_at: new Date() })).mentioned,
    [],
  );
});

await test("an admin deletion stops being restorable after 7 days or once purged", () => {
  const old = presentMessage(
    row({
      deleted_at: new Date(Date.now() - 8 * 24 * 3600 * 1000),
      deleted_reason: "admin",
    }),
  );
  assert.equal(old.deleted?.restorable, false);
  const purged = presentMessage(
    row({ deleted_at: new Date(), deleted_reason: "admin", body: "" }),
  );
  assert.equal(purged.deleted?.restorable, false);
  const own = presentMessage(
    row({ deleted_at: new Date(), deleted_reason: "self" }),
  );
  assert.deepEqual(own.deleted, {
    by: "self",
    byName: null,
    restorable: false,
  });
});

await test("a deleted sender shows as Deleted user; replies to deleted messages hide their text", () => {
  const message = presentMessage(
    row({
      sender_deleted: true,
      sender_avatar: "https://example.invalid/a.png",
      reply_to_seq: "2",
      reply_body: "old",
      reply_deleted_at: new Date(),
      reply_sender_name: "Arjun",
    }),
  );
  assert.equal(message.sender?.name, "Deleted user");
  assert.equal(message.sender?.avatarUrl, null);
  assert.deepEqual(message.replyTo, {
    seq: 2,
    senderName: "Arjun",
    preview: "",
    deleted: true,
  });
});

await test("numbers arrive as numbers; previews are single-line, plain text, and short", () => {
  const message = presentMessage(row());
  assert.equal(message.seq, 4);
  assert.equal(message.eventSeq, 10);
  assert.equal(preview("a\n\n  b"), "a b");
  assert.equal(preview("x".repeat(300)).length, 120);
  assert.equal(preview("_Getting the code ready…_"), "Getting the code ready…");
  assert.equal(
    preview(
      "**Claude Code stopped with an error.** Reply `retry` to try again.",
    ),
    "Claude Code stopped with an error. Reply retry to try again.",
  );
  assert.equal(
    preview(
      "*Bug fix* · Working\n### Summary\n- Fixed timer\n---\n[Pull request](https://github.com/veolms/veolms/pull/1)",
    ),
    "Bug fix · Working Summary • Fixed timer Pull request",
  );
  assert.equal(
    preview("Check CLAUDE_CODE_OAUTH_TOKEN and _note_"),
    "Check CLAUDE_CODE_OAUTH_TOKEN and note",
  );
});

await test("a private chat key is the same whoever starts it", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";
  assert.equal(directKey(a, b), directKey(b, a));
  assert.equal(directKey(a, b), `${a}:${b}`);
});

await test("a reply to a photo carries the photo for the quote; a deleted one does not", () => {
  const photo = {
    id: "33333333-3333-4333-8333-333333333333",
    kind: "image" as const,
    name: "notes.jpg",
    mimeType: "image/jpeg",
    size: 1000,
    width: 800,
    height: 600,
    durationMs: null,
    waveform: null,
  };
  const quoted = presentMessage(
    row({ reply_to_seq: "2", reply_body: "", reply_attachments: [photo] }),
  );
  assert.equal(quoted.replyTo?.media?.kind, "image");
  assert.equal(quoted.replyTo?.media?.count, 1);
  assert.ok(quoted.replyTo?.media?.url.includes(photo.id));
  const gone = presentMessage(
    row({
      reply_to_seq: "2",
      reply_body: "",
      reply_attachments: [photo],
      reply_deleted_at: new Date(),
    }),
  );
  assert.equal(gone.replyTo?.media ?? null, null);
});

await test("a chat person carries their username when active, and hides it when deleted", () => {
  const active = presentPerson({
    id: "11111111-1111-4111-8111-111111111111",
    display_name: "Sachin Sharma",
    avatar_data_url: null,
    username: "sachin_sharma_01",
    is_deleted: false,
  });
  assert.equal(active.username, "sachin_sharma_01");

  const deleted = presentPerson({
    id: "11111111-1111-4111-8111-111111111111",
    display_name: "Sachin Sharma",
    avatar_data_url: null,
    username: "sachin_sharma_01",
    is_deleted: true,
  });
  assert.equal(deleted.name, "Deleted user");
  assert.equal(deleted.username, null);
});
