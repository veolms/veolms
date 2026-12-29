import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { barBody, barHtml, parseBarMessage } from "../labs-bar-html.ts";
import type { BarLab, BarModel } from "../labs-list.ts";

const page = {
  nonce: "N0NCE",
  csp: "x-res:",
  font: "x-res:/media/manrope-core.woff2",
  name: "ProCodrr",
};
const lab = (over: Partial<BarLab> = {}): BarLab => ({
  lessonId: "l1",
  assignmentId: "a1",
  title: "Echo server",
  done: false,
  here: false,
  online: false,
  ...over,
});
type Courses = Extract<BarModel, { kind: "courses" }>;
const model = (over: Partial<Courses["courses"][number]> = {}): Courses => ({
  kind: "courses",
  courses: [
    {
      id: "node",
      title: "Node.js",
      open: true,
      done: 2,
      total: 6,
      lectures: [
        {
          title: "HTTP Request Methods",
          labs: [
            lab({ done: true }),
            lab({ assignmentId: "a2", title: "Two pages", here: true }),
            lab({ assignmentId: "a3", title: "A web page", online: true }),
          ],
        },
      ],
      ...over,
    },
  ],
  failed: [],
});

/** What the page says, without its style, script and tags. */
const words = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#39;/g, "'");
const draw = (m: BarModel) => barHtml(m, page);
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) =>
    words(m[1]!),
  );

describe("the labs list's page", () => {
  it("a course is a button that says whether it is open, with its count", () => {
    const html = draw(model());
    assert.match(
      html,
      /<button[^>]*data-type="course" data-id="node" aria-expanded="true"/,
    );
    assert.ok(buttons(html).includes("Node.js2 of 6 done"), words(html));
    const folded = draw(model({ open: false }));
    assert.match(folded, /aria-expanded="false"/);
    assert.ok(!words(folded).includes("Echo server"));
  });

  it("a lecture's heading comes before its labs", () => {
    const text = words(draw(model()));
    assert.ok(
      text.indexOf("HTTP Request Methods") < text.indexOf("Echo server"),
    );
    assert.match(draw(model()), /<h3>HTTP Request Methods<\/h3>/);
  });

  it("done, to do and where you are are said in words, not only by colour", () => {
    const html = draw(model());
    const [, done, here] = buttons(html);
    assert.equal(done, "Echo server, done");
    // Said by aria-current. Words on the row would make it taller, and the list would jump.
    assert.equal(here, "Two pages, to do");
    assert.match(html, /data-id="a2" aria-current="true"/);
    assert.equal(html.match(/aria-current="true"/g)!.length, 1);
  });

  it("a lab on its way is the only one marked, in a row that holds the same as before", () => {
    const at = model();
    const plain = barBody(at, "ProCodrr");
    const busy = barBody(at, "ProCodrr", "a1");
    assert.match(busy, /data-id="a1" aria-current="true" aria-busy="true"/);
    assert.equal(busy.match(/aria-current/g)!.length, 1);
    const bare = (html: string) =>
      html.replace(/ aria-(current|busy)="true"/g, "").replace(", opening", "");
    assert.equal(bare(busy), bare(plain));
  });

  it("has no Hide button, and says when a lab opens on the website", () => {
    const html = draw(model());
    assert.doesNotMatch(words(html), /Hide/);
    assert.equal(buttons(html).length, 4); // the course and its three labs
    assert.match(buttons(html)[3]!, /A web page, to doOpens on the website/);
  });

  it("shows a title as text, never as a tag", () => {
    const nasty = '<img src=x onerror=alert(1)>"';
    const html = draw(
      model({
        title: nasty,
        lectures: [
          {
            title: nasty,
            labs: [lab({ title: nasty, assignmentId: '"><img>' })],
          },
        ],
      }),
    );
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img/);
  });

  it("allows only its own style and script, and the font it came with", () => {
    const html = draw(model());
    assert.ok(
      html.includes(
        `content="default-src 'none'; font-src x-res:; style-src 'nonce-N0NCE'; script-src 'nonce-N0NCE'"`,
      ),
    );
    assert.ok(html.includes('<style nonce="N0NCE">'));
    assert.ok(html.includes('<script nonce="N0NCE">'));
    assert.doesNotMatch(html, /https?:/);
    assert.doesNotMatch(html, / style="/);
  });

  for (const [name, state, text, pressable] of [
    ["loading", { kind: "loading" }, "Loading your labs…", []],
    [
      "signed out",
      { kind: "signedOut" },
      "Sign in to see your labs.",
      [
        ["signIn", "Sign in"],
        ["getStarted", "Get started"],
      ],
    ],
    [
      "paused",
      { kind: "paused" },
      "ProCodrr is paused because this folder is not trusted yet. Trust it if you made it, or know who did.",
      [["trust", "Trust this folder"]],
    ],
    [
      "no site",
      { kind: "noSite" },
      "Add your site to see your labs.",
      [["addSite", "Add a site"]],
    ],
    [
      "no labs",
      { kind: "courses", courses: [], failed: [] },
      "No labs are open to you yet.",
      [["website", "See courses on the website"]],
    ],
    [
      "a list that failed",
      { kind: "error", text: "Could not load. Check your connection." },
      "Could not load. Check your connection.",
      [["retry", "Try again"]],
    ],
  ] as const)
    it(`says what to do when ${name}`, () => {
      const html = draw(state as BarModel);
      assert.ok(words(html).includes(text), words(html));
      assert.deepEqual(
        [
          ...html.matchAll(/<button[^>]*data-type="(\w+)"[^>]*>([^<]*)<\//g),
        ].map((m) => [m[1], m[2]]),
        pressable.map((p) => [...p]),
      );
    });

  it("a course that failed to load says so and offers another try, beside the others", () => {
    const html = draw({
      ...model(),
      failed: [{ id: "js", title: "JavaScript", text: "why" }],
    });
    const text = words(html);
    assert.ok(text.includes("Echo server"));
    assert.ok(text.includes("JavaScript"));
    assert.ok(text.includes("Could not load this course."));
    assert.ok(buttons(html).includes("Try again"));
    // Alone, it is not "no labs": there may well be some.
    const alone = words(
      draw({
        kind: "courses",
        courses: [],
        failed: [{ id: "js", title: "JavaScript", text: "why" }],
      }),
    );
    assert.doesNotMatch(alone, /No labs are open/);
  });
});

describe("a message from the labs list", () => {
  it("names a lab or a course that is on screen", () => {
    assert.deepEqual(parseBarMessage({ type: "lab", id: "a2" }, model()), {
      type: "lab",
      courseId: "node",
      lab: lab({ assignmentId: "a2", title: "Two pages", here: true }),
    });
    assert.deepEqual(parseBarMessage({ type: "course", id: "node" }, model()), {
      type: "course",
      id: "node",
    });
    assert.deepEqual(parseBarMessage({ type: "signIn" }, model()), {
      type: "signIn",
    });
  });

  it("refuses an id that is not on screen, and anything else", () => {
    for (const raw of [
      { type: "lab", id: "other" },
      { type: "lab" },
      { type: "course", id: "other" },
      { type: "run" },
      { type: "toString" },
      "lab",
      null,
      42,
    ])
      assert.equal(parseBarMessage(raw, model()), undefined, String(raw));
    assert.equal(
      parseBarMessage({ type: "lab", id: "a2" }, { kind: "loading" }),
      undefined,
    );
  });
});
