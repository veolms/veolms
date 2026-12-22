import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { describe, it } from "node:test";

import type { LearnerQuizAttempt, QuizResult } from "@veolms/contracts";

import type { QuizSession } from "../quiz-model.ts";
import {
  parseQuizStripMessage,
  quizStripHtml,
  type QuizStripModel,
} from "../quiz-strip-html.ts";
import { growSteps, isReading, QUIZ_STRIP_MIN_HEIGHT } from "../quiz-fit.ts";

type Question = LearnerQuizAttempt["questions"][number];
const uid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const question = (
  n: number,
  questionType: Question["questionType"] = "single_choice",
  prompt = `Q${n}`,
): Question => ({
  id: uid(n),
  questionType,
  prompt,
  points: 1,
  importance: 1,
  options: [1, 2, 3, 4].map((o) => ({ id: uid(n * 10 + o), text: `opt${o}` })),
});
const session = (
  questions: Question[],
  over: Partial<QuizSession> = {},
): QuizSession => ({
  attemptId: uid(999),
  questions,
  index: 0,
  answers: {},
  ...over,
});
type QuestionModel = Extract<QuizStripModel, { kind: "question" }>;
const asked = (
  s: QuizSession,
  over: Partial<QuestionModel> = {},
): QuestionModel => ({
  kind: "question",
  session: s,
  saving: false,
  canRun: false,
  confirming: false,
  history: [],
  ...over,
});
const html = (m: QuizStripModel) => quizStripHtml(m, "N0NCE", "vscode-cdn");
const result = (over: Partial<QuizResult> = {}): QuizResult => ({
  attemptId: uid(999),
  attemptNumber: 1,
  score: 1,
  maxScore: 2,
  percentage: 50,
  passPercentage: 50,
  previousAttempt: null,
  passed: false,
  status: "submitted",
  feedbackMode: "after_submit",
  ...over,
});
const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("quizStripHtml: question", () => {
  it("draws one numbered button per option, with the option text escaped", () => {
    const q = question(1);
    q.options[0]!.text = "<b>bold</b>";
    const page = html(asked(session([q, question(2)])));
    assert.equal(count(page, 'data-type="pick"'), 4);
    for (const n of [1, 2, 3, 4]) assert.ok(page.includes(`data-n="${n}"`));
    assert.ok(page.includes("&lt;b&gt;bold&lt;/b&gt;"));
    assert.ok(!page.includes("<b>bold"));
  });

  it("marks the picked option as pressed", () => {
    const q = question(1);
    const page = html(
      asked(
        session([q], {
          answers: { [q.id]: { selectedOptionIds: [q.options[1]!.id] } },
        }),
      ),
    );
    assert.equal(count(page, 'aria-pressed="true"'), 1);
    assert.equal(count(page, 'aria-pressed="false"'), 3);
    assert.match(page, /data-n="2"[^>]*aria-pressed="true"/);
  });

  it("shows prompt text without the code block, and only code spans get a tag", () => {
    const page = html(
      asked(
        session([
          question(
            1,
            "single_choice",
            "Use `x < 1` <i>now</i>\n```js\nlog(1)\n```",
          ),
        ]),
      ),
    );
    assert.ok(page.includes("<code>x &lt; 1</code>"));
    assert.ok(page.includes("&lt;i&gt;now&lt;/i&gt;"));
    assert.ok(!page.includes("log(1)"));
  });

  it("shows Run this code only when it can run", () => {
    const s = session([question(1)]);
    assert.ok(!html(asked(s)).includes("Run this code"));
    assert.ok(html(asked(s, { canRun: true })).includes("Run this code"));
    assert.ok(html(asked(s, { canRun: true })).includes('data-type="run"'));
  });

  it("the last question offers Submit quiz and counts unanswered ones", () => {
    const qs = [question(1), question(2), question(3)];
    const s = session(qs, {
      index: 2,
      answers: { [uid(1)]: { selectedOptionIds: [uid(11)] } },
    });
    const page = html(asked(s));
    assert.ok(page.includes("Submit quiz"));
    assert.ok(page.includes("2 questions not answered"));
    assert.ok(!page.includes('data-type="next"'));
    assert.ok(page.includes('data-type="back"'));
    const first = html(asked(session(qs)));
    assert.ok(first.includes('data-type="next"'));
    assert.ok(!first.includes("Submit quiz"));
    assert.ok(!first.includes('data-type="back"'));
  });

  it("says nothing about unanswered when everything is answered", () => {
    const q = question(1);
    const s = session([q], {
      answers: { [q.id]: { selectedOptionIds: [q.options[0]!.id] } },
    });
    assert.ok(!html(asked(s)).includes("not answered"));
  });

  it("asks before submitting with gaps, and Submit anyway sends submit", () => {
    const s = session([question(1), question(2)], { index: 1 });
    const page = html(asked(s, { confirming: true }));
    assert.ok(page.includes("Submit with 2 not answered?"));
    assert.ok(page.includes("Submit anyway"));
    assert.match(page, /data-type="submit"[^>]*>[^<]*Submit anyway/);
    assert.ok(!html(asked(s)).includes("Submit anyway"));
  });

  it("a short answer question has a labelled text box and no buttons", () => {
    const q = question(1, "short_answer");
    q.options = [];
    const s = session([q], {
      answers: {
        [q.id]: { selectedOptionIds: [], textResponse: "a <b> & c" },
      },
    });
    const page = html(asked(s));
    assert.equal(count(page, 'data-type="pick"'), 0);
    assert.match(page, /<label[^>]*for="answer"[^>]*>Your answer<\/label>/);
    assert.match(
      page,
      /<textarea[^>]*id="answer"[^>]*>a &lt;b&gt; &amp; c<\/textarea>/,
    );
  });

  it("shows that a pick is being saved, and a progress line", () => {
    const s = session([question(1), question(2)]);
    assert.ok(html(asked(s, { saving: true })).includes("Saving"));
    assert.ok(!html(asked(s)).includes("Saving"));
    assert.ok(html(asked(s)).includes("Question 1 of 2"));
  });

  it("shows a notice when a save did not go through", () => {
    const s = session([question(1)]);
    assert.ok(!html(asked(s)).includes('role="alert"'));
    const page = html(asked(s, { notice: "Not saved <yet>." }));
    assert.match(page, /role="alert">Not saved &lt;yet&gt;\.</);
  });

  it("lists past attempts only when there are some", () => {
    const s = session([question(1)]);
    assert.ok(!html(asked(s)).includes('id="history"'));
    const page = html(
      asked(s, { history: [{ attemptId: uid(5), label: "Attempt 1 · 1/2" }] }),
    );
    assert.ok(page.includes('id="history"'));
    assert.ok(page.includes(`value="${uid(5)}"`));
    assert.ok(page.includes("Attempt 1 · 1/2"));
  });

  it("keeps the strict page policy", () => {
    const page = html(asked(session([question(1)])));
    assert.ok(page.includes("default-src 'none'"));
    assert.ok(page.includes("script-src 'nonce-N0NCE'"));
    assert.ok(page.includes('<script nonce="N0NCE">'));
  });
});

describe("quizStripHtml: result and message", () => {
  it("shows the score, the pass line, and Try again only when allowed", () => {
    const m: QuizStripModel = {
      kind: "result",
      result: result(),
      history: [],
      canRetry: true,
    };
    const page = html(m);
    assert.ok(page.includes("1 of 2"));
    assert.ok(page.includes("Not passed yet"));
    assert.ok(page.includes('data-type="retry"'));
    assert.ok(!html({ ...m, canRetry: false }).includes('data-type="retry"'));
    assert.ok(
      html({ ...m, result: result({ passed: true }) }).includes("Passed"),
    );
  });

  it("a message shows its text escaped, and the buttons it asks for", () => {
    const plain = html({ kind: "message", text: "Not <open>" });
    assert.ok(plain.includes("Not &lt;open&gt;"));
    assert.ok(!plain.includes("<button"));
    const web = html({ kind: "message", text: "Timed.", website: true });
    assert.ok(web.includes("Open on the website"));
    assert.ok(web.includes('data-type="website"'));
    const again = html({ kind: "message", text: "Wait.", refresh: true });
    assert.ok(again.includes("Look again"));
    assert.ok(again.includes('data-type="refresh"'));
    const retry = html({ kind: "message", text: "Taken.", retry: true });
    assert.ok(retry.includes("Try again"));
    assert.ok(retry.includes('data-type="retry"'));
  });
});

describe("page script", () => {
  const run = (activeTag: string | undefined, key: string, extra = {}) => {
    const posted: unknown[] = [];
    const handlers: Record<string, (e: unknown) => void> = {};
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(asked(session([question(1)]))),
    )![1]!;
    runInNewContext(script, {
      acquireVsCodeApi: () => ({ postMessage: (m: unknown) => posted.push(m) }),
      document: {
        addEventListener: (name: string, fn: (e: unknown) => void) => {
          handlers[name] = fn;
        },
        activeElement: activeTag ? { tagName: activeTag } : null,
      },
    });
    handlers.keydown?.({ key, ...extra });
    return JSON.parse(JSON.stringify(posted)) as unknown[];
  };

  it("keys 1 to 4 pick when no text box is focused", () => {
    assert.deepEqual(run(undefined, "3"), [{ type: "pick", n: 3 }]);
    assert.deepEqual(run("BODY", "1"), [{ type: "pick", n: 1 }]);
  });

  /** Ctrl+Enter pressed with `activeTag` focused: what the page posted and which event methods it called. */
  const press = (activeTag: string) => {
    const posted: unknown[] = [];
    const stopped: string[] = [];
    const handlers: Record<string, (e: unknown) => void> = {};
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(asked(session([question(1)]))),
    )![1]!;
    runInNewContext(script, {
      acquireVsCodeApi: () => ({ postMessage: (m: unknown) => posted.push(m) }),
      document: {
        addEventListener: (name: string, fn: (e: unknown) => void) => {
          handlers[name] = fn;
        },
        activeElement: { tagName: activeTag },
      },
    });
    handlers.keydown?.({
      key: "Enter",
      ctrlKey: true,
      target: { tagName: activeTag },
      preventDefault: () => stopped.push("preventDefault"),
      stopPropagation: () => stopped.push("stopPropagation"),
    });
    return { posted: JSON.parse(JSON.stringify(posted)) as unknown[], stopped };
  };

  it("Ctrl+Enter in the written answer does nothing", () => {
    const { posted, stopped } = press("TEXTAREA");
    assert.deepEqual(posted, []);
    assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
  });

  it("Ctrl+Enter anywhere else in the quiz strip asks to run", () => {
    const { posted, stopped } = press("BODY");
    assert.deepEqual(posted, [{ type: "run" }]);
    assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
  });

  it("Ctrl+Enter never submits or moves on", () => {
    for (const tag of ["TEXTAREA", "BODY", "BUTTON"])
      for (const m of press(tag).posted as { type: string }[])
        assert.ok(!["submit", "next"].includes(m.type));
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(asked(session([question(1)]))),
    )![1]!;
    const enterBranch = script.slice(
      script.indexOf('e.key==="Enter"'),
      script.indexOf("if(e.ctrlKey"),
    );
    assert.ok(enterBranch.includes('"run"'));
    assert.ok(!/submit|next/.test(enterBranch));
  });

  /** A page with a written question, and its handlers by event name. The box was drawn showing `shown`; "my idea" is typed in it. */
  const written = (shown = "") => {
    const posted: unknown[] = [];
    const handlers: Record<string, (e: unknown) => void> = {};
    const q = question(1, "short_answer");
    q.options = [];
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(asked(session([q, question(2)]))),
    )![1]!;
    const box = { id: "answer", value: "my idea", defaultValue: shown };
    runInNewContext(script, {
      acquireVsCodeApi: () => ({ postMessage: (m: unknown) => posted.push(m) }),
      document: {
        addEventListener: (name: string, fn: (e: unknown) => void) => {
          handlers[name] = fn;
        },
        getElementById: (id: string) => (id === "answer" ? box : null),
        activeElement: null,
      },
    });
    const button = (type: string) => ({
      target: { closest: () => ({ dataset: { type } }) },
    });
    const sent = () => JSON.parse(JSON.stringify(posted)) as unknown[];
    return { handlers, button, box, sent };
  };

  it("a written answer is sent when the box loses focus", () => {
    const p = written();
    p.handlers.change?.({ target: p.box });
    assert.deepEqual(p.sent(), [{ type: "text", value: "my idea" }]);
  });

  it("pressing a button sends the written answer first, once, so the press is not lost to a redraw", () => {
    const p = written();
    p.handlers.mousedown?.(p.button("next")); // focus leaves the box now
    p.handlers.change?.({ target: p.box }); // ...which must not redraw the page
    assert.deepEqual(p.sent(), []);
    p.handlers.click?.(p.button("next"));
    assert.deepEqual(p.sent(), [
      { type: "text", value: "my idea" },
      { type: "next" },
    ]);
  });

  it("a press that ends outside a button does not hold back the next written answer", () => {
    const p = written();
    p.handlers.mousedown?.(p.button("next"));
    p.handlers.click?.({ target: { closest: () => null } });
    p.handlers.change?.({ target: p.box });
    assert.deepEqual(p.sent(), [{ type: "text", value: "my idea" }]);
  });

  // The order a real browser uses for a press: mousedown (the box loses focus, so change), mouseup, click.
  const offButton = { target: { closest: () => null } };

  it("a press on a button sends the written answer once, then its own message", () => {
    const p = written();
    p.handlers.mousedown?.(p.button("next"));
    p.handlers.change?.({ target: p.box });
    p.handlers.mouseup?.(p.button("next"));
    p.handlers.click?.(p.button("next"));
    assert.deepEqual(p.sent(), [
      { type: "text", value: "my idea" },
      { type: "next" },
    ]);
  });

  it("a press let go away from the button still sends the written answer", () => {
    const p = written();
    p.handlers.mousedown?.(p.button("next"));
    p.handlers.change?.({ target: p.box });
    p.handlers.mouseup?.(offButton); // the click then lands on a common parent, not the button
    p.handlers.click?.(offButton);
    assert.deepEqual(p.sent(), [{ type: "text", value: "my idea" }]);
  });

  it("a press whose release the page never sees does not hold back a later Tab out of the box", () => {
    const p = written();
    p.handlers.mousedown?.(p.button("next"));
    p.handlers.change?.({ target: p.box }); // sent by nobody yet: the press is on
    assert.deepEqual(p.sent(), []);
    p.handlers.keydown?.({ key: "Tab" }); // back to the box by keyboard
    p.handlers.change?.({ target: p.box });
    assert.deepEqual(p.sent(), [{ type: "text", value: "my idea" }]);
  });

  it("a press sends no written answer that is already what the page showed", () => {
    const p = written("my idea");
    p.handlers.mousedown?.(p.button("next"));
    p.handlers.mouseup?.(p.button("next"));
    p.handlers.click?.(p.button("next"));
    assert.deepEqual(p.sent(), [{ type: "next" }]);
  });

  it("a written answer sent when the box lost focus is not sent again by the next press", () => {
    const p = written();
    p.handlers.change?.({ target: p.box });
    p.handlers.mousedown?.(p.button("submit"));
    p.handlers.mouseup?.(p.button("submit"));
    p.handlers.click?.(p.button("submit"));
    assert.deepEqual(p.sent(), [
      { type: "text", value: "my idea" },
      { type: "submit" },
    ]);
  });

  it("keys do nothing while typing, or with a modifier, or outside 1 to 4", () => {
    assert.deepEqual(run("TEXTAREA", "2"), []);
    assert.deepEqual(run("INPUT", "2"), []);
    assert.deepEqual(run(undefined, "2", { ctrlKey: true }), []);
    assert.deepEqual(run(undefined, "5"), []);
    assert.deepEqual(run(undefined, "a"), []);
  });
});

describe("parseQuizStripMessage", () => {
  const four = asked(session([question(1), question(2)]));
  const parse = (raw: unknown, m: QuizStripModel = four) =>
    parseQuizStripMessage(raw, m);

  it("accepts a pick within the options, refuses one outside", () => {
    assert.deepEqual(parse({ type: "pick", n: 4 }), { type: "pick", n: 4 });
    assert.equal(parse({ type: "pick", n: 9 }), null);
    assert.equal(parse({ type: "pick", n: 0 }), null);
    assert.equal(parse({ type: "pick", n: 1.5 }), null);
    assert.equal(parse({ type: "pick", n: "1" }), null);
  });

  it("refuses a pick on a short answer question, accepts its text", () => {
    const q = question(1, "short_answer");
    q.options = [];
    const m = asked(session([q]));
    assert.equal(parse({ type: "pick", n: 1 }, m), null);
    assert.deepEqual(parse({ type: "text", value: "hi" }, m), {
      type: "text",
      value: "hi",
    });
    assert.equal(parse({ type: "text", value: 5 }, m), null);
    assert.equal(parse({ type: "text", value: "hi" }), null);
  });

  it("allows next and back only where there is somewhere to go", () => {
    assert.deepEqual(parse({ type: "next" }), { type: "next" });
    assert.equal(parse({ type: "back" }), null);
    const last = asked(session([question(1), question(2)], { index: 1 }));
    assert.equal(parse({ type: "next" }, last), null);
    assert.deepEqual(parse({ type: "back" }, last), { type: "back" });
    assert.equal(parse({ type: "submit" }), null);
    assert.deepEqual(parse({ type: "submit" }, last), { type: "submit" });
  });

  it("allows run only when the code can run", () => {
    assert.equal(parse({ type: "run" }), null);
    assert.deepEqual(parse({ type: "run" }, { ...four, canRun: true }), {
      type: "run",
    });
  });

  it("result and message pages accept only their own messages", () => {
    const r: QuizStripModel = {
      kind: "result",
      result: result(),
      history: [{ attemptId: uid(5), label: "A" }],
      canRetry: false,
    };
    assert.equal(parse({ type: "retry" }, r), null);
    assert.deepEqual(
      parse({ type: "retry" }, { ...r, canRetry: true } as QuizStripModel),
      {
        type: "retry",
      },
    );
    assert.deepEqual(parse({ type: "view", attemptId: uid(5) }, r), {
      type: "view",
      attemptId: uid(5),
    });
    assert.equal(parse({ type: "view", attemptId: uid(6) }, r), null);
    assert.equal(parse({ type: "pick", n: 1 }, r), null);
    const msg: QuizStripModel = { kind: "message", text: "x" };
    assert.equal(parse({ type: "website" }, msg), null);
    assert.equal(parse({ type: "refresh" }, msg), null);
    assert.deepEqual(parse({ type: "website" }, { ...msg, website: true }), {
      type: "website",
    });
    assert.deepEqual(parse({ type: "refresh" }, { ...msg, refresh: true }), {
      type: "refresh",
    });
    assert.equal(parse({ type: "retry" }, msg), null);
    assert.deepEqual(parse({ type: "retry" }, { ...msg, retry: true }), {
      type: "retry",
    });
  });

  it("refuses anything that is not one of ours", () => {
    for (const raw of [null, undefined, "pick", 3, {}, { type: "nope" }])
      assert.equal(parse(raw), null);
  });

  it("fit: takes only a sensible page height, and only while a question shows", () => {
    assert.deepEqual(parse({ type: "fit", height: 180 }), {
      type: "fit",
      height: 180,
    });
    for (const height of [-1, NaN, Infinity, "180", 99999, undefined])
      assert.equal(parse({ type: "fit", height }), null);
    const msg: QuizStripModel = { kind: "message", text: "Hi" };
    assert.equal(parse({ type: "fit", height: 180 }, msg), null);
  });
});

describe("quiz strip layout", () => {
  const q = asked(session([question(1), question(2)]), { canRun: true });

  it("Run this code shows Ctrl Enter", () => {
    assert.match(
      html(q),
      /<button class="ghost" data-type="run">▶ Run this code <kbd>Ctrl Enter<\/kbd><\/button>/,
    );
  });

  it("the question and Run sit left, the choices and Next sit right", () => {
    const h = html(q);
    const left = h.indexOf('class="qleft"');
    const right = h.indexOf('class="qright"');
    assert.ok(left > 0 && right > left);
    assert.ok(h.indexOf('data-type="run"') > left);
    assert.ok(h.indexOf('data-type="run"') < right);
    assert.ok(h.indexOf('class="opts"') > right);
    assert.ok(h.indexOf('data-type="next"') > h.indexOf('class="opts"'));
  });

  it("four choices sit two by two, and stack in a narrow panel", () => {
    const h = html(q);
    assert.match(
      h,
      /\.opts\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/,
    );
    assert.match(h, /\.opt\{[^}]*overflow-wrap:anywhere/);
    assert.match(h, /@media \(max-width:\d+px\)\{[^}]*\.qgrid/);
  });

  it("the page tells the extension how tall it is", () => {
    const posted: unknown[] = [];
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(q),
    )![1]!;
    runInNewContext(script, {
      acquireVsCodeApi: () => ({ postMessage: (m: unknown) => posted.push(m) }),
      window: { innerHeight: 187 },
      document: { addEventListener: () => {} },
    });
    assert.deepEqual(JSON.parse(JSON.stringify(posted)), [
      { type: "fit", height: 187 },
    ]);
  });
});

describe("quiz strip height", () => {
  it("asks for no growth when the panel is tall enough or unknown", () => {
    assert.equal(growSteps(QUIZ_STRIP_MIN_HEIGHT), 0);
    assert.equal(growSteps(600), 0);
  });
  it("asks for one step per 60 px short, at most 5", () => {
    assert.equal(growSteps(QUIZ_STRIP_MIN_HEIGHT - 1), 1);
    assert.equal(growSteps(QUIZ_STRIP_MIN_HEIGHT - 61), 2);
    assert.equal(growSteps(0), 5);
  });
  it("a height under 40 px is a hidden or half-laid-out panel, not a reading", () => {
    assert.equal(isReading(0), false);
    assert.equal(isReading(39), false);
    assert.equal(isReading(40), true);
  });
});

describe("quiz strip picture words", () => {
  const one = asked(session([question(1)]));
  const picked = (over: Partial<QuestionModel> = {}) =>
    asked(
      session([question(1), question(2)], {
        answers: {
          [uid(1)]: { selectedOptionIds: [uid(11)] },
        } as QuizSession["answers"],
      }),
      over,
    );

  it("kind line, and the keys line only where keys pick", () => {
    assert.ok(html(one).includes("Quiz · Question 1 of 1"));
    assert.ok(html(one).includes("Pick one. Keys 1 to 4 also pick."));
    const written = asked(session([question(1, "short_answer")]));
    assert.ok(!html(written).includes("Keys 1 to"));
  });

  it("Saved shows only for a picked, saved question", () => {
    assert.ok(html(picked({ saved: true })).includes(">Saved<"));
    assert.ok(!html(picked()).includes(">Saved<"));
    assert.ok(!html(picked({ saved: true, saving: true })).includes(">Saved<"));
    assert.ok(!html(picked({ saved: true, notice: "x" })).includes(">Saved<"));
    assert.ok(
      !html(asked(session([question(1)]), { saved: true })).includes(">Saved<"),
    );
  });
});
