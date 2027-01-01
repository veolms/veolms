import assert from "node:assert/strict";
import test from "node:test";

import { pageOf } from "./veo-agent.pages.ts";

void test("a page is known by its kind, without what follows the path", () => {
  assert.deepEqual(pageOf("/learn/node-js/streams?t=90#notes"), {
    path: "/learn/node-js/streams",
    label: "Lesson player",
  });
  assert.equal(pageOf("/courses/enrolled/")?.label, "Enrolled courses");
  assert.equal(pageOf("/courses/node-js/overview")?.label, "Course page");
  assert.equal(pageOf("/courses/abc/edit/price")?.label, "Course editor");
});

void test("addresses that may hold a key, or are not ours, are dropped", () => {
  for (const address of [
    "/invite/secret-token",
    "/verify/123456",
    "/auth/callback?code=abc",
    "/certificate/ABC123",
    "//evil.example/learn/x",
    "https://evil.example/learn/x",
    "/chat/some-room",
    null,
  ]) {
    assert.equal(pageOf(address), null, String(address));
  }
});
