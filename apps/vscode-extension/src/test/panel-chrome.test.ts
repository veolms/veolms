import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { chromeCss, renderChrome, type ChromeData } from "../panel-chrome.ts";

const parts = (current = 2): ChromeData["parts"] => [
  { kind: "notes", label: "Notes", current: current === 0 },
  { kind: "lab", label: "Add two numbers", current: current === 1 },
  {
    kind: "lab",
    label: "Hello from Node",
    current: current === 2,
    mark: "fail",
  },
  { kind: "web", label: "A web page", current: current === 3, mark: "pass" },
];

const lab = (over: Partial<ChromeData> = {}): ChromeData => ({
  crumbs: ["Node.js Basics", "Section 1", "Modules"],
  parts: parts(),
  header: {
    kind: "lab",
    title: "Hello from Node",
    state: { icon: "fail", text: "2 checks failing" },
  },
  footer: { text: "Watch the video and join the discussion on procodrr.com" },
  ...over,
});

describe("the panel's frame", () => {
  it("shows the way in, the part tabs, the header with its state, and the footer link", () => {
    const html = renderChrome(lab());
    assert.match(html, /class="crumbs"/);
    for (const text of ["Node.js Basics", "Section 1", "Modules"])
      assert.ok(html.includes(text));
    assert.equal(html.match(/<button[^>]* data-part="/g)?.length, 4);
    assert.match(html, /data-part="2"[^>]*aria-current="true"/);
    assert.equal(html.match(/aria-current="true"/g)?.length, 1);
    assert.match(html, /<h1[^>]*>Hello from Node<\/h1>/);
    assert.ok(html.includes("2 checks failing"));
    assert.match(html, /<a [^>]*data-site[^>]*>/);
    assert.ok(
      html.includes("Watch the video and join the discussion on procodrr.com"),
    );
  });

  it("gives each pass or fail mark a word as well as a shape", () => {
    const html = renderChrome(lab());
    assert.ok(html.includes("Checks failing"));
    assert.ok(html.includes("Passed"));
  });

  it("draws every icon as inline SVG, hidden from screen readers, with no emoji", () => {
    const html = renderChrome(lab());
    assert.ok(html.includes("<svg"));
    assert.ok(!/<svg(?![^>]*aria-hidden="true")/.test(html));
    assert.ok(!/\p{Extended_Pictographic}/u.test(html));
  });

  it("uses no inline style and no script", () => {
    const html = renderChrome(lab());
    assert.ok(!/\sstyle=/.test(html));
    assert.ok(!html.includes("<script"));
  });

  it("shows no part tabs for a lesson with one part", () => {
    const html = renderChrome(
      lab({ parts: [{ kind: "lab", label: "Only", current: true }] }),
    );
    assert.ok(!html.includes("data-part"));
    assert.ok(!html.includes('class="parts"'));
    assert.match(html, /<h1/);
  });

  it("shows only the header for a locked lesson, with a message in place of the page", () => {
    const html = renderChrome({
      crumbs: ["Node.js", "Basics", "Streams"],
      parts: [],
      header: {
        kind: "locked",
        title: "Streams",
        state: { icon: "lock", text: "Opens after Modules" },
      },
      message: "Finish the lessons before it first.",
    });
    assert.ok(html.includes("Opens after Modules"));
    assert.ok(html.includes("Finish the lessons before it first."));
    assert.ok(!html.includes("data-part"));
    assert.ok(!html.includes("data-site"));
  });

  it("escapes every text, so a title cannot add markup", () => {
    const evil = "<script>alert(1)</script>";
    const html = renderChrome({
      crumbs: [evil, `"><img src=x onerror=1>`, "ok"],
      parts: [
        { kind: "notes", label: evil, current: true },
        { kind: "lab", label: evil, current: false },
      ],
      header: {
        kind: "lab",
        title: evil,
        state: { icon: "none", text: evil },
      },
      footer: { text: evil },
      message: evil,
    });
    assert.ok(!html.includes("<script"));
    assert.ok(!html.includes("<img"));
    assert.ok(html.includes("&lt;script&gt;"));
  });
});

describe("the part colours", () => {
  it("colours quiz yellow and notes orange, in the frame and on the tab tiles", () => {
    assert.doesNotMatch(chromeCss, /a48ce6/i); // quiz is no longer violet
    assert.match(chromeCss, /--tile-quiz:#E3B341/);
    assert.match(chromeCss, /--tile-notes:#E08A3C/);
    const tile = (name: string) =>
      readFileSync(
        new URL(`../../media/tiles/${name}.svg`, import.meta.url),
        "utf8",
      );
    // The frame's quiz icon and the tab's tile are the same shape.
    const quiz = renderChrome(lab({ header: { kind: "quiz", title: "Q" } }));
    const shape = /class="tile t-quiz lg"><svg[^>]*><path d="([^"]+)"/.exec(
      quiz,
    )![1]!;
    for (const theme of ["dark", "light"]) {
      assert.ok(tile(`quiz-${theme}`).includes('fill="#E3B341"'));
      assert.ok(tile(`quiz-${theme}`).includes(`d="${shape}"`));
      assert.ok(tile(`notes-${theme}`).includes('fill="#E08A3C"'));
    }
    assert.match(shape, /^M176,232/); // the bulb
  });
});
