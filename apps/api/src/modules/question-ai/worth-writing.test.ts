import assert from "node:assert/strict";
import { test } from "node:test";
import { worthWriting } from "./worth-writing.ts";

await test("a lecture that teaches nothing to test is told by its title", () => {
  for (const title of [
    "Welcome",
    "1. Welcome to the course!",
    "Introduction",
    "Course overview",
    "What you will learn",
    "What we'll build in this section",
    "Installing Node.js",
    "Installation",
    "Thank you",
    "Thanks for watching",
    "Announcement: new timings",
  ])
    assert.equal(worthWriting(title), "no", title);
});

await test("a title that may teach something is looked at, never dropped", () => {
  for (const title of [
    "Introduction to streams",
    "Setup function in Vue",
    "Installing packages with npm and yarn",
    "Installing middleware",
    "Installing event handlers",
    "Project setup",
    "Overview of the event loop",
  ])
    assert.equal(worthWriting(title), "unsure", title);
});

await test("any other title is written", () => {
  for (const title of ["Timers", "Lesson 2", "", "Reinstalling is not needed"])
    assert.equal(worthWriting(title), "yes", title);
});
