import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  contentTypeOf,
  overlayAnswer,
} from "../../apps/web/tests/player-gate/support/overlay.ts";

/** A build folder with these files. */
const build = (...files: string[]) => {
  const set = new Set(files);
  return (relative: string) => set.has(relative);
};

const folder = build(
  "index.html",
  "__spa-fallback.html",
  "courses/index.html",
  "pricing.html",
  "assets/learning-AbC123.js",
  "assets/shaka-player-XyZ789.js",
  "assets/app-123.css",
  "sw.js",
  "manifest.webmanifest",
  "static/logo.png",
);

describe("which file of the build answers a path", () => {
  it("answers the home page with index.html", () => {
    assert.deepEqual(overlayAnswer("/", true, folder), {
      kind: "file",
      file: "index.html",
    });
  });

  it("answers a page that was prerendered with its own file", () => {
    assert.deepEqual(overlayAnswer("/courses", true, folder), {
      kind: "file",
      file: "courses/index.html",
    });
    assert.deepEqual(overlayAnswer("/courses/", true, folder), {
      kind: "file",
      file: "courses/index.html",
    });
    assert.deepEqual(overlayAnswer("/pricing", true, folder), {
      kind: "file",
      file: "pricing.html",
    });
  });

  it("answers a page without its own file with the neutral shell, not the home page", () => {
    assert.deepEqual(overlayAnswer("/learn/a-course/lecture-1", true, folder), {
      kind: "file",
      file: "__spa-fallback.html",
    });
  });

  it("falls back on index.html when the build has no shell", () => {
    assert.deepEqual(
      overlayAnswer("/learn/a-course/lecture-1", true, build("index.html")),
      { kind: "file", file: "index.html" },
    );
  });

  it("answers the build's scripts, styles and public files from disk", () => {
    for (const file of [
      "assets/learning-AbC123.js",
      "assets/shaka-player-XyZ789.js",
      "assets/app-123.css",
      "sw.js",
      "static/logo.png",
    ]) {
      assert.deepEqual(overlayAnswer(`/${file}`, false, folder), {
        kind: "file",
        file,
      });
    }
  });

  it("answers a build file the folder lacks with 404, never with the live site's file", () => {
    assert.deepEqual(
      overlayAnswer("/assets/learning-OLD999.js", false, folder),
      {
        kind: "not-found",
      },
    );
    assert.deepEqual(
      overlayAnswer("/assets/learning-OLD999.js", true, folder),
      {
        kind: "not-found",
      },
    );
  });

  it("leaves everything else on the site's address to the network", () => {
    for (const pathname of [
      "/v1/lessons/1/playback-bootstrap",
      "/cdn/some/file.m4s",
      "/static/not-in-build.png",
      "/courses",
    ]) {
      assert.deepEqual(overlayAnswer(pathname, false, folder), {
        kind: "network",
      });
    }
  });

  it("does not answer a script request with a page", () => {
    // Only a page load gets the shell: HTML for a script is a broken page.
    assert.deepEqual(
      overlayAnswer("/learn/a-course/lecture-1", false, folder),
      {
        kind: "network",
      },
    );
  });

  it("answers a file-like address opened as a page with the home document", () => {
    assert.deepEqual(overlayAnswer("/missing.png", true, folder), {
      kind: "file",
      file: "index.html",
    });
  });

  it("never climbs out of the build folder", () => {
    const anything = () => true;
    for (const pathname of [
      "/../secret.txt",
      "/assets/../../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/a\\..\\secret.txt",
      "/%zz",
    ]) {
      assert.deepEqual(
        overlayAnswer(pathname, false, anything),
        { kind: "network" },
        pathname,
      );
    }
  });

  it("decodes the path before it looks", () => {
    assert.deepEqual(
      overlayAnswer(
        "/static/my%20file.png",
        false,
        build("static/my file.png"),
      ),
      { kind: "file", file: "static/my file.png" },
    );
  });
});

describe("content types of build files", () => {
  it("knows what a browser must be told", () => {
    assert.match(contentTypeOf("assets/app-1.js"), /^text\/javascript/u);
    assert.match(contentTypeOf("assets/app-1.css"), /^text\/css/u);
    assert.match(contentTypeOf("__spa-fallback.html"), /^text\/html/u);
    assert.equal(contentTypeOf("static/logo.PNG"), "image/png");
    assert.equal(contentTypeOf("fonts/a.woff2"), "font/woff2");
    assert.equal(contentTypeOf("file.unknown"), "application/octet-stream");
  });
});
