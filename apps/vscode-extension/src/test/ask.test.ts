import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError, WrongAccountError } from "../api.ts";
import {
  askDraft,
  askThreadUrl,
  createAskSession,
  postQuestion,
  readDraft,
} from "../ask.ts";

const check = (over: object = {}) => ({
  id: "c1",
  name: "adds two numbers",
  hidden: false,
  passed: false,
  ms: 1,
  ...over,
});
const input = (over: object = {}) => ({
  labTitle: "Add two numbers",
  attempt: 2,
  result: check({ expected: "5", actual: "4", call: "add(2, 3)" }),
  showHiddenInputs: false,
  files: [{ path: "add.js", content: "export const add = () => 4;" }],
  ...over,
});
const hiddenResult = check({
  hidden: true,
  message: "Expected 42, got 41",
  expected: "42",
  actual: "41",
  call: "add(40, 2)",
});

describe("askDraft", () => {
  it("shows a visible check's expected and got, and the code", () => {
    const d = askDraft(input());
    assert.match(d, /^# Help with Add two numbers: adds two numbers\n/);
    assert.match(d, /My check \*\*adds two numbers\*\* fails \(attempt 2\)\./);
    assert.match(d, /Expected: 5/);
    assert.match(d, /Got: 4/);
    assert.match(d, /add\(2, 3\)/);
    assert.match(d, /\*\*add\.js\*\*\n```js\nexport const add/);
  });
  it("shows a hidden check by name only", () => {
    const d = askDraft(input({ result: hiddenResult }));
    assert.match(d, /adds two numbers/);
    assert.match(d, /It is a hidden check\./);
    for (const secret of ["42", "41", "add(40"])
      assert.ok(!d.includes(secret), secret);
  });
  it("shows a hidden check's details when the lab allows it", () => {
    const d = askDraft(input({ result: hiddenResult, showHiddenInputs: true }));
    for (const shown of ["42", "41", "add(40, 2)"])
      assert.ok(d.includes(shown));
  });
  it("uses a longer fence than any backticks in the code", () => {
    const d = askDraft(
      input({ files: [{ path: "a.md", content: "x ``` y" }] }),
    );
    assert.match(d, /````\nx ``` y\n````/);
  });
  it("cuts later files to stay within 20 000 characters", () => {
    const d = askDraft(
      input({
        files: [
          { path: "a.js", content: "a".repeat(30000) },
          { path: "b.js", content: "b" },
        ],
      }),
    );
    assert.ok(d.length <= 20000);
    assert.ok(d.includes("(The rest of the code was cut to fit.)"));
    assert.ok(d.endsWith("\n\nWhat am I missing?"));
    assert.ok(!d.includes("**b.js**"));
  });
  it("ends with the plain question, and the draft still reads back", () => {
    const d = askDraft(input());
    assert.ok(d.endsWith("\n\nWhat am I missing?"));
    assert.ok("title" in readDraft(d));
  });
  it("caps the title at 200 characters", () => {
    const d = askDraft(input({ labTitle: "t".repeat(500) }));
    assert.ok(d.split("\n")[0]!.length <= 200);
  });
});

describe("askDraft limits", () => {
  it("cuts a very long message so the draft is still sendable", () => {
    const d = askDraft(
      input({ result: check({ message: "m".repeat(50000) }) }),
    );
    assert.ok(d.includes("(cut)"));
    assert.ok("title" in readDraft(d));
  });
  it("keeps the title on one line", () => {
    const d = askDraft(
      input({ labTitle: "A\nB", result: check({ name: "x\n\ny" }) }),
    );
    assert.equal(d.split("\n")[0], "# Help with A B: x y");
  });
});

describe("readDraft", () => {
  it("round-trips the title", () => {
    const r = readDraft(askDraft(input()));
    assert.ok("title" in r);
    assert.equal(r.title, "Help with Add two numbers: adds two numbers");
    assert.match(r.content, /^My check/);
  });
  it("a draft with no # title line is all question, under a plain title", () => {
    assert.deepEqual(readDraft("no hash\nbody"), {
      title: "Help with a lab check",
      content: "no hash\nbody",
    });
  });
  it("explains a long title, an empty body and a long body", () => {
    assert.deepEqual(readDraft(`# ${"t".repeat(300)}\nbody`), {
      error: "Keep the title under 255 characters.",
    });
    assert.deepEqual(readDraft("#\nbody"), {
      error: "Write a title after the #.",
    });
    assert.deepEqual(readDraft("# Title\n  \n"), {
      error: "Write your question first.",
    });
    assert.deepEqual(readDraft(`# T\n${"x".repeat(20001)}`), {
      error:
        "Your question is too long. Make it shorter than 20,000 characters.",
    });
  });
});

describe("postQuestion", () => {
  const at = {
    site: "https://s",
    courseId: "C",
    lessonId: "L",
    assignmentId: "Q",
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
      threadId: "th1",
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
    let sent = 0;
    const refuse = () =>
      new ApiError(409, "x", "ASK_ABOUT_QUESTION", "Please update.");
    let t = deps(async () => {
      if (sent++ === 0) throw refuse();
      return { id: "th2" };
    }, ["A"]);
    assert.deepEqual(await postQuestion(t.deps, at, draft), {
      threadId: "th2",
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
    assert.deepEqual(await postQuestion(t.deps, at, draft), {
      error: "Not right now.",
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
      error: "Sending needs the internet. Your draft is kept.",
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
  const at = {
    site: "https://s",
    courseId: "C",
    lessonId: "L",
    assignmentId: "Q",
  };
  const POST = "# T\n\nbody";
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
  it("a draft that starts with an error shows it (the code could not be read)", () => {
    const t = make(["A"], async () => ({ id: "x" }));
    t.session.begin("lab", "A", POST, "Your code could not be read.");
    assert.equal(
      t.session.view("lab", "A")?.error,
      "Your code could not be read.",
    );
  });
  it("keeps an unposted draft when asked again by the same account", () => {
    const t = make(["A"], async () => ({ id: "x" }));
    t.session.begin("lab", "A", POST);
    t.session.edit("lab", "A", "# T\n\nedited");
    t.session.begin("lab", "A", POST);
    assert.equal(t.session.view("lab", "A")?.text, "# T\n\nedited");
  });
  it("R-T18: B never sees A's draft, B asking does not overwrite it, A gets it back", () => {
    const t = make(["A"], async () => ({ id: "x" }));
    t.session.begin("lab", "A", "# A\n\nA code");
    assert.equal(t.session.view("lab", "B"), undefined);
    t.session.begin("lab", "B", "# B\n\nB code");
    t.session.edit("lab", "B", "# B\n\nedited");
    t.session.cancel("lab", "B");
    assert.equal(t.session.view("lab", "A")?.text, "# A\n\nA code");
    assert.equal(t.session.view("lab", "B"), undefined);
  });
  it("posts the edited text and shows the thread", async () => {
    const t = make(["A"], async () => ({ id: "th1" }));
    t.session.begin("lab", "A", "# Old\n\nold");
    t.session.edit("lab", "A", POST);
    await t.session.post("lab", "A", at);
    assert.deepEqual(t.session.view("lab", "A")?.posted, { threadId: "th1" });
    assert.equal(t.sent(), 1);
  });
  it("R-T12: another account at Post sends nothing, says so, and keeps the draft under its own account", async () => {
    const t = make(["B"], async () => ({ id: "th1" }));
    t.session.begin("lab", "A", POST);
    await t.session.post("lab", "A", at);
    assert.equal(t.sent(), 0);
    const v = t.session.view("lab", "A");
    assert.equal(v?.error, "You switched accounts. Your draft was not sent.");
    assert.equal(v?.text, POST);
    assert.equal(v?.busy, false);
    assert.equal(t.session.view("lab", "B"), undefined);
  });
  it("a reply after a switch never shows a thread, and the draft is kept", async () => {
    const t = make(["A", "B"], async () => ({ id: "th1" }));
    t.session.begin("lab", "A", POST);
    await t.session.post("lab", "A", at);
    const v = t.session.view("lab", "A");
    assert.equal(v?.posted, undefined);
    assert.equal(v?.text, POST);
    assert.match(v?.error ?? "", /switched accounts/);
  });
  it("pressing Post twice at once sends one question", async () => {
    const t = make(["A"], async () => ({ id: "th1" }));
    t.session.begin("lab", "A", POST);
    await Promise.all([
      t.session.post("lab", "A", at),
      t.session.post("lab", "A", at),
    ]);
    assert.equal(t.sent(), 1);
  });
  it("a missing title or text is explained and nothing is sent", async () => {
    const t = make(["A"], async () => ({ id: "th1" }));
    t.session.begin("lab", "A", `# ${"t".repeat(300)}\nbody`);
    await t.session.post("lab", "A", at);
    assert.match(t.session.view("lab", "A")?.error ?? "", /title/);
    assert.equal(t.sent(), 0);
  });
  it("a refusal is shown and the draft kept; Cancel throws the draft away", async () => {
    const t = make(["A"], async () => {
      throw new ApiError(403, "x", "FORBIDDEN", "Join the course first.");
    });
    t.session.begin("lab", "A", POST);
    await t.session.post("lab", "A", at);
    assert.equal(t.session.view("lab", "A")?.error, "Join the course first.");
    assert.equal(t.session.view("lab", "A")?.busy, false);
    t.session.cancel("lab", "A");
    assert.equal(t.session.view("lab", "A"), undefined);
  });
  it("Cancel while sending: the late reply does not bring the draft back", async () => {
    let release!: (v: unknown) => void;
    const t = make(["A"], () => new Promise((r) => (release = r)));
    t.session.begin("lab", "A", POST);
    const p = t.session.post("lab", "A", at);
    await new Promise((r) => setImmediate(r));
    t.session.cancel("lab", "A");
    release({ id: "th1" });
    await p;
    assert.equal(t.session.view("lab", "A"), undefined);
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
