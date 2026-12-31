import assert from "node:assert/strict";
import test from "node:test";

import {
  isNoise,
  isOnlyEmoji,
  meaningfulText,
  plainReach,
} from "./veo-agent.clarity.ts";
import { withTeamBug, type Understanding } from "./veo-agent.decisions.ts";

void test("keyboard mashing and empty punctuation are noise", () => {
  for (const text of [
    "asdf",
    "asdfgh",
    "ASDF asdf",
    "qwertyuiop",
    "aaaaaaa",
    "???",
    "...",
    "",
    "👍",
  ]) {
    assert.equal(isNoise(text), true, text);
  }
});

void test("short, misspelt and non-English words are never noise", () => {
  for (const text of [
    "help",
    "OTP?",
    "refund",
    "रिफंड",
    "पैसे कट गए",
    "login nahi ho raha",
    "vdo nt plyng",
    "asdf my video is stuck",
    "404",
    "hmm",
    "देखो",
  ]) {
    assert.equal(isNoise(text), false, text);
  }
});

void test("an emoji alone is a reaction, not with words", () => {
  assert.equal(isOnlyEmoji("🙏🙏"), true);
  assert.equal(isOnlyEmoji("❤️"), true);
  assert.equal(isOnlyEmoji("👨‍👩‍👧"), true);
  assert.equal(isOnlyEmoji("👍 done"), false);
  assert.equal(isOnlyEmoji("???"), false);
});

void test("noise is left out of a request, the real words stay", () => {
  assert.equal(
    meaningfulText(["asdf", "My video stops", "qwer"]),
    "My video stops",
  );
  assert.equal(meaningfulText(["asdf", "asdf"]), "");
});

void test("payment, access and sign-in problems are recognised in three languages", () => {
  const cases: Array<[string, string]> = [
    ["I was charged twice", "payment"],
    ["payment failed", "payment"],
    ["mera paisa kat gaya", "payment"],
    ["पैसे कट गए", "payment"],
    ["payment ho gaya but course nahi mila", "payment"],
    ["refund nahi aaya", "payment"],
    ["course locked", "access"],
    ["course nahi khul raha", "access"],
    ["I have no access", "access"],
    ["कोर्स नहीं खुल रहा", "access"],
    ["login nahi ho raha", "account"],
    ["can't sign in", "account"],
    ["OTP not coming", "account"],
    ["ओटीपी नहीं आ रहा", "account"],
    ["No OTP received", "account"],
    ["I can't sign-in", "account"],
    ["kya karu, OTP nahi aaya?", "account"],
    ["course open nahi ho raha", "access"],
    ["कोर्स लॉक है", "access"],
    ["How do I get my money back after being charged twice?", "payment"],
  ];
  for (const [text, reach] of cases)
    assert.equal(plainReach(text), reach, text);
});

void test("questions about payments and other talk are not taken for problems", () => {
  for (const text of [
    "Which payment methods do you accept?",
    "How do I log in if I have no password?",
    "Is the course locked after a year?",
    "I love this course",
    "my video has a problem",
    "Add a dark mode",
    "thanks, it works now",
    "The course is not locked anymore",
    "कोर्स में subtitles नहीं हैं",
    "Course me quiz nahi hai",
  ]) {
    assert.equal(plainReach(text), null, text);
  }
});

void test("something broken that the team reports is a bug, whatever it is about", () => {
  const read: Understanding = {
    intent: "support",
    closest: ["support", "task"],
    complete: true,
    priority: "medium",
    ticketKind: "problem",
    ticketCategory: "payment",
    taskCategory: "bug",
    unsure: [],
  };
  const words = "The coupon field on checkout is broken";
  assert.equal(withTeamBug(read, words).intent, "task");
  // Work about payments, or money that a learner waits for, stays a ticket.
  assert.equal(
    withTeamBug({ ...read, taskCategory: "payments" }, words).intent,
    "support",
  );
  assert.equal(
    withTeamBug({ ...read, reach: "payment" }, words).intent,
    "support",
  );
  assert.equal(withTeamBug(read, "Raise a ticket: it broke").intent, "support");
});
