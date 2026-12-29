import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it, mock } from "node:test";

import type { AttemptEnvelope, SubmitCodingResponse } from "@veolms/contracts";

import { ApiError, WrongAccountError } from "../api.ts";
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

/** Makes a file look untouched for ten minutes. */
const ageOf = async (file: string) => {
  const old = new Date(Date.now() - 10 * 60_000);
  await utimes(file, old, old);
};

describe("outbox", () => {
  let dir: string;
  before(async () => void (dir = await mkdtemp(join(tmpdir(), "pc-outbox-"))));
  after(async () => rm(dir, { recursive: true, force: true }));

  function setup(
    reply: (attemptId: string, n: number) => Promise<unknown> = async () =>
      ANSWER,
    root = join(dir, String(Math.random())),
    clock = { t: 1_000_000 },
    /** Who is signed in to the site now. */
    who = { current: "u1" },
  ) {
    const posts: Array<{ path: string; body: any }> = [];
    const answers: string[] = [];
    const refused: string[] = [];
    // Whose record each callback was told to write to.
    const answeredBy: Array<string | undefined> = [];
    const refusedBy: Array<string | undefined> = [];
    const codes: Array<string | undefined> = [];
    const outbox = createOutbox({
      root,
      now: () => clock.t,
      api: {
        post: async (
          _site: string,
          path: string,
          _schema: unknown,
          body: any,
          account?: string,
        ) => {
          if (account !== undefined && account !== who.current)
            throw new WrongAccountError(SITE);
          posts.push({ path, body });
          const id = body.envelope.ct as string;
          return reply(id, posts.length);
        },
        account: async () => who.current,
      } as never,
      onAnswer: (_k, id, _r, author) => {
        answers.push(id);
        answeredBy.push(author);
      },
      onRefused: (_k, id, author, code) => {
        refused.push(id);
        refusedBy.push(author);
        codes.push(code);
      },
    });
    const add = (id: string, author?: string) =>
      outbox.add(
        `${SITE}|${ASSIGNMENT}`,
        SITE,
        ASSIGNMENT,
        id,
        { ...ENVELOPE, ct: id },
        author,
      );
    const file = (id: string) => join(root, "outbox", `${id}.json`);
    return {
      outbox,
      posts,
      answers,
      refused,
      answeredBy,
      refusedBy,
      codes,
      add,
      root,
      clock,
      file,
      who,
    };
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

  it("a try queued while another is being sent goes right after it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const t = setup(async (_id, n) => {
      if (n === 1) await gate;
      return ANSWER;
    });
    await t.add("a1");
    const first = t.outbox.flush();
    while (!t.posts.length) await new Promise((r) => setTimeout(r, 5));
    await t.add("a2");
    const second = t.outbox.flush();
    release();
    await Promise.all([first, second]);
    assert.deepEqual(t.answers, ["a1", "a2"]);
    assert.equal(t.posts.length, 2);
  });

  it("a lock left by a crashed window is taken over after 60 seconds", async () => {
    const t = setup();
    await t.add("a1");
    await writeFile(join(t.root, "outbox", ".lock"), `old:${t.clock.t - 1000}`);
    await t.outbox.flush();
    assert.equal(t.posts.length, 0); // a fresh lock: someone else is sending
    await writeFile(
      join(t.root, "outbox", ".lock"),
      `old:${t.clock.t - 61_000}`,
    );
    await t.outbox.flush();
    assert.equal(t.posts.length, 1);
  });

  it("a lock whose stamp is still being written is not taken over", async () => {
    const t = setup();
    await t.add("a1");
    await writeFile(join(t.root, "outbox", ".lock"), ""); // holder opened it, not yet stamped
    await t.outbox.flush();
    assert.equal(t.posts.length, 0);
    assert.equal(await readFile(join(t.root, "outbox", ".lock"), "utf8"), "");
  });

  it("a window never removes a lock that is no longer its own", async () => {
    let t!: ReturnType<typeof setup>;
    t = setup(async () => {
      // Another window takes the lock over while this one is sending.
      await writeFile(join(t.root, "outbox", ".lock"), `other:${t.clock.t}`);
      return ANSWER;
    });
    await t.add("a1");
    await t.add("a2");
    await t.outbox.flush();
    assert.equal(t.posts.length, 1); // stopped at the next item
    assert.equal(
      await readFile(join(t.root, "outbox", ".lock"), "utf8"),
      `other:${t.clock.t}`,
    );
  });

  it("a lock with a half-written stamp is removed by its own window", async () => {
    const t = setup();
    await t.add("a1");
    const handle = await open(join(t.root, "outbox", "probe"), "w");
    const proto = Object.getPrototypeOf(handle);
    await handle.close();
    const original = proto.writeFile;
    const patched = mock.method(
      proto,
      "writeFile",
      async function (this: any, data: string) {
        await original.call(this, data.slice(0, 3)); // a short write, then the disk fails
        throw new Error("ENOSPC");
      },
    );
    await assert.rejects(t.outbox.flush(), /ENOSPC/);
    patched.mock.restore();
    await assert.rejects(readFile(join(t.root, "outbox", ".lock")));
    await t.outbox.flush(); // not blocked for the stale wait
    assert.equal(t.posts.length, 1);
  });

  it("a stored outcome is told only when its author is signed in", async () => {
    const t = setup();
    await t.add("a1"); // made by u1
    const item = JSON.parse(await readFile(t.file("a1"), "utf8"));
    await writeFile(
      t.file("a1"),
      JSON.stringify({ ...item, outcome: { answer: ANSWER } }),
    );
    t.who.current = "u2";
    await t.outbox.flush();
    assert.deepEqual(t.answers, []);
    assert.equal(await t.outbox.pending(), 1); // kept for u1
    t.who.current = "u1";
    await t.outbox.flush();
    assert.deepEqual(t.answers, ["a1"]);
    assert.equal(await t.outbox.pending(), 0);
    assert.equal(t.posts.length, 0); // told, never sent again
  });

  it("an answer that arrives after another account signed in is recorded for the account that sent it", async () => {
    let t!: ReturnType<typeof setup>;
    t = setup(async () => {
      t.who.current = "u2"; // B signs in while A's upload is on its way
      return ANSWER;
    });
    await t.add("a1"); // made by u1
    await t.outbox.flush();
    assert.deepEqual(t.answers, ["a1"]);
    assert.deepEqual(t.answeredBy, ["u1"]); // not looked up under whoever is signed in now
    assert.equal(await t.outbox.pending(), 0);
    await t.outbox.flush();
    assert.equal(t.posts.length, 1); // recorded once, never sent again
  });

  it("a refusal that arrives after another account signed in is recorded for the account that sent it", async () => {
    let t!: ReturnType<typeof setup>;
    t = setup(async () => {
      t.who.current = "u2";
      throw new ApiError(409, "taken");
    });
    await t.add("a1");
    await t.outbox.flush();
    assert.deepEqual(t.refused, ["a1"]);
    assert.deepEqual(t.refusedBy, ["u1"]);
    assert.equal(await t.outbox.pending(), 0);
    assert.equal(t.posts.length, 1);
  });

  it("an envelope with no author is never sent and is left untouched", async () => {
    const t = setup();
    await t.add("a1");
    const item = JSON.parse(await readFile(t.file("a1"), "utf8"));
    delete item.author; // written before the author field existed
    const text = JSON.stringify(item);
    await writeFile(t.file("a1"), text);
    await t.outbox.flush();
    assert.equal(t.posts.length, 0);
    assert.equal(await readFile(t.file("a1"), "utf8"), text);
    assert.equal(await t.outbox.pending(), 1);
    assert.deepEqual(t.refused, []);
    // Not even a stored outcome is told for it.
    await writeFile(
      t.file("a1"),
      JSON.stringify({ ...item, outcome: { answer: ANSWER } }),
    );
    await t.outbox.flush();
    assert.deepEqual(t.answers, []);
  });

  it("an outcome nobody recorded (the attempt has no local record) is kept, then removed once recorded, with no second POST", async () => {
    for (const refuse of [false, true]) {
      let recorded = false;
      const root = join(dir, `unrecorded-${refuse}`);
      let posts = 0;
      const outbox = createOutbox({
        root,
        now: () => 1_000_000,
        api: {
          post: async () => {
            posts++;
            if (refuse) throw new ApiError(409, "taken");
            return ANSWER;
          },
          account: async () => "u1",
        } as never,
        // false: there was no record to write the outcome into.
        onAnswer: () => recorded,
        onRefused: () => recorded,
      });
      await outbox.add("k", SITE, ASSIGNMENT, "a1", ENVELOPE);
      await outbox.flush();
      assert.equal(await outbox.pending(), 1); // kept: nothing recorded it
      await outbox.flush();
      assert.equal(await outbox.pending(), 1);
      recorded = true;
      await outbox.flush();
      assert.equal(await outbox.pending(), 0);
      assert.equal(posts, 1);
    }
  });

  it("a callback that throws does not stop the pass", async () => {
    const root = join(dir, "throwing");
    const posts: string[] = [];
    const outbox = createOutbox({
      root,
      now: () => 1_000_000,
      api: {
        post: async (_s: string, _p: string, _c: unknown, body: any) => {
          posts.push(body.envelope.ct);
          return ANSWER;
        },
        account: async () => "u1",
      } as never,
      onAnswer: () => {
        if (broken) throw new Error("disk full");
        saved.push("ok");
      },
      onRefused: () => {},
    });
    let broken = true;
    const saved: string[] = [];
    for (const id of ["a1", "a2"])
      await outbox.add("k", SITE, ASSIGNMENT, id, { ...ENVELOPE, ct: id });
    await outbox.flush();
    assert.equal(posts.length, 2); // the failure did not stop the pass
    // The delivery record stays until the local outcome is saved.
    assert.equal(await outbox.pending(), 2);
    broken = false;
    await outbox.flush();
    assert.equal(posts.length, 2); // told again, not sent again
    assert.deepEqual(saved, ["ok", "ok"]);
    assert.equal(await outbox.pending(), 0);
  });

  it("a refusal whose local record failed is told again, not sent again", async () => {
    let broken = true;
    let posts = 0;
    const told: string[] = [];
    const root = join(dir, "refused-retry");
    const outbox = createOutbox({
      root,
      now: () => 1_000_000,
      api: {
        post: async () => {
          posts++;
          throw new ApiError(409, "taken");
        },
        account: async () => "u1",
      } as never,
      onAnswer: () => {},
      onRefused: (_k, id) => {
        if (broken) throw new Error("disk full");
        told.push(id);
      },
    });
    await outbox.add("k", SITE, ASSIGNMENT, "a1", ENVELOPE);
    await outbox.flush();
    assert.equal(await outbox.pending(), 1);
    assert.equal(posts, 1);
    broken = false;
    await outbox.flush();
    assert.deepEqual(told, ["a1"]);
    assert.equal(await outbox.pending(), 0);
    assert.equal(posts, 1); // told again, not sent again
  });

  it("an attempt is sent only under the account that made it", async () => {
    const t = setup();
    await t.add("a1"); // made while u1 is signed in
    t.who.current = "u2"; // another learner signs in on this computer
    await t.add("b1"); // u2's own attempt
    await t.outbox.flush();
    // u1's code was not sent with u2's token, and was not touched.
    assert.deepEqual(
      t.posts.map((p) => p.body.envelope.ct),
      ["b1"],
    );
    assert.equal(JSON.parse(await readFile(t.file("a1"), "utf8")).author, "u1");
    assert.equal(JSON.parse(await readFile(t.file("a1"), "utf8")).tries, 0);
    assert.deepEqual(t.refused, []);
    t.who.current = "u1"; // u1 signs in again
    await t.outbox.flush();
    assert.deepEqual(
      t.posts.map((p) => p.body.envelope.ct),
      ["b1", "a1"],
    );
    assert.deepEqual(t.answers, ["b1", "a1"]);
  });

  it("an attempt queued with no one signed in is refused, not kept without an author", async () => {
    const outbox = createOutbox({
      root: join(dir, "nobody"),
      now: () => 1_000_000,
      api: {
        post: async () => ANSWER,
        account: async () => undefined,
      } as never,
      onAnswer: () => {},
      onRefused: () => {},
    });
    await assert.rejects(outbox.add("k", SITE, ASSIGNMENT, "a1", ENVELOPE));
    assert.equal(await outbox.pending(), 0);
  });

  for (const status of [409, 400, 404]) {
    it(`a ${status} removes the envelope and marks the attempt not checked`, async () => {
      const t = setup(async () => {
        // A 404 means the lab is gone only when the API says so.
        throw new ApiError(status, "no", "CODING_ASSIGNMENT_NOT_FOUND");
      });
      await t.add("a1");
      await t.outbox.flush();
      assert.deepEqual(t.refused, ["a1"]);
      assert.deepEqual(t.codes, ["CODING_ASSIGNMENT_NOT_FOUND"]); // the run is told why
      assert.deepEqual(t.answers, []);
      assert.equal(await t.outbox.pending(), 0);
    });
  }

  it("a 404 that is not the API's lab-not-found keeps the envelope (a server without the route)", async () => {
    for (const code of ["ROUTE_NOT_FOUND", undefined]) {
      const t = setup(async () => {
        throw new ApiError(404, "no", code);
      });
      await t.add("a1");
      await t.outbox.flush();
      assert.deepEqual(t.refused, []);
      assert.equal(await t.outbox.pending(), 1);
      assert.equal(JSON.parse(await readFile(t.file("a1"), "utf8")).tries, 1);
      t.clock.t += 30_000;
      await t.outbox.flush();
      assert.equal(t.posts.length, 2); // tried again after the wait
    }
  });

  // 403: access may come back. 503: the server has no key for it yet.
  for (const status of [403, 503]) {
    it(`a ${status} keeps the envelope to try again`, async () => {
      const t = setup(async () => {
        throw new ApiError(status, "not now");
      });
      await t.add("a1");
      await t.outbox.flush();
      assert.deepEqual(t.refused, []);
      assert.equal(await t.outbox.pending(), 1);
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
    await ageOf(t.file("bad")); // not a file another window is still writing
    await t.outbox.flush();
    assert.deepEqual(await readdir(join(t.root, "outbox")), ["bad.broken"]);
  });

  it("adding an attempt that is already queued keeps the first envelope and its retry state", async () => {
    const t = setup(async () => {
      throw new ApiError(0, "offline");
    });
    await t.add("a1");
    await t.outbox.flush(); // offline: tries and nextAt are kept in the file
    const before = await readFile(t.file("a1"), "utf8");
    assert.equal(JSON.parse(before).tries, 1);
    // A recovered copy (another window, a rebuild) arrives with a different envelope.
    await t.outbox.add(
      `${SITE}|${ASSIGNMENT}`,
      SITE,
      ASSIGNMENT,
      "a1",
      { ...ENVELOPE, ct: "second" },
      "u1",
    );
    assert.equal(await readFile(t.file("a1"), "utf8"), before);
    assert.deepEqual(
      (await readdir(join(t.root, "outbox"))).filter((f) => f !== ".lock"),
      ["a1.json"], // and no temp file is left behind
    );
  });

  describe("on a file system without hard links", () => {
    // FAT32 and exFAT answer link() with EISDIR on Windows; others with EPERM or ENOTSUP.
    const noLinks = (code: string) => {
      mock.method(fsp, "link", async () => {
        throw Object.assign(new Error(`${code}: no links`), { code });
      });
      syncBuiltinESMExports();
    };
    afterEach(() => {
      mock.restoreAll();
      syncBuiltinESMExports();
    });
    const queueFiles = async (root: string) =>
      (await readdir(join(root, "outbox"))).filter((f) => f !== ".lock").sort();

    for (const code of ["EISDIR", "EPERM", "ENOTSUP", "EINVAL"])
      it(`a link that fails with ${code} still queues the attempt, and it is sent`, async () => {
        noLinks(code);
        const t = setup();
        await t.add("a1");
        assert.deepEqual(await queueFiles(t.root), ["a1.json"]); // no temp or claim file left
        await t.outbox.flush();
        assert.deepEqual(t.answers, ["a1"]);
      });

    it("two adds of one attempt keep the first envelope", async () => {
      noLinks("EISDIR");
      const t = setup(async () => {
        throw new ApiError(0, "offline");
      });
      await t.add("a1");
      await t.outbox.flush(); // retry state is written into the file
      const first = await readFile(t.file("a1"), "utf8");
      await t.outbox.add(
        `${SITE}|${ASSIGNMENT}`,
        SITE,
        ASSIGNMENT,
        "a1",
        { ...ENVELOPE, ct: "second" },
        "u1",
      );
      assert.equal(await readFile(t.file("a1"), "utf8"), first);
      assert.deepEqual(await queueFiles(t.root), ["a1.json"]);
    });

    it("two windows adding one attempt at the same moment queue one whole copy", async () => {
      noLinks("EISDIR");
      const root = join(dir, "pair");
      const one = setup(undefined, root);
      const two = setup(undefined, root);
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) => (i % 2 ? one : two).add("a1")),
      );
      assert.ok(results.some((r) => r.status === "fulfilled"));
      const item = JSON.parse(await readFile(one.file("a1"), "utf8"));
      assert.equal(item.envelope.ct, "a1"); // never half of a file
      assert.deepEqual(await queueFiles(root), ["a1.json"]);
    });

    it("makes the final name itself, whole, and an existing queue file is never replaced", async () => {
      noLinks("EISDIR");
      const t = setup();
      await t.add("a1");
      assert.deepEqual(await queueFiles(t.root), ["a1.json"]); // no claim, no temp file
      assert.equal(
        JSON.parse(await readFile(t.file("a1"), "utf8")).envelope.ct,
        "a1",
      );
    });

    it("a write that fails removes only the file this add made", async () => {
      noLinks("EISDIR");
      const t = setup();
      await t.add("a2"); // another attempt, queued already
      const open = fsp.open;
      mock.method(fsp, "open", async (path: string, flags: string) => {
        const handle = await open(path, flags);
        if (String(path).endsWith("a1.json"))
          handle.write = async () => {
            throw new Error("ENOSPC: disk full");
          };
        return handle;
      });
      syncBuiltinESMExports();
      await assert.rejects(t.add("a1"), /disk full/);
      assert.deepEqual(await queueFiles(t.root), ["a2.json"]);
    });

    it("a queue file still being written is left for the next flush, not set aside", async () => {
      noLinks("EISDIR");
      const t = setup();
      await mkdir(join(t.root, "outbox"), { recursive: true });
      await writeFile(t.file("a1"), '{"labKey":"s|x"'); // another window, mid-write
      await t.outbox.flush();
      assert.deepEqual(await queueFiles(t.root), ["a1.json"]);
      assert.deepEqual(t.answers, []);
    });

    it("an add finds a half file a crashed window left and queues the attempt again", async () => {
      noLinks("EISDIR");
      const t = setup();
      await mkdir(join(t.root, "outbox"), { recursive: true });
      await writeFile(t.file("a1"), '{"labKey":"s|x"'); // the window died here
      await ageOf(t.file("a1"));
      await t.add("a1");
      await t.outbox.flush();
      assert.deepEqual(t.answers, ["a1"]);
      assert.deepEqual(await queueFiles(t.root), ["a1.broken"]); // set aside, not lost
    });

    it("an add that finds a whole queue file, or a fresh half one, leaves it alone", async () => {
      noLinks("EISDIR");
      const t = setup();
      await mkdir(join(t.root, "outbox"), { recursive: true });
      await writeFile(t.file("a1"), '{"labKey":"s|x"'); // being written right now
      await t.add("a1");
      assert.equal(await readFile(t.file("a1"), "utf8"), '{"labKey":"s|x"');
    });
  });

  it("a queue file that cannot be read stops neither the others nor that attempt, which can be queued again", async () => {
    const t = setup();
    await t.add("a2");
    await writeFile(t.file("a1"), '{"labKey":"s|x","site":'); // half of a file
    await ageOf(t.file("a1")); // left by a window that is gone, not one still writing
    await t.outbox.flush();
    assert.deepEqual(t.answers, ["a2"]); // the good one was sent
    assert.deepEqual(
      (await readdir(join(t.root, "outbox"))).filter((f) => f !== ".lock"),
      ["a1.broken"], // set aside, not lost
    );
    await t.add("a1"); // the history still says waiting, so it is queued again
    await t.outbox.flush();
    assert.deepEqual(t.answers, ["a2", "a1"]);
  });
});
