import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../api.ts";
import { cluesPart, type CluesModel } from "../clues-html.ts";
import { createClues, wordsAndCode } from "../clues.ts";

const AT = {
  labKey: "s|lab",
  account: "asha",
  site: "https://s",
  courseId: "C",
  lessonId: "L",
  assignmentId: "A",
};
const author = (displayName: string, over: object = {}) => ({
  displayName,
  username: null,
  role: "Student",
  ...over,
});
/** A post as the site sends it. */
const post = (id: string, over: object = {}) => ({
  id,
  author: author("Meera"),
  kind: "comment",
  content: "Print it first.",
  likesCount: 2,
  repliesCount: 0,
  isLiked: false,
  isLocked: false,
  isOwn: false,
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});

/** Clues read from a site that answers as told; `answer` may be changed on the way. */
function make(answer: (path: string, body?: unknown) => unknown) {
  const calls: unknown[][] = [];
  const t = { answer, draws: 0 };
  const clues = createClues({
    changed: () => void t.draws++,
    api: {
      get: async (_site: string, path: string, _s: unknown, who?: string) => {
        calls.push(["get", path, who]);
        return (await t.answer(path)) as never;
      },
      post: async (
        _site: string,
        path: string,
        _s: unknown,
        body?: unknown,
        who?: string,
      ) => {
        calls.push(["post", path, body, who]);
        return (await t.answer(path, body)) as never;
      },
    },
  });
  return Object.assign(t, {
    clues,
    calls,
    view: () => clues.view(AT.labKey, AT.account),
  });
}
const page = (...threads: object[]) => ({ threads, nextCursor: null });
const refuse = (status: number, words?: string) => () => {
  throw new ApiError(status, "x", "X", words);
};

describe("clues: what someone wrote", () => {
  it("keeps the words in sight and covers the code, with the line that names it", () => {
    assert.deepEqual(
      wordsAndCode(
        "I **printed** it first.\nThen `trim()` helped.\n\nMy check **Adds** fails (try 2).\n\nIt uses:\n```js\nadd(1, 2)\n```\n\n**index.js**\n````js\nconst a = `x`;\n```\n````\n\nWhy?",
      ),
      {
        text: "I printed it first.\nThen trim() helped.\n\nMy check Adds fails (try 2).\n\nWhy?",
        code: "It uses:\nadd(1, 2)\n\nindex.js\nconst a = `x`;\n```",
      },
    );
  });
  it("what they have to say is never covered, also when it ends in a colon", () => {
    for (const words of [
      "Those numbers are bytes, not words. Pass an encoding, like this:",
      "It was the encoding.\nLike this:",
    ])
      assert.deepEqual(wordsAndCode(words + "\n```js\nx\n```\n"), {
        text: words,
        code: "x",
      });
  });
  it("a sentence right above some code stays in sight", () => {
    assert.deepEqual(wordsAndCode("I did this\n```\nx\n```\nand it passed"), {
      text: "I did this\n\nand it passed",
      code: "x",
    });
  });
  it("a fence never closed covers the rest", () => {
    assert.deepEqual(wordsAndCode("Look\n```js\nsecret()"), {
      text: "Look",
      code: "secret()",
    });
  });
});

describe("clues: reading them", () => {
  it("asks for this lab's posts only, the most helpful first, as the one signed in", async () => {
    const t = make(() =>
      page(
        post("a", { author: author("Priya", { role: "Instructor" }) }),
        post("b", { kind: "question", isOwn: true, repliesCount: 3 }),
      ),
    );
    assert.deepEqual(t.view(), { state: "idle", list: [], more: false });
    await t.clues.load(AT);
    assert.deepEqual(t.calls, [
      [
        "get",
        "/courses/C/lessons/L/threads?assignmentId=A&sort=popular",
        "asha",
      ],
    ]);
    const [a, b] = t.view().list;
    assert.deepEqual(
      [a!.who, a!.badge, a!.kind, a!.thread],
      ["Priya", "Instructor", "clue", []],
    );
    assert.deepEqual(
      [b!.who, b!.badge, b!.kind, b!.thread],
      ["You", undefined, "question", undefined],
    );
    // Just read, and all here: nothing more is asked for.
    await t.clues.load(AT);
    await t.clues.load(AT, true);
    assert.equal(t.calls.length, 1);
  });

  it("opened again later, new ones go last and answers are counted; nothing on screen moves", async (c) => {
    c.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const t = make(() => ({
      threads: [post("a"), post("b")],
      nextCursor: "n",
    }));
    await t.clues.load(AT);
    c.mock.timers.tick(31_000);
    t.answer = () => page(post("new"), post("b", { repliesCount: 1 }));
    const states: string[] = [];
    const again = t.clues.load(AT);
    states.push(t.view().state);
    await again;
    assert.deepEqual(states, ["ready"]);
    assert.doesNotMatch(String(t.calls[1]![1]), /cursor/);
    assert.deepEqual(
      t.view().list.map((x) => [x.id, x.replies]),
      [
        ["a", 0],
        ["b", 1],
        ["new", 0],
      ],
    );
    // The way to the next ones is kept, and a failure now changes nothing.
    assert.equal(t.view().more, true);
    c.mock.timers.tick(31_000);
    t.answer = refuse(500);
    await t.clues.load(AT);
    assert.equal(t.view().state, "ready");
  });

  it("asks once while they are on their way", async () => {
    const t = make(() => page());
    await Promise.all([t.clues.load(AT), t.clues.load(AT)]);
    assert.equal(t.calls.length, 1);
  });

  it("goes on after the last one, and shows none twice", async () => {
    const t = make(() => ({ threads: [post("a")], nextCursor: "n 1" }));
    await t.clues.load(AT);
    assert.equal(t.view().more, true);
    t.answer = () => page(post("a"), post("b"));
    await t.clues.load(AT, true);
    assert.match(String(t.calls[1]![1]), /&cursor=n\+1$/);
    assert.deepEqual(
      t.view().list.map((c) => c.id),
      ["a", "b"],
    );
    assert.equal(t.view().more, false);
  });

  it("says why they did not come, and can be tried again", async () => {
    const t = make(refuse(0));
    await t.clues.load(AT);
    assert.deepEqual(
      [t.view().state, t.view().why],
      ["failed", "Check your connection, then try again."],
    );
    t.answer = () => page(post("a"));
    await t.clues.load(AT, true);
    assert.deepEqual([t.view().state, t.view().list.length], ["ready", 1]);
  });

  it("an answer for the last lab or account is dropped", async () => {
    let arrive = (_: unknown) => {};
    const t = make(() => new Promise((done) => (arrive = done)));
    const first = t.clues.load(AT);
    t.clues.clear();
    arrive(page(post("a")));
    await first;
    assert.deepEqual(t.view().list, []);
    assert.deepEqual(t.clues.view(AT.labKey, "ravi").list, []);
  });
});

describe("clues: answering one", () => {
  const ready = async (over: object = {}) => {
    const t = make(() => page(post("a", over)));
    await t.clues.load(AT);
    t.calls.length = 0;
    return t;
  };

  it("Helpful shows at once and is taken back when the site refuses", async () => {
    const t = await ready();
    const one = t.view().list[0]!;
    t.answer = () => ({ liked: true });
    const liking = t.clues.like("a");
    assert.deepEqual([one.liked, one.likes], [true, 3]);
    // A second press meanwhile does nothing.
    await Promise.all([liking, t.clues.like("a")]);
    assert.deepEqual(t.calls, [
      [
        "post",
        "/interactions/likes",
        { targetType: "thread", targetId: "a", desiredLiked: true },
        "asha",
      ],
    ]);
    t.answer = refuse(500);
    await t.clues.like("a");
    assert.deepEqual([one.liked, one.likes], [true, 3]);
    assert.match(one.error!, /^That was not saved\. The website had a problem/);
  });

  it("reads the replies each time they are opened, and keeps one sent meanwhile", async () => {
    const t = await ready({ repliesCount: 1 });
    t.answer = () => ({ replies: [post("r", { content: "Yes." })] });
    await Promise.all([t.clues.replies("a"), t.clues.replies("a")]);
    assert.deepEqual(
      t.calls.map((c) => c[1]),
      ["/threads/a/replies?limit=100"],
    );
    const texts = () => t.view().list[0]!.thread!.map((r) => r.text);
    assert.deepEqual(texts(), ["Yes."]);
    let arrive = (_: unknown) => {};
    t.answer = (path) =>
      path.includes("?")
        ? new Promise((done) => (arrive = done))
        : post("mine", { content: "Mine." });
    const again = t.clues.replies("a");
    t.clues.draft("a", "Mine.");
    await t.clues.reply("a");
    arrive({
      replies: [post("r", { content: "Yes." }), post("s", { content: "New." })],
    });
    await again;
    assert.deepEqual(texts(), ["Yes.", "New.", "Mine."]);
    assert.equal(t.view().list[0]!.replies, 3);
  });

  it("sends a reply, shows it, and empties the box", async () => {
    const t = await ready();
    const one = t.view().list[0]!;
    await t.clues.reply("a");
    assert.equal(one.error, "Write your reply first.");
    assert.equal(t.calls.length, 0);
    t.clues.draft("a", " It helped. ");
    t.answer = () => post("r", { content: "It helped.", isOwn: true });
    await Promise.all([t.clues.reply("a"), t.clues.reply("a")]);
    assert.deepEqual(t.calls, [
      ["post", "/threads/a/replies", { content: "It helped." }, "asha"],
    ]);
    assert.deepEqual(
      [one.draft, one.replies, one.thread!.map((r) => [r.who, r.text])],
      ["", 1, [["You", "It helped."]]],
    );
    assert.deepEqual(t.view().told, { n: 1, words: "Your reply is sent." });
    // The same words again count as new.
    t.clues.draft("a", "Again.");
    t.answer = () => post("r2");
    await t.clues.reply("a");
    assert.equal(t.view().told!.n, 2);
  });

  it("a reply on its way is still on its way when the lab is opened again", async () => {
    const t = await ready();
    t.clues.draft("a", "It helped.");
    let arrive = (_: unknown) => {};
    t.answer = () => new Promise((done) => (arrive = done));
    const sending = t.clues.reply("a");
    t.clues.clear();
    t.answer = () => page(post("a"));
    await t.clues.load(AT);
    const one = t.view().list[0]!;
    assert.deepEqual([one.draft, one.sending], ["It helped.", true]);
    t.calls.length = 0;
    await t.clues.reply("a");
    assert.equal(t.calls.length, 0);
    arrive(post("r"));
    await sending;
    assert.deepEqual([one.draft, one.sending], ["", false]);
  });

  it("a reply that did not go out is kept, also over another lab, for its writer only", async () => {
    const t = await ready();
    t.clues.draft("a", "It helped.");
    t.answer = refuse(403, "This is locked.");
    await t.clues.reply("a");
    assert.equal(
      t.view().list[0]!.error,
      "Your reply was not sent. This is locked.",
    );
    t.answer = () => page(post("a"));
    t.clues.clear();
    await t.clues.load(AT);
    assert.equal(t.view().list[0]!.draft, "It helped.");
    await t.clues.load({ ...AT, account: "ravi" });
    assert.equal(t.clues.view(AT.labKey, "ravi").list[0]!.draft, "");
  });

  it("one just shared is on top, and not listed again", async () => {
    const t = await ready();
    t.clues.add(AT.labKey, "asha", post("mine", { isOwn: true }) as never);
    assert.deepEqual(
      t.view().list.map((c) => [c.id, c.who]),
      [
        ["mine", "You"],
        ["a", "Meera"],
      ],
    );
    assert.equal(t.view().told!.words, "Your clue is shared.");
    t.clues.add("s|other", "asha", post("x") as never);
    assert.equal(t.view().list.length, 2);
  });

  it("an id that is not on screen does nothing", async () => {
    const t = await ready();
    await t.clues.like("b");
    await t.clues.reply("b");
    await t.clues.replies("b");
    t.clues.draft("b", "x");
    assert.equal(t.calls.length, 0);
  });
});

describe("clues: how they are drawn", () => {
  const one = {
    id: "a",
    who: "<Meera>",
    at: "2026-01-01T00:00:00Z",
    text: "Use <b>",
    code: "secret(1 < 2)",
    kind: "clue" as const,
    likes: 1,
    liked: true,
    replies: 2,
    locked: false,
    draft: "",
  };
  const html = (over: Partial<CluesModel> = {}) =>
    cluesPart({
      state: "ready",
      list: [one],
      more: false,
      signedOut: false,
      canClue: true,
      canAsk: true,
      ...over,
    });

  it("every word is text, and the code is covered until it is opened", () => {
    const out = html();
    assert.match(out, /<b>&lt;Meera&gt;<\/b>/);
    assert.match(out, /Use &lt;b&gt;/);
    assert.match(
      out,
      /data-open="code-a" aria-expanded="false">.*?Show the code in this clue.*?<\/button><div class="out" hidden>secret\(1 &lt; 2\)<\/div>/,
    );
    assert.match(out, /aria-pressed="true">.*?<span>Helpful 1<\/span>/);
    assert.match(out, /<span>2 replies<\/span>/);
  });

  it("the replies are asked for only from inside their closed box", () => {
    assert.match(
      html(),
      /id="re-a" hidden><p class="sec" data-wait="a">Loading the replies…/,
    );
    const read = html({
      list: [{ ...one, thread: [{ ...one, id: "r", text: "Yes" }] }],
    });
    assert.doesNotMatch(read, /data-wait/);
    assert.match(read, /id="reply-a"[^>]*maxlength="5000"/);
    assert.match(read, /Show the code in this reply/);
    assert.doesNotMatch(
      html({ list: [{ ...one, thread: [], locked: true }] }),
      /<textarea/,
    );
  });

  it("the buttons stay first while the clues are on their way, missing or failed", () => {
    for (const [over, words] of [
      [{ state: "idle" }, /data-wait="clues">Loading the clues…/],
      [{ state: "loading" }, /<p class="sec">Loading the clues…/],
      [{ state: "ready" }, /No clues here yet\. You can share the first one\./],
      [
        { state: "failed", why: "Check your connection, then try again." },
        /Could not load the clues\. Check your connection, then try again\..*data-type="clues"/,
      ],
    ] as const) {
      const out = html({ list: [], ...over });
      assert.match(
        out,
        /<h2 class="t">Clues from your class<\/h2><div class="acts"><button[^>]*data-type="clue"/,
      );
      assert.match(out, words);
      assert.ok(out.search(words) > out.indexOf("Ask a question"));
    }
  });

  it("the button for more stays while they come, so the keyboard keeps its place", () => {
    assert.match(
      html({ state: "loading", more: true }),
      /data-type="clues" disabled>Loading…</,
    );
  });

  it("offers only what the course allows, and nothing when signed out", () => {
    assert.doesNotMatch(html({ canClue: false }), /Share a clue/);
    assert.match(html({ canClue: false, list: [] }), /Nothing here yet\./);
    assert.doesNotMatch(html({ canAsk: false }), /Ask a question/);
    const out = html({ signedOut: true, list: [], state: "idle" });
    assert.match(out, /Sign in to read them and to share yours\./);
    assert.doesNotMatch(out, /<button|data-wait/);
  });
});
