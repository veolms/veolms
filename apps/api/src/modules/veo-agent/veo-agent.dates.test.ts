import assert from "node:assert/strict";
import test from "node:test";

import { dayLabel, dueDayIn, isOnlyDayOrTime } from "./veo-agent.dates.ts";

// 2026-12-19 is a Saturday.
const TODAY = "2026-12-19";
const read = (text: string, report = false) =>
  dueDayIn(text, TODAY, { report });

void test("words and numbers that only look like a day are none", () => {
  for (const text of [
    "Support must be there 24/7",
    "we run on 24/7 basis",
    "add 5 marks to question 3",
    "show 2 decimals",
    "it may 3 times out of 4 fail",
    "3/4 of the videos fail",
    "on 3/4 of the pages",
    "version 5/1.2 is broken",
    "broken since Monday",
    "the player failed last Friday",
    "send the report every Monday",
    "check today's upload",
    "update the 9/10 score",
    "do it asap",
  ]) {
    assert.deepEqual(read(text), { kind: "none" }, text);
  }
});

void test("a clear day is used", () => {
  const cases: Array<[string, string]> = [
    ["fix login by Monday", "2026-12-21"],
    ["due 24/7", "2027-07-24"],
    ["on 5/1", "2027-01-05"],
    ["by 24/12/2026", "2026-12-24"],
    ["before Jan 3", "2027-01-03"],
    ["by 5 may", "2027-05-05"],
    ["kal tak kar do", "2026-12-20"],
    ["slides for Monday, due 23 December", "2026-12-23"],
    ["within 3 days", "2026-12-22"],
    ["by 1 March 2028", "2028-03-01"],
  ];
  for (const [text, day] of cases) {
    assert.deepEqual(read(text), { kind: "on", day }, text);
  }
});

void test("a day that can be two, or that does not exist, is asked about", () => {
  assert.deepEqual(read("finish next Friday"), {
    kind: "unclear",
    days: ["2026-12-25", "2027-01-01"],
  });
  assert.deepEqual(read("do it Monday or Tuesday"), {
    kind: "unclear",
    days: ["2026-12-21", "2026-12-22"],
  });
  assert.deepEqual(read("by 5/13"), { kind: "unclear", days: [] });
  assert.deepEqual(read("by 30 Feb"), { kind: "unclear", days: [] });
  // Last week, or in a year? As a deadline it is taken, to be checked.
  assert.deepEqual(read("publish it 12 December"), {
    kind: "unclear",
    days: ["2027-12-12"],
  });
  assert.deepEqual(read("by 12 December"), {
    kind: "on",
    day: "2027-12-12",
    check: true,
  });
  assert.deepEqual(read("due 2026-12-01"), { kind: "unclear", days: [] });
});

void test("a report of what is wrong has a due day only when it says so", () => {
  assert.deepEqual(read("the player broke today", true), { kind: "none" });
  assert.deepEqual(read("login fails, needed by Tuesday", true), {
    kind: "on",
    day: "2026-12-22",
  });
});

void test("a day reads short", () => {
  assert.equal(dayLabel("2026-12-21", TODAY), "Mon 21 Dec");
  assert.equal(dayLabel("2027-12-12", TODAY), "Sun 12 Dec 2027");
});

void test("two deadlines are asked about", () => {
  assert.deepEqual(read("fix by Monday or Tuesday"), {
    kind: "unclear",
    days: ["2026-12-21", "2026-12-22"],
  });
  assert.deepEqual(read("by 5/1 or 6/1"), {
    kind: "unclear",
    days: ["2027-01-05", "2027-01-06"],
  });
});

void test("an answer to 'When is it due?' is a day, however short", () => {
  assert.deepEqual(dueDayIn("5/1", TODAY, { answer: true }), {
    kind: "on",
    day: "2027-01-05",
  });
  assert.deepEqual(read("5/1"), { kind: "none" });
});

void test("'tak' is a deadline in a report, unless it tells how long it worked", () => {
  for (const text of [
    "login crash, kal tak fix karo",
    "Sunday tak theek karo",
  ]) {
    assert.deepEqual(read(text, true), { kind: "on", day: "2026-12-20" }, text);
  }
  assert.deepEqual(read("kal tak chal raha tha, aaj nahi", true), {
    kind: "none",
  });
});

void test("a day or a time alone is told from a name", () => {
  for (const words of [
    "tomorrow",
    "5 Jan",
    "January 5th",
    "5/1",
    "next Monday",
    "5 pm",
    "tomorrow at 5:30",
    "on Friday evening",
    "kal tak",
    "last Monday",
    "every Friday",
    "Fri",
    "on Thurs",
    "next tue at noon",
    "noon",
    "midnight",
    "this fri",
    "each Sat",
  ]) {
    assert.equal(isOnlyDayOrTime(words), true, words);
  }
  for (const words of [
    "April",
    "May",
    "Tuesday Weld",
    "Karan Mehta",
    "9876543210",
    "@karan",
    "@sunday",
    "Sun",
    "Sun Li",
    "Fri Sharma",
    "Noonan",
    "on",
    "",
  ]) {
    assert.equal(isOnlyDayOrTime(words), false, words);
  }
});
