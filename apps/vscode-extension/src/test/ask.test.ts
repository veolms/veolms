import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError, WrongAccountError } from "../api.ts";
import {
  askPost,
  askThreadUrl,
  createAskSession,
  postQuestion,
} from "../ask.ts";

const check = (over: object = {}) => ({
  id: "c1",
  name: "adds two numbers",
  hidden: false,
  passed: false,
  ms: 1,
  ...over,
});
const about = (over: object = {}) => ({
  labTitle: "Add two numbers",
  attempt: 2,
  result: check({ expected: "5", actual: "4", call: "add(2, 3)" }),
  showHiddenInputs: false,
  files: [{ path: "add.js", content: "export const add = () => 4;" }],
  ...over,
});
/** What is posted. */
const post = (over: object = {}, text = "Why 4?", code = true) => {
  const p = askPost(about(over), text, code);
  assert.ok("content" in p);
  return p;
};
const hiddenResult = check({
  hidden: true,
  message: "Expected 42, got 41",
  expected: "42",
  actual: "41",
  call: "add(40, 2)",
});

describe("askPost", () => {
  it("starts with the learner's question, then the check and the code", () => {
    const { title, content } = post();
    assert.equal(title, "Help with Add two numbers: adds two numbers");
    assert.match(
      content,
      /^Why 4\?\n\nMy check \*\*adds two numbers\*\* fails \(try 2\)\./,
    );
    assert.match(content, /It uses:\n```js\nadd\(2, 3\)\n```/);
    assert.match(content, /Should be:\n```js\n5\n```/);
    assert.match(content, /I got:\n```js\n4\n```/);
    assert.match(content, /\*\*add\.js\*\*\n```js\nexport const add/);
  });
  it("lays out long values, one part per line", () => {
    const message = `Expected {"status":200,"body":{"ok":true}}, got {"status":404}.`;
    const { content } = post({ result: check({ message }) });
    assert.match(content, /Should be:\n```js\n\{\n {2}"?status"?: 200,\n/);
  });
  it("keeps the learner's own folder, and so their name, out of what the class reads", () => {
    const shown = (home: string, actual: string) =>
      askPost(
        about({ result: check({ expected: "'Hi'", actual }) }),
        "Why?",
        true,
        "question",
        home,
      );
    const has = (home: string, actual: string, want: string) => {
      const p = shown(home, actual);
      assert.ok("content" in p && p.content.includes(want), JSON.stringify(p));
      assert.ok(!/asha/i.test(p.content));
    };
    const win = "C:\\Users\\Asha Rao";
    has(win, `'Hi ${win}\\Temp\\index.js!'`, "'Hi ~\\Temp\\index.js!'");
    has(win, "'Hi C:\\\\Users\\\\Asha Rao\\\\a.js'", "~\\\\a.js");
    has(win, "'file:///c:/Users/Asha%20Rao/a.js'", "file:///~/a.js");
    has("/home/asha", "'/home/asha'", "'~'");
    // A folder that only starts the same, and a home that is no folder of its own, change nothing.
    for (const [home, value] of [
      ["/home/dev", "'/home/devices/a.js'"],
      ["/", "'/tmp/a.js'"],
      ["", "'/tmp/a.js'"],
    ] as const) {
      const p = shown(home, value);
      assert.ok("content" in p && p.content.includes(value));
    }
  });
  it("leaves the code out when the learner says so", () => {
    assert.doesNotMatch(post({}, "Why?", false).content, /add\.js/);
  });
  it("shows a hidden check by name only", () => {
    const { content } = post({ result: hiddenResult });
    assert.match(content, /It is a hidden check\./);
    for (const secret of ["42", "41", "add(40"])
      assert.ok(!content.includes(secret), secret);
  });
  it("shows a hidden check's details when the lab allows it", () => {
    const { content } = post({ result: hiddenResult, showHiddenInputs: true });
    for (const shown of ["42", "41", "add(40, 2)"])
      assert.ok(content.includes(shown));
  });
  it("uses a longer fence than any backticks in the code", () => {
    assert.match(
      post({ files: [{ path: "a.md", content: "x ``` y" }] }).content,
      /````\nx ``` y\n````/,
    );
  });
  it("cuts later files to stay within 20 000 characters", () => {
    const { content } = post(
      {
        result: check({ message: "m".repeat(50000) }),
        files: [
          { path: "a.js", content: "a".repeat(30000) },
          { path: "b.js", content: "b" },
        ],
      },
      "q".repeat(5000),
    );
    assert.ok(content.length <= 20000);
    assert.ok(content.endsWith("(The rest of the code was cut to fit.)"));
    assert.ok(!content.includes("**b.js**"));
  });
  it("keeps the title short and on one line", () => {
    assert.equal(
      post({ labTitle: "A\nB", result: check({ name: "x\n\ny" }) }).title,
      "Help with A B: x y",
    );
    assert.equal(post({ labTitle: "t".repeat(500) }).title?.length, 200);
  });
  it("a clue is the words, with the code only if it is put in, and no title", () => {
    const clue = { ...about(), result: undefined };
    assert.deepEqual(askPost(clue, " Print it. ", false, "clue"), {
      content: "Print it.",
    });
    const withCode = askPost(clue, "Print it.", true, "clue");
    assert.ok("content" in withCode);
    assert.match(withCode.content, /^Print it\.\n\n\*\*add\.js\*\*\n```js\n/);
    assert.deepEqual(askPost(clue, " ", true, "clue"), {
      error: "Write your clue first.",
    });
  });
  it("a question with no failing check names the lab only", () => {
    const { title, content } = post({ result: undefined }, "Why?", false);
    assert.deepEqual([title, content], ["Help with Add two numbers", "Why?"]);
  });
  it("asks for a question when there is none", () => {
    assert.deepEqual(askPost(about(), " \n ", true), {
      error: "Write your question first.",
    });
  });
});

describe("postQuestion", () => {
  const at = {
    site: "https://s",
    courseId: "C",
    lessonId: "L",
    account: "A",
  };
  const draft = { title: "T", content: "body" };
  function deps(post: () => Promise<unknown>, accounts: string[]) {
    const calls: unknown[][] = [];
    let i = 0;
    return {
      calls,
      deps: {
        api: {
          account: async () => accounts[Math.min(i++, accounts.length - 1)],
          post: async (...a: unknown[]) => {
            calls.push(a);
            return post() as never;
          },
        },
      },
    };
  }
  it("sends the question as the drafting account", async () => {
    const t = deps(async () => ({ id: "th1" }), ["A"]);
    assert.deepEqual(await postQuestion(t.deps, at, draft), {
      thread: { id: "th1" },
    });
    assert.equal(t.calls[0]![1], "/courses/C/lessons/L/threads");
    assert.deepEqual(t.calls[0]![3], {
      courseId: "C",
      lessonId: "L",
      kind: "question",
      title: "T",
      content: "body",
      visibility: "public",
    });
    assert.equal(t.calls[0]![4], "A");
  });
  it("asks about the problem itself where the lesson refuses it, and never as a lesson's post", async () => {
    const lab = { ...at, labId: "Q" };
    let sent = 0;
    const refuse = () =>
      new ApiError(409, "x", "ASK_ABOUT_QUESTION", "Please update.");
    let t = deps(async () => {
      if (sent++ === 0) throw refuse();
      return { id: "th2" };
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, lab, draft), {
      thread: { id: "th2" },
      assignmentId: "Q",
    });
    assert.equal(t.calls[1]![1], "/coding-assignments/Q/threads");
    assert.deepEqual(t.calls[1]![3], {
      kind: "question",
      title: "T",
      content: "body",
      visibility: "public",
    });
    assert.equal(t.calls[1]![4], "A");

    // Posts are closed there: the reason is shown, and the draft stays.
    sent = 0;
    t = deps(async () => {
      if (sent++ === 0) throw refuse();
      throw new ApiError(409, "x", "DISCUSSION_CLOSED", "Not right now.");
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, lab, draft), {
      error: "Not right now.",
    });
  });

  it("a clue goes out as a comment on its lab", async () => {
    const t = deps(async () => ({ id: "th1" }), ["A"]);
    await postQuestion(
      t.deps,
      { ...at, assignmentId: "lab" },
      { content: "body" },
      "clue",
    );
    assert.deepEqual(t.calls[0]![3], {
      courseId: "C",
      lessonId: "L",
      assignmentId: "lab",
      kind: "comment",
      content: "body",
      visibility: "public",
    });
  });
  it("a clue for a lab that takes none says so, and that it is kept", async () => {
    const t = deps(async () => {
      throw new ApiError(409, "x", "ASK_ABOUT_QUESTION", "Please update.");
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, at, draft, "clue"), {
      error: "Clues are not taken for this lab. Your clue is kept here.",
    });
  });
  it("shows the server's words for a refusal", async () => {
    const t = deps(async () => {
      throw new ApiError(403, "x", "FORBIDDEN", "Join the course first.");
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, at, draft), {
      error: "Join the course first.",
    });
  });
  it("says when it is offline, and falls back to a plain message", async () => {
    let t = deps(async () => {
      throw new ApiError(0, "x");
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, at, draft), {
      error: "Sending needs the internet. Your question is kept here.",
    });
    t = deps(async () => {
      throw new ApiError(500, "x");
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, at, draft), {
      error: "Could not send your question. Try again.",
    });
  });
  it("sends nothing when the account changed before sending", async () => {
    const t = deps(async () => {
      throw new WrongAccountError("https://s");
    }, ["A"]);
    assert.equal(await postQuestion(t.deps, at, draft), undefined);
  });
  it("drops the reply when the account changed meanwhile", async () => {
    const t = deps(async () => ({ id: "th1" }), ["B"]);
    assert.equal(await postQuestion(t.deps, at, draft), undefined);
  });
});

describe("createAskSession", () => {
  const at = { site: "https://s", courseId: "C", lessonId: "L" };
  const Q = "Why?";
  function make(accounts: string[], post: () => Promise<unknown>) {
    let i = 0;
    let sent = 0;
    const session = createAskSession({
      api: {
        account: async () => accounts[Math.min(i++, accounts.length - 1)],
        post: async () => {
          sent++;
          return post() as never;
        },
      },
      changed: () => {},
    });
    return { session, sent: () => sent };
  }
  /** The page opened, with this written in it. */
  const write = (t: ReturnType<typeof make>, text = Q, who = "A") => {
    t.session.begin("lab", who, about());
    t.session.edit("lab", who, { text });
  };
  it("opens with an empty box, and why the code is missing if it could not be read", () => {
    const t = make(["A"], async () => ({ id: "x" }));
    t.session.begin("lab", "A", about(), "Your code could not be read.");
    const v = t.session.view("lab", "A")!;
    assert.equal(v.text, "");
    assert.equal(v.code, true);
    assert.equal(v.error, "Your code could not be read.");
  });
  it("back to the lab keeps the words; asking again shows them with today's check", () => {
    const t = make(["A"], async () => ({ id: "x" }));
    write(t);
    t.session.edit("lab", "A", { code: false });
    t.session.close("lab");
    assert.equal(t.session.view("lab", "A")?.closed, true);
    t.session.begin("lab", "A", about({ attempt: 3 }));
    const v = t.session.view("lab", "A")!;
    assert.deepEqual(
      [v.closed, v.text, v.code, v.about.attempt],
      [undefined, Q, false, 3],
    );
  });
  it("R-T18: B never sees A's words, B asking does not overwrite them, A gets them back", () => {
    const t = make(["A"], async () => ({ id: "x" }));
    write(t, "A asks");
    assert.equal(t.session.view("lab", "B"), undefined);
    write(t, "B asks", "B");
    assert.equal(t.session.view("lab", "A")?.text, "A asks");
    assert.equal(t.session.view("lab", "B")?.text, "B asks");
  });
  it("posts what was written and shows the thread; going back is then done with it", async () => {
    const t = make(["A"], async () => ({ id: "th1" }));
    write(t);
    await t.session.post("lab", "A", at);
    assert.deepEqual(t.session.view("lab", "A")?.posted, { threadId: "th1" });
    assert.equal(t.sent(), 1);
    t.session.close("lab");
    assert.equal(t.session.view("lab", "A"), undefined);
  });
  it("a question that went to the problem itself is no clue: its page stays, and knows the problem", async () => {
    const shared: unknown[] = [];
    let sent = 0;
    const session = createAskSession({
      api: {
        account: async () => "A",
        post: async () => {
          if (sent++ === 0)
            throw new ApiError(
              409,
              "x",
              "ASK_ABOUT_QUESTION",
              "Please update.",
            );
          return { id: "th2" } as never;
        },
      },
      changed: () => {},
      shared: (...a) => void shared.push(a),
    });
    session.begin("lab", "A", about({}));
    session.edit("lab", "A", { text: "Why?" });
    // The outline is from before the course became a challenge's.
    await session.post("lab", "A", { ...at, labId: "Q", assignmentId: "Q" });
    assert.deepEqual(session.view("lab", "A")?.posted, {
      threadId: "th2",
      assignmentId: "Q",
    });
    assert.deepEqual(shared, []);
  });
  it("a clue leaves the code out at first; once shared it is handed on and its page is done", async () => {
    const shared: unknown[][] = [];
    const session = createAskSession({
      kind: "clue",
      api: {
        account: async () => "A",
        post: async () => ({ id: "th1" }) as never,
      },
      changed: () => {},
      shared: (...a) => void shared.push(a),
    });
    session.begin("lab", "A", about({ result: undefined }));
    assert.equal(session.view("lab", "A")?.code, false);
    session.edit("lab", "A", { text: "Print it." });
    await session.post("lab", "A", { ...at, assignmentId: "x" });
    assert.deepEqual(shared, [["lab", "A", { id: "th1" }]]);
    assert.equal(session.view("lab", "A"), undefined);
  });
  it("R-T12: another account at Post sends nothing, says so, and keeps the words under their own account", async () => {
    const t = make(["B"], async () => ({ id: "th1" }));
    write(t);
    await t.session.post("lab", "A", at);
    assert.equal(t.sent(), 0);
    const v = t.session.view("lab", "A");
    assert.equal(
      v?.error,
      "You switched accounts. Your question was not sent.",
    );
    assert.equal(v?.text, Q);
    assert.equal(v?.busy, false);
    assert.equal(t.session.view("lab", "B"), undefined);
  });
  it("a reply after a switch never shows a thread, and the words are kept", async () => {
    const t = make(["A", "B"], async () => ({ id: "th1" }));
    write(t);
    await t.session.post("lab", "A", at);
    const v = t.session.view("lab", "A");
    assert.equal(v?.posted, undefined);
    assert.equal(v?.text, Q);
    assert.match(v?.error ?? "", /switched accounts/);
  });
  it("pressing Post twice at once sends one question", async () => {
    const t = make(["A"], async () => ({ id: "th1" }));
    write(t);
    await Promise.all([
      t.session.post("lab", "A", at),
      t.session.post("lab", "A", at),
    ]);
    assert.equal(t.sent(), 1);
  });
  it("an empty question is explained and nothing is sent", async () => {
    const t = make(["A"], async () => ({ id: "th1" }));
    write(t, " ");
    await t.session.post("lab", "A", at);
    assert.match(t.session.view("lab", "A")?.error ?? "", /Write your/);
    assert.equal(t.sent(), 0);
  });
  it("a refusal is shown and the words kept", async () => {
    const t = make(["A"], async () => {
      throw new ApiError(403, "x", "FORBIDDEN", "Join the course first.");
    });
    write(t);
    await t.session.post("lab", "A", at);
    const v = t.session.view("lab", "A");
    assert.equal(v?.error, "Join the course first.");
    assert.deepEqual([v?.busy, v?.text], [false, Q]);
  });
  it("back to the lab while it is on its way: how it went is still shown", async () => {
    let release!: (v: unknown) => void;
    const t = make(["A"], () => new Promise((r) => (release = r)));
    write(t);
    const p = t.session.post("lab", "A", at);
    await new Promise((r) => setImmediate(r));
    t.session.close("lab");
    release({ id: "th1" });
    await p;
    const v = t.session.view("lab", "A");
    assert.deepEqual([v?.closed, v?.posted], [false, { threadId: "th1" }]);
  });
  it("opened again while it is on its way, the page shows, and nothing is sent twice", async () => {
    let release!: (v: unknown) => void;
    const t = make(["A"], () => new Promise((r) => (release = r)));
    write(t);
    const p = t.session.post("lab", "A", at);
    await new Promise((r) => setImmediate(r));
    t.session.close("lab");
    t.session.begin("lab", "A", about());
    const v = t.session.view("lab", "A");
    assert.deepEqual([v?.closed, v?.busy, v?.text], [false, true, Q]);
    release({ id: "th1" });
    await p;
    assert.equal(t.sent(), 1);
  });
});

describe("askThreadUrl", () => {
  it("opens the thread and its comment, as the website does", () => {
    assert.equal(
      askThreadUrl("https://s", "my-course", "3", { threadId: "th 1" }),
      "https://s/learn/my-course/lecture-3?thread=th%201&focus=comment",
    );
    assert.equal(
      askThreadUrl("https://s", "my-course", "3", {
        threadId: "th1",
        assignmentId: "Q",
      }),
      "https://s/practice/my-course/Q?panel=discussion&thread=th1",
    );
  });
});
