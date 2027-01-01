import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseTryLink, quizLinkUri, tryLinkUri } from "../try-link.ts";

const BASE = "vscode://procodrr.procodrr";
const SITE = "https://procodrr.com";
const COURSE = crypto.randomUUID();
const LESSON = crypto.randomUUID();
const args = { site: SITE, courseId: COURSE, lessonId: LESSON, index: 2 };

/** A Try it link with some parts replaced; `undefined` leaves a part out. */
function link(parts: Record<string, string | undefined> = {}, path = "/try") {
  const query = new URLSearchParams();
  const all = {
    site: SITE,
    course: COURSE,
    lesson: LESSON,
    index: "2",
    ...parts,
  };
  for (const [key, value] of Object.entries(all))
    if (value !== undefined) query.set(key, value);
  return `${BASE}${path}?${query}`;
}

describe("a Try it link", () => {
  it("comes back as the same four things it was made from", () => {
    assert.deepEqual(parseTryLink(tryLinkUri(BASE, args), [SITE]), args);
    assert.deepEqual(
      parseTryLink(tryLinkUri(BASE, { ...args, index: 0 }), [SITE]),
      { ...args, index: 0 },
    );
  });

  it("is an address of this extension, with the site, course, lesson and block in it", () => {
    const url = new URL(tryLinkUri(BASE, args));
    assert.equal(`${url.protocol}//${url.host}${url.pathname}`, `${BASE}/try`);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      site: SITE,
      course: COURSE,
      lesson: LESSON,
      index: "2",
    });
  });

  it("reads the site the way the open link does", () => {
    assert.equal(
      parseTryLink(link({ site: "PROCODRR.com/some/path?x=1" }), [SITE])?.site,
      SITE,
    );
  });

  it("passes only the four things it checked, nothing else from the link", () => {
    const found = parseTryLink(link({ next: "/admin", path: "/evil" }), [SITE]);
    assert.deepEqual(found, args);
  });

  it("is refused for a site that is not one of the known sites", () => {
    assert.equal(parseTryLink(tryLinkUri(BASE, args), []), null);
    assert.equal(
      parseTryLink(tryLinkUri(BASE, args), ["https://other.example.org"]),
      null,
    );
    assert.equal(
      parseTryLink(link({ site: "https://evil.example.com" }), [SITE]),
      null,
    );
  });

  const bad: [string, Record<string, string | undefined>][] = [
    ["no site", { site: undefined }],
    ["a site that is not https", { site: "http://procodrr.com" }],
    ["a javascript site", { site: "javascript:alert(1)" }],
    ["no course", { course: undefined }],
    ["no lesson", { lesson: undefined }],
    ["no block number", { index: undefined }],
    ["a course that is not an id", { course: "../x" }],
    ["a lesson that is not an id", { lesson: "1 OR 1" }],
    ["dots after the course id", { course: `${COURSE}/..` }],
    ["a lesson path out of its folder", { lesson: `..%2F..%2Fx` }],
    ["a lesson id with dots in front", { lesson: `../${LESSON}` }],
    ["a block number below zero", { index: "-1" }],
    ["a block number with a fraction", { index: "1.5" }],
    ["a block number that is not a number", { index: "abc" }],
    ["an empty block number", { index: "" }],
    ["a block number in exponent form", { index: "1e2" }],
    ["a block number with a plus", { index: "+1" }],
    ["a block number with a leading zero", { index: "02" }],
    ["a block number far too large", { index: "99999999999999999999" }],
  ];
  for (const [name, parts] of bad)
    it(`is refused with ${name}`, () => {
      assert.equal(parseTryLink(link(parts), [SITE]), null);
    });

  it("is refused when it is not the try address", () => {
    assert.equal(parseTryLink(link({}, "/open"), [SITE]), null);
    assert.equal(parseTryLink(link({}, "/try/x"), [SITE]), null);
    assert.equal(parseTryLink(link({}, "/"), [SITE]), null);
    assert.equal(parseTryLink("not a link at all", [SITE]), null);
    assert.equal(parseTryLink("", [SITE]), null);
  });

  it("is read from just the path and query the editor hands over", () => {
    const url = new URL(tryLinkUri(BASE, args));
    assert.deepEqual(
      parseTryLink(`${url.pathname}${url.search}`, [SITE]),
      args,
    );
  });
});

describe("the quiz link in a note", () => {
  it("is the open link for the lesson's quiz", () => {
    const url = new URL(
      quizLinkUri(BASE, { site: SITE, courseId: COURSE, lessonId: LESSON }),
    );
    assert.equal(`${url.protocol}//${url.host}${url.pathname}`, `${BASE}/open`);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      site: SITE,
      course: COURSE,
      lesson: LESSON,
      kind: "quiz",
    });
  });
});
