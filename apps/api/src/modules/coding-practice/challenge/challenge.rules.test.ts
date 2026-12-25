import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  challengeDayDate,
  challengeDayNumber,
  daysDone,
  dayStart,
  localDate,
  openStates,
  patternProgress,
  phaseComplete,
  phaseUnlock,
  drawQuickCheck,
  prerequisiteMet,
  prerequisiteNeeded,
  sectionsOf,
  weekStart,
  withinMock,
} from "./challenge.rules.ts";

void test("dayStart: the moment a date begins in the time zone", () => {
  const at = (date: string, zone: string) => dayStart(date, zone).toISOString();
  assert.equal(at("2026-12-07", "UTC"), "2026-12-07T00:00:00.000Z");
  assert.equal(at("2026-12-07", "Asia/Kolkata"), "2026-12-06T18:30:00.000Z");
  assert.equal(
    at("2026-12-07", "Pacific/Pago_Pago"),
    "2026-12-07T11:00:00.000Z",
  );
  assert.equal(
    at("2026-12-07", "Pacific/Kiritimati"),
    "2026-12-06T10:00:00.000Z",
  );
  // The clocks go forward at midnight: this day begins at 01:00.
  assert.equal(
    at("2026-09-06", "America/Santiago"),
    "2026-09-06T04:00:00.000Z",
  );
});

void test("localDate: the date in the time zone", () => {
  const at = new Date("2026-12-06T20:00:00Z");
  assert.equal(localDate(at, "Asia/Kolkata"), "2026-12-07");
  assert.equal(localDate(at, "America/Los_Angeles"), "2026-12-06");
  assert.equal(localDate(at, "Not/AZone"), "2026-12-06");
});

void test("weekStart: that week's Monday", () => {
  assert.equal(weekStart("2026-12-07"), "2026-12-07");
  assert.equal(weekStart("2026-12-13"), "2026-12-07");
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
});

void test("addDays: whole calendar days, also over clock changes and years", () => {
  assert.equal(addDays("2027-03-13", 1), "2027-03-14");
  assert.equal(addDays("2027-03-14", 1), "2027-03-15");
  assert.equal(addDays("2027-10-31", 1), "2027-11-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
});

void test("challengeDayNumber: counted from the phase's start", () => {
  const first = { startedOn: "2026-12-01", fromDay: 1, toDay: 30 };
  assert.equal(challengeDayNumber(first, "2026-11-30"), 0);
  assert.equal(challengeDayNumber(first, "2026-12-01"), 1);
  assert.equal(challengeDayNumber(first, "2026-12-12"), 12);
  assert.equal(challengeDayNumber(first, "2027-01-14"), 30);
  const second = { startedOn: "2027-02-01", fromDay: 31, toDay: 60 };
  assert.equal(challengeDayNumber(second, "2027-02-01"), 31);
  assert.equal(challengeDayNumber(second, "2027-02-04"), 34);
  assert.equal(challengeDayNumber(second, "2027-12-01"), 60);
});

void test("challengeDayDate: the learner's date for a day", () => {
  const phase = { startedOn: "2027-02-01", fromDay: 31 };
  assert.equal(challengeDayDate(phase, 31), "2027-02-01");
  assert.equal(challengeDayDate(phase, 60), "2027-03-02");
});

void test("phaseUnlock: needs the earlier phases complete and enough patterns", () => {
  const unlock = (earlierComplete: boolean, foundInEarlier: number) =>
    phaseUnlock({ earlierComplete, foundInEarlier, minPatternsFound: 10 });
  assert.deepEqual(unlock(true, 10), { canStart: true, missing: [] });
  assert.deepEqual(unlock(true, 9), {
    canStart: false,
    missing: ["patterns"],
  });
  assert.deepEqual(unlock(false, 0), {
    canStart: false,
    missing: ["complete", "patterns"],
  });
});

void test("phaseComplete: pattern checks are not needed, everything else is", () => {
  const items = [
    { assignmentId: "one", isCheck: false },
    { assignmentId: "two-fast", isCheck: false },
    { assignmentId: "check", isCheck: true },
  ];
  assert.equal(phaseComplete(items, new Set(["one", "two-fast"])), true);
  assert.equal(phaseComplete(items, new Set(["one", "check"])), false);
});

void test("prerequisite: the smallest count that meets the share", () => {
  assert.equal(prerequisiteNeeded(235, 100), 235);
  assert.equal(prerequisiteNeeded(235, 80), 188);
  assert.equal(prerequisiteNeeded(3, 50), 2);
  assert.equal(prerequisiteNeeded(0, 100), 0);
  assert.equal(prerequisiteMet(234, 235, 100), false);
  assert.equal(prerequisiteMet(235, 235, 100), true);
  // A course with nothing to solve is a mistake, never a pass.
  assert.equal(prerequisiteMet(0, 0, 100), false);
});

void test("patternProgress: found only with enough finds", () => {
  const finds = [{ rightKey: "a" }, { rightKey: "b" }, { rightKey: "b" }];
  assert.deepEqual(
    [...patternProgress(finds, ["a", "b", "c"], 2)],
    [
      ["a", { finds: 1, found: false }],
      ["b", { finds: 2, found: true }],
      ["c", { finds: 0, found: false }],
    ],
  );
});

void test("daysDone: every item of the day but its Part 2s", () => {
  const item = (
    assignmentId: string,
    day: number,
    partOneAssignmentId: string | null = null,
  ) => ({ assignmentId, day, partOneAssignmentId });
  const items = [item("a", 1), item("a2", 1, "a"), item("b", 2), item("c", 2)];
  assert.deepEqual([...daysDone(items, new Set(["a", "b"]))], [1]);
});

void test("withinMock: up to and including the end", () => {
  const ends = new Date("2026-12-01T10:00:00Z");
  assert.equal(withinMock(new Date("2026-12-01T10:00:00Z"), ends), true);
  assert.equal(withinMock(new Date("2026-12-01T10:00:00.001Z"), ends), false);
});

/** Day 1: a, its Part 2, b. Day 2: c. A check. Then a later phase: d, e. */
const plan = (
  [
    ["a", "first", 1, 1],
    ["a2", "first", 1, 2, "a"],
    ["b", "first", 1, 3],
    ["c", "first", 2, 1],
    ["check", "first", null, 1],
    ["d", "second", 3, 1],
    ["e", "second", 3, 2],
  ] as [string, string, number | null, number, string?][]
)
  .map(([assignmentId, phaseKey, day, position, partOne]) => ({
    assignmentId,
    phaseKey,
    isCheck: day === null,
    day,
    position,
    partOneAssignmentId: partOne ?? null,
  }))
  // The order comes from day and position, not from the list.
  .reverse();

function states(
  passed: string[],
  unavailable: string[] = [],
  startedPhases = ["first", "second"],
) {
  const result = openStates(plan, {
    passed: new Set(passed),
    unavailable: new Set(unavailable),
    startedPhases: new Set(startedPhases),
  });
  // "open", "phase" (locked), or the item it waits for.
  return Object.fromEntries(
    [...result].map(([id, s]) => [
      id,
      s.open ? "open" : s.phaseLocked ? "phase" : s.waitingFor,
    ]),
  );
}

void test("openStates: each item waits for the first earlier one without a pass", () => {
  assert.deepEqual(states([]), {
    a: "open",
    a2: "a",
    b: "a",
    c: "a",
    check: "a",
    d: "open",
    e: "d",
  });
});

void test("openStates: a Part 2 never blocks, a check waits for it", () => {
  const s = states(["a", "b"]);
  assert.equal(s.a2, "open");
  assert.equal(s.c, "open");
  assert.equal(s.check, "a2");
  assert.equal(states(["a", "a2", "b", "c"]).check, "open");
});

void test("openStates: a passed item is always open and nobody waits for it", () => {
  const s = states(["b", "d"], [], ["first"]);
  assert.equal(s.b, "open");
  assert.equal(s.c, "a");
  assert.equal(s.d, "open");
  assert.equal(s.e, "phase");
});

void test("openStates: an unavailable item blocks nothing", () => {
  const s = states([], ["a"]);
  assert.equal(s.a2, "open");
  assert.equal(s.b, "open");
  assert.equal(s.c, "b");
  assert.equal(states(["a", "b", "c"], ["a2"]).check, "open");
});

void test("openStates: a Part 2 whose Part 1 cannot be opened waits like any other", () => {
  const row = (
    assignmentId: string,
    day: number,
    position: number,
    partOneAssignmentId: string | null = null,
  ) => ({
    assignmentId,
    phaseKey: "first",
    isCheck: false,
    day,
    position,
    partOneAssignmentId,
  });
  const items = [row("x", 1, 1), row("y", 2, 1), row("y2", 2, 2, "y")];
  const waits = (
    list = items,
    unavailable: string[] = [],
    passed: string[] = [],
  ) =>
    openStates(list, {
      passed: new Set(passed),
      unavailable: new Set(unavailable),
      startedPhases: new Set(["first"]),
    }).get("y2")!.waitingFor;
  assert.equal(waits(), "y");
  assert.equal(waits(items, ["y"]), "x");
  assert.equal(waits([items[0]!, items[2]!]), "x", "its Part 1 is gone");
  assert.equal(waits(items, ["y"], ["y"]), null, "passed, then unpublished");
});

void test("daysDone: a day with nothing but a Part 2 left is not done", () => {
  const items = [{ assignmentId: "a2", day: 1, partOneAssignmentId: "a" }];
  assert.deepEqual([...daysDone(items, new Set(["a2"]))], []);
});

void test("a part owns every day until the next one starts; days left over are the finish", () => {
  const sections = (items: { day: number; partKey?: string }[]) =>
    sectionsOf({
      phases: [
        { key: "one", fromDay: 1, toDay: 10 },
        { key: "two", fromDay: 11, toDay: 12 },
      ],
      items,
    }).map((s) => [s.phaseKey, s.partKey, s.fromDay, s.toDay]);
  assert.deepEqual(
    sections([
      { day: 2, partKey: "a" },
      { day: 4, partKey: "a" },
      { day: 5 }, // a review day: still the first part's
      { day: 6, partKey: "b" },
      { day: 7 },
      { day: 8, partKey: "b" },
      { day: 9 },
      { day: 11 },
    ]),
    [
      ["one", "a", 1, 5],
      ["one", "b", 6, 8],
      ["one", null, 9, 10],
      ["two", null, 11, 12],
    ],
  );
});

void test("the quick check draws one per group: never drawn first, then not passed", () => {
  const pool = [
    { groupKey: "a", assignmentId: "a1", drawn: true, passed: false },
    { groupKey: "a", assignmentId: "a2", drawn: false, passed: true },
    { groupKey: "a", assignmentId: "a3", drawn: true, passed: true },
    { groupKey: "b", assignmentId: "b1", drawn: false, passed: true },
    { groupKey: "b", assignmentId: "b2", drawn: false, passed: false },
    { groupKey: "b", assignmentId: "b3", drawn: false, passed: false },
  ];
  const last = (n: number) => n - 1;
  assert.deepEqual(drawQuickCheck(["a", "b"], pool, last), [
    { groupKey: "a", assignmentId: "a2" },
    { groupKey: "b", assignmentId: "b3" },
  ]);
  assert.equal(
    drawQuickCheck(["a", "b"], pool, () => 0)![1]!.assignmentId,
    "b2",
  );
  // Everything was drawn before: it starts over rather than refuse.
  const all = pool.map((row) => ({ ...row, drawn: true }));
  assert.equal(drawQuickCheck(["a"], all, last)![0]!.assignmentId, "a1");
  assert.equal(drawQuickCheck(["a", "c"], pool, last), null);
});
