import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSupportTicketRequestSchema,
  isSitePath,
} from "@veolms/contracts";

// A ticket's "page it was reported from" is a link staff open with one
// click. It must be a page of this site, never another site or a script.

await test("pages of this site are accepted", () => {
  for (const path of [
    "/",
    "/courses/the-complete-javascript-course/overview",
    "/learn/abc/lecture-1?thread=1&focus=comment#t",
  ]) {
    assert.equal(isSitePath(path), true, path);
  }
});

await test("other sites and scripts are refused", () => {
  for (const value of [
    "https://evil.example/login",
    "//evil.example/login",
    // A backslash right after the slash: browsers read it as "//host".
    `/${String.fromCharCode(92)}evil.example`,
    `/${String.fromCharCode(92)}/evil.example`,
    "javascript:alert(document.domain)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "evil.example",
    "/ok\n/second-line",
    "",
    null,
    undefined,
  ]) {
    assert.equal(isSitePath(value), false, String(value));
  }
});

await test("a new ticket keeps a site path and refuses anything else", () => {
  const base = { kind: "problem", category: "video", content: "help" };
  assert.equal(
    createSupportTicketRequestSchema.safeParse({ ...base, pagePath: "/chat" })
      .success,
    true,
  );
  assert.equal(
    createSupportTicketRequestSchema.safeParse({ ...base, pagePath: null })
      .success,
    true,
  );
  for (const pagePath of [
    "https://evil.example/login",
    "javascript:alert(1)",
    "//evil.example",
  ]) {
    assert.equal(
      createSupportTicketRequestSchema.safeParse({ ...base, pagePath }).success,
      false,
      pagePath,
    );
  }
});
