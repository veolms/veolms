import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { AttemptEnvelope, SubmitCodingResponse } from "@veolms/contracts";

import { ApiError } from "../api.ts";
import { createOutbox } from "../outbox.ts";

const SITE = "https://x.test";
const ASSIGNMENT = "11111111-1111-4111-8111-111111111111";
const ENVELOPE: AttemptEnvelope = {
  v: 1,
  kid: "k1",
  epk: "e",
  iv: "i",
  tag: "t",
  ct: "c",
};
const ANSWER = { check: { status: "checking" } } as SubmitCodingResponse;

describe("outbox", () => {
  let dir: string;
  before(async () => void (dir = await mkdtemp(join(tmpdir(), "pc-outbox-"))));
  after(async () => rm(dir, { recursive: true, force: true }));

  function setup(
    reply: (attemptId: string, n: number) => Promise<unknown> = async () =>
      ANSWER,
    root = join(dir, String(Math.random())),
    clock = { t: 1_000_000 },
  ) {
    const posts: Array<{ path: string; body: any }> = [];
    const answers: string[] = [];
    const refused: string[] = [];
    const outbox = createOutbox({
      root,
      now: () => clock.t,
      api: {
        post: async (
          _site: string,
          path: string,
          _schema: unknown,
          body: any,
        ) => {
          posts.push({ path, body });
          const id = body.envelope.ct as string;
          return reply(id, posts.length);
        },
      } as never,
      onAnswer: (_k, id) => void answers.push(id),
      onRefused: (_k, id) => void refused.push(id),
    });
    const add = (id: string) =>
      outbox.add(`${SITE}|${ASSIGNMENT}`, SITE, ASSIGNMENT, id, {
        ...ENVELOPE,
        ct: id,
      });
    const file = (id: string) => join(root, "outbox", `${id}.json`);
    return { outbox, posts, answers, refused, add, root, clock, file };
  }

  it("an attempt is sealed and queued, then sent once when online", async () => {
    const t = setup();
    await t.add("a1");
    assert.equal(await t.outbox.pending(), 1);
    await t.outbox.flush();
    await t.outbox.flush();
    assert.equal(t.posts.length, 1);
    assert.equal(
      t.posts[0]!.path,
      `/coding-assignments/${ASSIGNMENT}/attempts`,
    );
    assert.deepEqual(t.posts[0]!.body, {
      envelope: { ...ENVELOPE, ct: "a1" },
    });
    assert.deepEqual(t.answers, ["a1"]);
    assert.equal(await t.outbox.pending(), 0);
  });

  it("two windows flushing the same outbox send each attempt once", async () => {
    const root = join(dir, "shared");
    const one = setup(async () => {
      await new Promise((r) => setTimeout(r, 30));
      return ANSWER;
    }, root);
    const two = setup(async () => ANSWER, root);
    for (const id of ["a1", "a2", "a3"]) await one.add(id);
    await Promise.all([one.outbox.flush(), two.outbox.flush()]);
    assert.equal(one.posts.length + two.posts.length, 3);
    assert.equal(await one.outbox.pending(), 0);
    await assert.rejects(readFile(join(root, "outbox", ".lock")));
  });

  it("a lock left by a crashed window is taken over after 60 seconds", async () => {
    const t = setup();
    await t.add("a1");
    await writeFile(join(t.root, "outbox", ".lock"), String(t.clock.t - 1000));
    await t.outbox.flush();
    assert.equal(t.posts.length, 0); // a fresh lock: someone else is sending
    await writeFile(
      join(t.root, "outbox", ".lock"),
      String(t.clock.t - 61_000),
    );
    await t.outbox.flush();
    assert.equal(t.posts.length, 1);
  });

  for (const status of [409, 400]) {
    it(`a ${status} removes the envelope and marks the attempt not checked`, async () => {
      const t = setup(async () => {
        throw new ApiError(status, "no");
      });
      await t.add("a1");
      await t.outbox.flush();
      assert.deepEqual(t.refused, ["a1"]);
      assert.deepEqual(t.answers, []);
      assert.equal(await t.outbox.pending(), 0);
    });
  }

  it("no answer keeps the envelope and tries again later", async () => {
    let online = false;
    const t = setup(async () => {
      if (!online) throw new ApiError(0, "offline");
      return ANSWER;
    });
    await t.add("a1");
    await t.outbox.flush();
    assert.equal(await t.outbox.pending(), 1);
    await t.outbox.flush(); // too soon: no new try
    assert.equal(t.posts.length, 1);
    online = true;
    t.clock.t += 30_000;
    await t.outbox.flush();
    assert.equal(t.posts.length, 2);
    assert.deepEqual(t.answers, ["a1"]);
    assert.equal(await t.outbox.pending(), 0);
  });

  it("a 429 backs off: 30 s, then 60 s, never past an hour", async () => {
    const t = setup(async () => {
      throw new ApiError(429, "slow");
    });
    await t.add("a1");
    const nextAt = async () =>
      JSON.parse(await readFile(t.file("a1"), "utf8")).nextAt;
    await t.outbox.flush();
    assert.equal(await nextAt(), t.clock.t + 30_000);
    t.clock.t += 30_000;
    await t.outbox.flush();
    assert.equal(await nextAt(), t.clock.t + 60_000);
    for (let i = 0; i < 12; i++) {
      t.clock.t += 3_600_000;
      await t.outbox.flush();
    }
    assert.equal(await nextAt(), t.clock.t + 3_600_000);
    assert.deepEqual(t.refused, []);
  });

  it("a 401 keeps the envelope and is not tried for the site again in the same pass", async () => {
    const t = setup(async () => {
      throw new ApiError(401, "signed out");
    });
    await t.add("a1");
    await t.add("a2");
    await t.outbox.flush();
    assert.equal(t.posts.length, 1);
    assert.equal(await t.outbox.pending(), 2);
    assert.equal(JSON.parse(await readFile(t.file("a1"), "utf8")).tries, 0);
  });

  it("a file that is not an envelope is set aside, not lost", async () => {
    const t = setup();
    await mkdir(join(t.root, "outbox"), { recursive: true });
    await writeFile(t.file("bad"), "{nope");
    await t.outbox.flush();
    assert.deepEqual(await readdir(join(t.root, "outbox")), ["bad.broken"]);
  });
});
