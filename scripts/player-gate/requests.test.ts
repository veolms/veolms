import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  classifyRequest,
  makeScrub,
  readReport,
  storable,
  withoutQuery,
} from "../../apps/web/tests/player-gate/support/requests.ts";

describe("which requests are kept", () => {
  it("sorts lesson files by kind", () => {
    const kind = (url: string) => classifyRequest(url)?.kind ?? null;
    assert.equal(kind("https://media.example/l/manifest.mpd"), "manifest");
    assert.equal(kind("https://media.example/l/master.m3u8"), "manifest");
    assert.equal(kind("https://media.example/l/1080/init.mp4?t=x"), "init");
    assert.equal(
      kind("https://media.example/l/1080/seg-12.m4s?t=x"),
      "segment",
    );
    assert.equal(
      kind("https://media.example/l/360p/segment_00003.ts"),
      "segment",
    );
    assert.equal(kind("https://api.example/v1/drm/clearkey/license"), "key");
    assert.equal(
      kind("https://site.example/assets/shaka-player-AbC123_x.js"),
      "library",
    );
  });

  it("leaves everything else out", () => {
    for (const url of [
      "https://site.example/assets/learning-AbC123.js",
      "https://api.example/v1/courses",
      "https://site.example/logo.png",
      "data:text/plain,hello",
      "not an address",
    ]) {
      assert.equal(classifyRequest(url), null, url);
    }
  });

  it("keeps the page itself when the browser says it is a page load", () => {
    const page = classifyRequest(
      "https://site.example/learn/c/lecture-1",
      true,
    );
    assert.equal(page?.kind, "document");
  });

  it("notes that a token was there, and never keeps it", () => {
    const secret = "0123456789abcdef0123456789abcdef01234567";
    const short = classifyRequest(
      `https://media.example/l/1080/seg-1.m4s?t=${secret}`,
    );
    const long = classifyRequest(
      `https://media.example/l/1080/seg-1.m4s?veo_token=${secret}.more`,
    );
    const none = classifyRequest("https://media.example/l/1080/seg-1.m4s?x=1");
    assert.equal(short?.hasToken, true);
    assert.equal(long?.hasToken, true);
    assert.equal(none?.hasToken, false);
    assert.ok(!JSON.stringify([short, long]).includes(secret));
    assert.equal(short?.path, "/l/1080/seg-1.m4s");
  });

  it("never keeps a token that sits in the path, and still notes it", () => {
    const old = classifyRequest(
      "https://media.example/t/k1.1790000000.folder.SIGNATUREold/l/1080/seg-12.m4s",
    );
    const renewed = classifyRequest(
      "https://media.example/t/k1.1790009999.folder.SIGNATUREnew/l/1080/seg-12.m4s",
    );
    assert.equal(old?.hasToken, true);
    assert.ok(!JSON.stringify(old).includes("SIGNATURE"));
    // A renewed token must not make the same file look like another one.
    assert.equal(old?.path, renewed?.path);
    assert.equal(old?.kind, "segment");
  });

  it("prints addresses without their query", () => {
    assert.equal(
      withoutQuery("https://media.example/a/b.m4s?t=secret#x"),
      "https://media.example/a/b.m4s",
    );
    assert.equal(withoutQuery("/a/b?t=secret"), "/a/b");
  });
});

describe("what may be written down or printed", () => {
  const scrub = makeScrub("https://site.example", [
    ["/learn/c/lecture-1", "lesson A"],
    ["/learn/c/lecture-3", "lesson B"],
  ]);

  it("names the lessons instead of giving their address", () => {
    const text = scrub(
      'page.goto: Timeout 90000ms exceeded. navigating to "https://site.example/learn/c/lecture-1?from=x", waiting',
    );
    assert.ok(!text.includes("site.example"), text);
    assert.ok(!text.includes("lecture-1"), text);
    assert.ok(text.includes("lesson A"), text);
    assert.equal(scrub("/learn/c/lecture-3"), "lesson B");
    // Another lesson is not taken for one of the two.
    assert.ok(!scrub("/learn/c/lecture-10").includes("lesson A"));
  });

  it("keeps no other address, no query and no token of an error text", () => {
    const text = scrub(
      "page error: Error: fetch https://media.example/t/k1.179.folder.SIGNATURE/l/1080/seg-12.m4s?t=SECRET failed, also /t/OTHERTOKEN/x and https://api.example/v1/x?veo_token=SECRET2",
    );
    for (const secret of [
      "media.example",
      "api.example",
      "SIGNATURE",
      "OTHERTOKEN",
      "SECRET",
    ]) {
      assert.ok(!text.includes(secret), `${secret} in: ${text}`);
    }
    assert.ok(text.includes("seg-12.m4s"), text);
  });

  it("keeps the course's name out, wherever it stands", () => {
    const courses = makeScrub("https://site.example", [
      ["/learn/git-basics/lecture-1", "lesson A"],
      ["/learn/git-basics/lecture-3", "lesson B"],
    ]);
    const text = courses(
      JSON.stringify({
        id: "git-basics-lesson-1",
        other: "/learn/git-basics/lecture-7",
        api: "GET /v1/courses/git-basics/lessons/1/playback-bootstrap 500",
      }),
    );
    assert.ok(!text.includes("git-basics"), text);
    assert.ok(text.includes("<course>-lesson-1"), text);
  });

  it("leaves the recording's own field names alone when a course is named like one", () => {
    const named = makeScrub("https://site.example", [
      ["/learn/video/lecture-1", "lesson A"],
    ]);
    const text = named(
      JSON.stringify({ video: true, path: "/learn/video/lecture-2" }),
    );
    assert.deepEqual(JSON.parse(text), {
      video: true,
      path: "/learn/<course>/lecture-2",
    });
  });

  it("keeps out a bare token, an encoded address and a host it has seen", () => {
    const hosts = new Set(["media.example"]);
    const seen = makeScrub("https://site.example", [], hosts);
    const text = seen(
      'Authorization: Bearer abc.DEF-123_xyz failed; {"segmentToken":"0123456789abcdef"} token=ZZZZ99998888 next=https%3A%2F%2Fsite.example%2Flearn%2Fc%2Flecture-9 from media.example',
    );
    for (const secret of [
      "abc.DEF",
      "0123456789abcdef",
      "ZZZZ9999",
      "lecture-9",
      "media.example",
      "site.example",
    ]) {
      assert.ok(!text.includes(secret), `${secret} in: ${text}`);
    }
    assert.doesNotThrow(() =>
      JSON.parse(
        seen(JSON.stringify({ segmentToken: "0123456789abcdef", n: 1 })),
      ),
    );
  });

  it("leaves a page's report readable as JSON", () => {
    const report = JSON.stringify([
      "ev",
      1790000000000.5,
      {
        t: 12,
        kind: "mark",
        name: "load-retry",
        path: "/learn/c/lecture-1",
        detail: { url: 'https://media.example/a/b.mpd?t=x\\"y', why: "?" },
      },
    ]);
    const read = JSON.parse(scrub(report)) as [
      string,
      number,
      { path: string },
    ];
    assert.equal(read[1], 1790000000000.5);
    assert.equal(read[2].path, "lesson A");
    assert.ok(!scrub(report).includes("media.example"));
  });

  it("keeps a report whole whatever the course is called", () => {
    for (const course of ["true", "media", "mark", "first-frame"]) {
      const named = makeScrub("https://site.example", [
        [`/learn/${course}/lecture-1`, "lesson A"],
      ]);
      for (const payload of [
        [{ t: 1, root: true, path: `/learn/${course}/lecture-2` }],
        { t: 1, kind: "media", name: "pause", standby: true },
        { t: 1, kind: "mark", name: "first-frame", detail: null },
      ]) {
        const message = JSON.stringify(["sm", 1790000000000.5, payload]);
        const read = readReport(message, named);
        assert.deepEqual(
          read,
          JSON.parse(
            message.replace(`/${course}/lecture-2`, "/<course>/lecture-2"),
          ),
        );
      }
    }
  });

  it("cleans every text of a report, and knows a token by its field", () => {
    const report = JSON.stringify([
      "ev",
      1,
      {
        kind: "player-error",
        name: "https://media.example/a/b.mpd?t=x",
        detail: {
          segmentToken: "0123456789abcdef",
          list: ["/learn/c/lecture-1", "Bearer abc.DEF-123_xyz"],
          why: 'said "no" \\ at https://media.example/x?t=1',
        },
      },
    ]);
    const text = JSON.stringify(readReport(report, scrub));
    for (const secret of [
      "media.example",
      "0123456789abcdef",
      "/learn/c/",
      "abc.DEF",
      "?t=",
    ]) {
      assert.ok(!text.includes(secret), `${secret} in: ${text}`);
    }
    // A page's own address comes as an event's name.
    const page = JSON.stringify([
      "ev",
      1,
      { kind: "doc", name: "/learn/c/lecture-1" },
    ]);
    assert.deepEqual(readReport(page, scrub), [
      "ev",
      1,
      { kind: "doc", name: "lesson A" },
    ]);
  });

  it("keeps nothing of a site in a field's name, a kind or a mark's name", () => {
    const site = makeScrub(
      "https://real.example",
      [["/learn/secret-course/lecture-1", "lesson A"]],
      new Set(["media.real.example"]),
    );
    const address =
      "https://media.real.example/t/0123456789abcdef/secret-course/a.mpd?t=0123456789abcdef";
    const page = "https://real.example/learn/secret-course/lecture-1?t=0123";
    for (const payload of [
      { kind: "mark", name: "load", detail: { [address]: "ok" } },
      { detail: { "secret-course-lesson-3": { h: 1 } } },
      { detail: { "/learn/secret-course/lecture-1": "x" } },
      { detail: { "real.example": true } },
      { kind: page },
      { detail: { kind: page } },
      { detail: { kind: "media", name: address } },
      { kind: "mark", name: `load ${page}` },
      { kind: "mark", name: "secret-course" },
      { detail: { segmentToken: 1234567890123 } },
      { detail: { segmentToken: { value: "0123456789abcdef" } } },
      { detail: { segmentToken: ["0123456789abcdef"] } },
      { detail: { why: "no answer\nsecret-course" } },
      { detail: { why: '{"token":"0123456789abcdef"}' } },
      { detail: { list: ['{"secret-course":1}'] } },
    ]) {
      const text = JSON.stringify(
        readReport(JSON.stringify(["ev", 1, payload]), site),
      );
      for (const secret of [
        "real.example",
        "secret-course",
        "0123456789abcdef",
        "1234567890123",
        "?t=",
      ]) {
        assert.ok(!text.includes(secret), `${secret} in: ${text}`);
      }
    }
  });

  it("stores a lesson file without its host and folders, and still tells two files apart", () => {
    const keep = (url: string, page = false) => {
      const classified = classifyRequest(url, page);
      assert.ok(classified);
      return storable(classified, scrub);
    };
    const one = keep("https://media.example/videos/KEY123/1080/seg-12.m4s?t=x");
    const same = keep("https://media.example/videos/KEY123/1080/seg-12.m4s");
    const lower = keep("https://media.example/videos/KEY123/720/seg-12.m4s");
    const renewed = [
      keep("https://media.example/t/k.1.f.OLD/l/1080/seg-12.m4s"),
      keep("https://media.example/t/k.2.f.NEW/l/1080/seg-12.m4s"),
    ];
    assert.ok(!/media\.example|KEY123|videos/u.test(JSON.stringify(one)));
    assert.ok(one.path.endsWith("/seg-12.m4s"));
    assert.deepEqual([one.host, one.path], [same.host, same.path]);
    assert.notEqual(one.path, lower.path);
    assert.equal(renewed[0]?.path, renewed[1]?.path);
    assert.equal(one.hasToken, true);
    const page = keep("https://site.example/learn/c/lecture-1", true);
    assert.equal(page.path, "lesson A");
  });
});
