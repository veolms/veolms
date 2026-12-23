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
import { growSteps, isReading } from "../quiz-fit.ts";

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
const frame = { title: "Arrays quiz", mac: false, logo: "" };
const asked = (
  s: QuizSession,
  over: Partial<QuestionModel> = {},
): QuestionModel => ({
  kind: "question",
  ...frame,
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

  it("marks the picked option as checked", () => {
    const q = question(1);
    const page = html(
      asked(
        session([q], {
          answers: { [q.id]: { selectedOptionIds: [q.options[1]!.id] } },
        }),
      ),
    );
    assert.equal(count(page, 'aria-checked="true"'), 1);
    assert.equal(count(page, 'aria-checked="false"'), 3);
    assert.match(
      page,
      /role="radio" aria-checked="true" data-type="pick" data-n="2"/,
    );
  });

  it("names the quiz and the place in it", () => {
    const page = html(asked(session([1, 2, 3, 4].map((n) => question(n)))));
    assert.match(
      page,
      /<h1 title="Arrays quiz">Arrays quiz<\/h1><span>Question 1 of 4<\/span>/,
    );
    assert.match(
      html(asked(session([question(1)]), { title: "<i>x" })),
      /<h1 title="&lt;i&gt;x">&lt;i&gt;x/,
    );
  });

  it("one answer is a radio group, many are checkboxes; each shows its number", () => {
    const one = html(asked(session([question(1)])));
    assert.match(one, /class="opts" role="radiogroup" aria-label="Answers"/);
    assert.equal(count(one, 'role="radio"'), 4);
    assert.equal(count(one, 'role="checkbox"'), 0);
    assert.match(
      one,
      /<span class="grow">opt3<\/span><span class="key">3<\/span>/,
    );
    const many = html(asked(session([question(1, "multiple_choice")])));
    assert.match(many, /class="opts" role="group" aria-label="Answers"/);
    assert.equal(count(many, 'role="checkbox"'), 4);
    assert.equal(count(many, 'role="radio"'), 0);
    assert.ok(many.includes('<p class="dim">Pick all that apply.</p>'));
  });

  it("five choices show five numbers", () => {
    const q = question(1);
    q.options.push({ id: uid(15), text: "opt5" });
    const page = html(asked(session([q])));
    assert.ok(page.includes('<span class="key">5</span>'));
  });

  it("every screen offers All lessons", () => {
    const short = question(1, "short_answer");
    short.options = [];
    for (const page of [
      html(asked(session([question(1)]))),
      html(asked(session([short]))),
      html({
        kind: "result",
        ...frame,
        result: result(),
        history: [],
        canRetry: false,
      }),
      html({ kind: "message", ...frame, text: "Hi" }),
      html({ kind: "message", ...frame, text: "Timed.", website: true }),
    ])
      assert.equal(count(page, 'data-type="lessons"'), 1);
  });

  it("shows the tip it is given, with a close button", () => {
    const s = session([question(1)]);
    assert.ok(!html(asked(s)).includes('data-type="tipClose"'));
    const page = html(
      asked(s, { tip: { id: "keys", text: "Keys <1> to 4." } }),
    );
    assert.match(page, /class="tip"[\s\S]*Keys &lt;1&gt; to 4\./);
    assert.match(page, /data-type="tipClose" aria-label="Close this tip"/);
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
      ...frame,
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
    const plain = html({ kind: "message", ...frame, text: "Not <open>" });
    assert.ok(plain.includes("Not &lt;open&gt;"));
    assert.equal(count(plain, "<button"), 1); // All lessons only
    const message = { kind: "message" as const, ...frame, text: "Timed." };
    const web = html({ ...message, website: true });
    assert.match(web, /data-type="lessons"/);
    assert.ok(web.includes("Open on the website"));
    assert.ok(web.includes('data-type="website"'));
    const again = html({ ...message, refresh: true });
    assert.ok(again.includes("Look again"));
    assert.ok(again.includes('data-type="refresh"'));
    const retry = html({ ...message, retry: true });
    assert.ok(retry.includes("Try again"));
    assert.ok(retry.includes('data-type="retry"'));
  });
});

describe("quizStripHtml: the result in words", () => {
  const answer = (
    n: number,
    isCorrect: boolean,
    prompt = `Question ${n}?`,
  ) => ({
    questionId: uid(n),
    prompt,
    selectedOptionTexts: ["a"],
    correctOptionTexts: ["a"],
    isCorrect,
    pointsAwarded: isCorrect ? 1 : 0,
    explanation: null,
    pickedOptionFeedback: [],
    importance: 1 as const,
  });
  const answers = [
    answer(1, true),
    answer(2, true, "Use `x` <b>\n```js\nlog(1)\n```"),
    answer(3, true),
    answer(4, false),
  ];
  const model = (
    over: Partial<QuizResult> = {},
    next?: { title: string },
  ): QuizStripModel => ({
    kind: "result",
    ...frame,
    result: result({ score: 7, maxScore: 10, passed: true, ...over }),
    history: [],
    canRetry: true,
    ...(next ? { next } : {}),
  });

  it("counts right answers, never points", () => {
    const r = html(model({ answers }, { title: "Double <a> number" }));
    assert.match(r, /Passed, 3 of 4 right\./);
    assert.doesNotMatch(r, /7 of 10/);
    const failed = html(
      model({
        answers: answers.map((a, i) => ({ ...a, isCorrect: i === 0 })),
        passed: false,
      }),
    );
    assert.match(failed, /Not passed yet, 1 of 4 right\./);
    assert.match(
      r,
      /<h1 title="Arrays quiz">Arrays quiz<\/h1><span>Attempt 1<\/span>/,
    );
  });

  it("names each question with Right or Not right yet, escaped and without its code", () => {
    const r = html(model({ answers }));
    assert.match(r, /<h2>Your answers<\/h2>/);
    assert.equal((r.match(/Not right yet/g) ?? []).length, 1); // one word per question, not only colour
    assert.equal((r.match(/>Right</g) ?? []).length, 3);
    assert.ok(r.includes("Use <code>x</code> &lt;b&gt;"));
    assert.ok(!r.includes("log(1)"));
  });

  it("without answers only the points are said", () => {
    const passed = html(model());
    assert.match(passed, /Passed, 7 of 10 points\./);
    assert.doesNotMatch(passed, /right|Your answers/);
    assert.match(
      html(model({ passed: false })),
      /Not passed yet, 7 of 10 points\./,
    );
  });

  it("offers the next lab only when there is one, then Try again and All lessons", () => {
    const next = html(model({ answers }, { title: "Double <a> number" }));
    assert.match(next, /data-type="nextLab">Next: Double &lt;a&gt; number</);
    assert.ok(
      next.indexOf('data-type="nextLab"') < next.indexOf('data-type="retry"'),
    );
    assert.ok(
      next.indexOf('data-type="retry"') < next.indexOf('data-type="lessons"'),
    );
    const noNext = html(model({ answers }));
    assert.match(noNext, /data-type="lessons"/);
    assert.doesNotMatch(noNext, /data-type="nextLab"/);
  });

  it("after a failed try with tries left, Try again is the main button and comes first", () => {
    const next = { title: "Sum" };
    const main = (type: string) =>
      new RegExp(`class="btn" data-type="${type}"`);
    const quiet = (type: string) =>
      new RegExp(`class="btn second" data-type="${type}"`);
    const failed = html(model({ passed: false }, next));
    assert.match(failed, main("retry"));
    assert.match(failed, quiet("nextLab"));
    assert.ok(
      failed.indexOf('data-type="retry"') <
        failed.indexOf('data-type="nextLab"'),
    );
    for (const page of [
      html(model({}, next)),
      html({
        ...(model({ passed: false }, next) as object),
        canRetry: false,
      } as QuizStripModel),
    ]) {
      assert.match(page, main("nextLab"));
      assert.doesNotMatch(page, main("retry"));
    }
  });
});

/** VS Code's page API, keeping the state a redraw reads back. */
const api = (posted: unknown[]) => {
  let kept: unknown;
  return {
    postMessage: (m: unknown) => posted.push(m),
    getState: () => kept,
    setState: (s: unknown) => (kept = s),
  };
};

describe("page script", () => {
  const run = (activeTag: string | undefined, key: string, extra = {}) => {
    const posted: unknown[] = [];
    const handlers: Record<string, (e: unknown) => void> = {};
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(asked(session([question(1)]))),
    )![1]!;
    runInNewContext(script, {
      acquireVsCodeApi: () => api(posted),
      document: {
        querySelector: () => null,
        addEventListener: (name: string, fn: (e: unknown) => void) => {
          handlers[name] = fn;
        },
        activeElement: activeTag ? { tagName: activeTag } : null,
      },
    });
    handlers.keydown?.({ key, ...extra });
    return JSON.parse(JSON.stringify(posted)) as unknown[];
  };

  it("keys 1 to 4 pick when no text box is focused, and say a key did it", () => {
    assert.deepEqual(run(undefined, "3"), [{ type: "pick", n: 3, key: true }]);
    assert.deepEqual(run("BODY", "1"), [{ type: "pick", n: 1, key: true }]);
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
      acquireVsCodeApi: () => api(posted),
      document: {
        querySelector: () => null,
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
      acquireVsCodeApi: () => api(posted),
      document: {
        querySelector: () => null,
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

  it("another question starts at the top; a redraw of the same one stays where it was", () => {
    const vs = api([]);
    let moved = 0;
    const draw = (index: number) => {
      const out = html(
        asked({ ...session([question(1), question(2)]), index }),
      );
      const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(out)![1]!;
      runInNewContext(script, {
        acquireVsCodeApi: () => vs,
        scrollTo: () => moved++,
        document: {
          addEventListener: () => {},
          querySelector: () => ({
            textContent: /<div class="who">.*?<\/div>/.exec(out)![0],
          }),
        },
      });
      return moved;
    };
    assert.deepEqual([draw(0), draw(0), draw(1), draw(1)], [1, 1, 2, 2]);
  });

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

/** Runs the script of `model`'s page against fake buttons; `state` is what VS Code kept from the page before. */
function redrawn(model: QuizStripModel, state: Record<string, unknown> = {}) {
  const posted: unknown[] = [];
  let kept = state;
  const out = html(model);
  const buttons = [
    ...out.matchAll(
      /<button[^>]*?data-type="(\w+)"(?: data-n="(\d+)")?[^>]*>/g,
    ),
  ].map(([tag, type, n]) => {
    const b = {
      dataset: { type, ...(n !== undefined && { n }) },
      disabled: false,
      radio: tag.includes('role="radio"'),
      focused: 0,
      focus: () => void b.focused++,
      closest: (sel: string): unknown =>
        sel === "[role=radio]" && !b.radio ? null : b,
    };
    return b;
  });
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const fire = (name: string, e: unknown) =>
    listeners[name]?.forEach((l) => l(e));
  runInNewContext(/<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(out)![1]!, {
    acquireVsCodeApi: () => ({
      postMessage: (m: unknown) => posted.push(m),
      getState: () => kept,
      setState: (s: Record<string, unknown>) => (kept = s),
    }),
    document: {
      addEventListener: (name: string, fn: (e: unknown) => void) => {
        (listeners[name] ??= []).push(fn);
      },
      querySelector: () => null,
      querySelectorAll: (sel: string) =>
        sel === "[role=radio]" ? buttons.filter((b) => b.radio) : buttons,
      getElementById: () => null,
      activeElement: null,
    },
  });
  const button = (type: string, n?: string) =>
    buttons.find((b) => b.dataset.type === type && b.dataset.n === n)!;
  return {
    button,
    buttons,
    fire,
    state: () => kept,
    posted: () => JSON.parse(JSON.stringify(posted)) as unknown[],
  };
}

describe("page script: arrow keys on the radio options", () => {
  const arrow = (key: string, from: string, extra = {}) => {
    const p = redrawn(asked(session([question(1), question(2)])));
    let stopped = 0;
    p.fire("keydown", {
      key,
      target: p.button("pick", from),
      preventDefault: () => stopped++,
      ...extra,
    });
    return {
      focused: p.buttons.filter((b) => b.focused).map((b) => b.dataset.n),
      posted: p.posted(),
      stopped,
    };
  };

  it("move the keyboard and pick nothing, going round at the ends", () => {
    assert.deepEqual(arrow("ArrowDown", "1"), {
      focused: ["2"],
      posted: [],
      stopped: 1,
    });
    assert.deepEqual(arrow("ArrowRight", "4").focused, ["1"]);
    assert.deepEqual(arrow("ArrowUp", "1").focused, ["4"]);
    assert.deepEqual(arrow("ArrowLeft", "3").focused, ["2"]);
  });

  it("are left alone with a modifier, and away from the radios", () => {
    assert.equal(arrow("ArrowDown", "1", { altKey: true }).stopped, 0);
    const p = redrawn(asked(session([question(1), question(2)])));
    let stopped = 0;
    p.fire("keydown", {
      key: "ArrowDown",
      target: p.button("next"),
      preventDefault: () => stopped++,
    });
    assert.equal(stopped, 0);
  });
});

describe("page script: the button keeps the keyboard over a redraw", () => {
  const two = asked(session([question(1), question(2)]));

  it("the focused option gets it back, told apart by its number", () => {
    const first = redrawn(two);
    first.fire("focusin", { target: first.button("pick", "3") });
    const again = redrawn(two, first.state());
    assert.equal(again.button("pick", "3").focused, 1);
    assert.equal(again.button("pick", "2").focused, 0);
  });

  it("leaving it forgets it: a redraw while the learner types in the editor takes nothing", () => {
    const first = redrawn(two);
    first.fire("focusin", { target: first.button("next") });
    first.fire("focusout", {});
    const again = redrawn(two, first.state());
    assert.ok(again.buttons.every((b) => b.focused === 0));
  });

  it("a page without that button forgets it at once", () => {
    const second = asked(session([question(1), question(2)], { index: 1 }));
    const first = redrawn(second);
    first.fire("focusin", { target: first.button("back") });
    const other = redrawn(two, first.state()); // the first question has no Back
    const later = redrawn(second, other.state());
    assert.equal(later.button("back").focused, 0);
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

  it("keeps a pick's key mark only when it is true", () => {
    assert.deepEqual(parse({ type: "pick", n: 2, key: true }), {
      type: "pick",
      n: 2,
      key: true,
    });
    for (const key of [false, "true", 1])
      assert.deepEqual(parse({ type: "pick", n: 2, key }), {
        type: "pick",
        n: 2,
      });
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
      ...frame,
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
    const msg: QuizStripModel = { kind: "message", ...frame, text: "x" };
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

  it("All lessons from any screen; the next lab and the tip's close only when drawn", () => {
    const withoutNext: QuizStripModel = {
      kind: "result",
      ...frame,
      result: result(),
      history: [],
      canRetry: false,
    };
    const message: QuizStripModel = { kind: "message", ...frame, text: "x" };
    for (const m of [four, withoutNext, message])
      assert.deepEqual(parse({ type: "lessons" }, m), { type: "lessons" });
    assert.equal(parse({ type: "nextLab" }, withoutNext), null);
    assert.equal(parse({ type: "nextLab" }, four), null);
    assert.deepEqual(
      parse({ type: "nextLab" }, { ...withoutNext, next: { title: "L" } }),
      { type: "nextLab" },
    );
    assert.equal(parse({ type: "tipClose" }, four), null);
    assert.deepEqual(
      parse(
        { type: "tipClose" },
        { ...four, tip: { id: "keys", text: "Tip" } },
      ),
      { type: "tipClose" },
    );
  });

  it("refuses anything that is not one of ours", () => {
    for (const raw of [null, undefined, "pick", 3, {}, { type: "nope" }])
      assert.equal(parse(raw), null);
  });

  it("fit: takes only sensible heights, from every page", () => {
    const fit = { type: "fit", height: 180, need: 320 };
    assert.deepEqual(parse(fit), fit);
    for (const bad of [-1, NaN, Infinity, "180", 99999, undefined]) {
      assert.equal(parse({ ...fit, height: bad }), null);
      assert.equal(parse({ ...fit, need: bad }), null);
    }
    const msg: QuizStripModel = { kind: "message", ...frame, text: "Hi" };
    assert.deepEqual(parse(fit, msg), fit);
  });
});

describe("quiz strip layout", () => {
  const q = asked(session([question(1), question(2)]), { canRun: true });

  it("Run this code shows the run key, Cmd on a Mac", () => {
    assert.match(
      html(q),
      /data-type="run"><svg[^>]*>.*?<\/svg>Run this code <kbd>Ctrl\+Enter<\/kbd><\/button>/,
    );
    assert.match(html({ ...q, mac: true }), /<kbd>Cmd\+Enter<\/kbd>/);
  });

  it("the choices are one column under the question, then Next and Run", () => {
    const h = html(q);
    const at = (s: string) => h.indexOf(s);
    assert.ok(at('class="ask"') > 0);
    assert.ok(at('class="opts"') > at('class="ask"'));
    assert.ok(at('data-type="next"') > at('class="opts"'));
    assert.ok(at('data-type="run"') > at('data-type="next"'));
    assert.match(h, /\.opts\{[^}]*max-width:560px/);
    assert.match(h, /\.opt\{[^}]*min-height:28px/);
  });

  it("the picked row takes the selection's own text colour, its number too", () => {
    const h = html(q);
    // Light+ fills the row with a strong blue meant for white text.
    assert.match(
      h,
      /\.opt\[aria-checked=true\]\{[^}]*;color:var\(--vscode-list-activeSelectionForeground,var\(--vscode-foreground\)\)/,
    );
    assert.match(h, /\.opt\[aria-checked=true\] \.key\{color:inherit\}/);
  });

  it("the page tells the extension how tall it is, and what it needs", () => {
    const posted: unknown[] = [];
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(q),
    )![1]!;
    const window: { innerHeight: number; onresize?: () => void } = {
      innerHeight: 0,
    };
    runInNewContext(script, {
      acquireVsCodeApi: () => api(posted),
      window,
      // The content's own box: the page's would report the panel's height when the content is shorter.
      document: {
        addEventListener: () => {},
        querySelector: (s: string) =>
          s === ".nat" ? { scrollHeight: 342 } : null,
      },
    });
    // Measured before the panel was laid out, then again when it was.
    window.innerHeight = 187;
    window.onresize?.();
    assert.deepEqual(JSON.parse(JSON.stringify(posted)), [
      { type: "fit", height: 0, need: 342 },
      { type: "fit", height: 187, need: 342 },
    ]);
  });
});

describe("quiz strip height", () => {
  it("asks for no growth when the panel holds the page", () => {
    assert.equal(growSteps(342, 342), 0);
    assert.equal(growSteps(600, 342), 0);
  });
  it("asks for one step per 60 px the page is short of, at most 5", () => {
    assert.equal(growSteps(341, 342), 1);
    assert.equal(growSteps(281, 342), 2);
    assert.equal(growSteps(200, 900), 5);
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

  it("kind line, and how many to pick, said once", () => {
    assert.ok(html(one).includes("Question 1 of 1"));
    assert.ok(html(one).includes('<p class="dim">Pick one.</p>'));
    assert.doesNotMatch(html(one), /also pick/);
    const written = asked(session([question(1, "short_answer")]));
    assert.ok(!html(written).includes("Pick "));
  });

  it("a written answer is in the panel's font, and long options wrap", () => {
    const page = html(one);
    assert.match(page, /\.nat \.post\.answer\{[^}]*font:inherit/);
    assert.match(page, /\.nat \.opt \.grow\{[^}]*overflow-wrap:anywhere/);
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

describe("typing while an earlier save ends", () => {
  it("a redraw keeps the newer words and the caret, sends them when the box is left, then forgets them", () => {
    const q = question(1, "short_answer");
    const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(
      html(asked(session([q]))),
    )![1]!;
    const posted: unknown[] = [];
    const vs = api(posted);
    /** The page drawn again, its box holding what the site was last sent. */
    const draw = (id: string, defaultValue: string) => {
      const handlers: Record<string, (e: unknown) => void> = {};
      const box = {
        id: "answer",
        tagName: "TEXTAREA",
        dataset: { q: id },
        defaultValue,
        value: defaultValue,
        selectionStart: 0,
        selectionEnd: 0,
        focused: false,
        focus: () => void (box.focused = true),
        setSelectionRange: (s: number, e: number) => {
          box.selectionStart = s;
          box.selectionEnd = e;
        },
        closest: () => null,
      };
      runInNewContext(script, {
        acquireVsCodeApi: () => vs,
        document: {
          querySelector: () => null,
          querySelectorAll: () => [],
          getElementById: () => box,
          addEventListener: (name: string, fn: (e: unknown) => void) => {
            handlers[name] = fn;
          },
        },
      });
      return { box, handlers };
    };
    const here = `${uid(999)} ${q.id}`;
    assert.ok(html(asked(session([q]))).includes(`data-q="${here}"`));
    const first = draw(here, "my");
    first.box.value = "my idea";
    first.box.selectionStart = first.box.selectionEnd = 5;
    first.handlers.input!({ target: first.box });

    const second = draw(here, "my");
    assert.equal(second.box.value, "my idea");
    assert.equal(second.box.selectionStart, 5);
    assert.ok(second.box.focused);
    assert.equal(draw(`${uid(998)} ${q.id}`, "other").box.value, "other");

    // Left without typing more: a browser fires no change event here.
    second.handlers.focusout!({ target: second.box });
    assert.deepEqual(JSON.parse(JSON.stringify(posted)), [
      { type: "text", value: "my idea" },
    ]);
    draw(here, "my idea"); // the site has it now
    const third = draw(here, "my idea, changed on the website");
    assert.equal(third.box.value, "my idea, changed on the website");
    assert.ok(!third.box.focused);
  });
});
