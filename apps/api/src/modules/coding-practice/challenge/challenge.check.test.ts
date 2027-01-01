import assert from "node:assert/strict";
import { test } from "node:test";
import {
  challengeDefinitionSchema,
  type ChallengeDefinition,
} from "@veolms/contracts";
import {
  checkChallengeDefinition,
  defaultPickOptions,
  type CourseFacts,
} from "./challenge.check.ts";
import {
  beforeLab,
  beforeLesson,
  sampleDefinition,
  sampleFacts,
  samplePrerequisite,
} from "./challenge.sample.ts";

type Change = (def: ChallengeDefinition, facts: CourseFacts) => unknown;

function check(change: Change) {
  const def = sampleDefinition();
  const facts = sampleFacts(def);
  change(def, facts);
  return checkChallengeDefinition(def, facts);
}

const item = (def: ChallengeDefinition, i: number) => def.items[i]!;
const lab = (facts: CourseFacts, i: number) =>
  [...facts.assignments.values()][i]!;
const OTHER_ID = "90000000-0000-4000-8000-000000000001";

void test("the sample is a valid file with no errors and no warnings", () => {
  const def = sampleDefinition();
  assert.ok(challengeDefinitionSchema.safeParse(def).success);
  assert.deepEqual(checkChallengeDefinition(def, sampleFacts(def)), {
    errors: [],
    warnings: [],
  });
});

type Case = [name: string, change: Change, path: string, message: RegExp];

const ERRORS: Case[] = [
  [
    "a repeated key",
    (d) => (d.patterns[1]!.key = "tally"),
    "/patterns/1/key",
    /used twice/,
  ],
  [
    "a day's lesson outside the course",
    (d) => (d.dayPlan[0]!.lessonId = OTHER_ID),
    "/dayPlan/0/lessonId",
    /not in the course/,
  ],
  [
    "two days sharing a lesson",
    (d) => (d.dayPlan[1]!.lessonId = d.dayPlan[0]!.lessonId),
    "/dayPlan/1/lessonId",
    /Day 1 already uses/,
  ],
  [
    "a day listed twice",
    (d) => (d.dayPlan[1]!.day = 1),
    "/dayPlan/1/day",
    /listed twice/,
  ],
  [
    "a missing day",
    (d) => d.dayPlan.splice(3, 1),
    "/dayPlan",
    /Day 4 is missing/,
  ],
  [
    "a day outside every phase",
    (d) => (d.dayPlan[4]!.day = 9),
    "/dayPlan/4/day",
    /not in any phase/,
  ],
  [
    "a mock day without minutes",
    (d) => delete d.dayPlan[2]!.minutes,
    "/dayPlan/2",
    /time limit/,
  ],
  [
    "an item on an unplanned day",
    (d) => (item(d, 2).day = 40),
    "/items/2/day",
    /not in the day plan/,
  ],
  [
    "a lab the course does not have",
    (d) => (item(d, 2).assignmentId = OTHER_ID),
    "/items/2/assignmentId",
    /not in the course/,
  ],
  [
    "a lab outside its day's lesson",
    (d) => (item(d, 2).day = 4),
    "/items/2/assignmentId",
    /not in day 4's lesson/,
  ],
  [
    "a lab listed twice",
    (d) => (item(d, 2).assignmentId = item(d, 0).assignmentId),
    "/items/2/assignmentId",
    /listed twice/,
  ],
  [
    "a lab both item and check",
    (d) => (d.patternChecks[0]!.assignmentId = item(d, 0).assignmentId),
    "/patternChecks/0/assignmentId",
    /listed twice/,
  ],
  [
    "two labs at one day and position",
    (d) => (item(d, 2).position = 1),
    "/items/2/position",
    /position 1/,
  ],
  [
    "an unknown pattern",
    (d) => (item(d, 2).patternKey = "nope"),
    "/items/2/patternKey",
    /no pattern "nope"/,
  ],
  [
    "an unknown part",
    (d) => (item(d, 0).partKey = "nope"),
    "/items/0/partKey",
    /no part "nope"/,
  ],
  [
    "an unknown project of a phase",
    (d) => (d.phases[0]!.projectKey = "nope"),
    "/phases/0/projectKey",
    /no project "nope"/,
  ],
  [
    "an unknown project of a part",
    (d) => (d.parts[0]!.projectKey = "nope"),
    "/parts/0/projectKey",
    /no project "nope"/,
  ],
  [
    "a part of a project no phase uses",
    (d) => {
      d.projects.push({ key: "spare", name: "Spare", description: "Unused." });
      d.parts.push({ ...d.parts[0]!, key: "extra", projectKey: "spare" });
    },
    "/parts/2/projectKey",
    /no phase builds/,
  ],
  [
    "an unknown phase of a pattern",
    (d) => (d.patterns[0]!.phaseKey = "nope"),
    "/patterns/0/phaseKey",
    /no phase "nope"/,
  ],
  [
    "an unknown phase of a check",
    (d) => (d.patternChecks[0]!.phaseKey = "nope"),
    "/patternChecks/0/phaseKey",
    /no phase "nope"/,
  ],
  [
    "a part of another phase's project",
    (d) => (item(d, 0).partKey = "shelf"),
    "/items/0/partKey",
    /another phase/,
  ],
  [
    "a pattern of a later phase",
    (d) => (item(d, 3).patternKey = "ladder"),
    "/items/3/patternKey",
    /later phase/,
  ],
  [
    "a shown pattern on a mock day",
    (d) => (item(d, 6).hidePattern = false),
    "/items/6/hidePattern",
    /mock day/,
  ],
  [
    "choices without the right pattern",
    (d) => (item(d, 3).pickOptions = ["twins", "frame", "ladder"]),
    "/items/3/pickOptions",
    /leave out/,
  ],
  [
    "a repeated choice",
    (d) => (item(d, 3).pickOptions = ["tally", "twins", "twins"]),
    "/items/3/pickOptions",
    /twice/,
  ],
  [
    "an unknown choice",
    (d) => (d.patternChecks[0]!.pickOptions = ["tally", "twins", "nope"]),
    "/patternChecks/0/pickOptions/2",
    /no pattern "nope"/,
  ],
  [
    "a Part 2 with no Part 1",
    (d) => (item(d, 1).partOneAssignmentId = OTHER_ID),
    "/items/1/partOneAssignmentId",
    /same day/,
  ],
  [
    "a Part 2 before its Part 1",
    (d) => ((item(d, 1).position = 1), (item(d, 0).position = 2)),
    "/items/1/partOneAssignmentId",
    /earlier position/,
  ],
  [
    "a Part 2 of a Part 2",
    (d) => (item(d, 2).partOneAssignmentId = item(d, 1).assignmentId),
    "/items/2/partOneAssignmentId",
    /itself a Part 2/,
  ],
  [
    "two Part 2s of one lab",
    (d) => (item(d, 2).partOneAssignmentId = item(d, 0).assignmentId),
    "/items/2/partOneAssignmentId",
    /already/,
  ],
  [
    "a Part 2 that is not a function lab",
    (_, f) => (lab(f, 1).kind = "node"),
    "/items/1/partOneAssignmentId",
    /function lab/,
  ],
  [
    "a Part 2 with another function name",
    (_, f) => (lab(f, 1).entryName = "other"),
    "/items/1/partOneAssignmentId",
    /same file name/,
  ],
  [
    "a Part 2 with another entry file",
    (_, f) => (lab(f, 1).entryFile = "other.js"),
    "/items/1/partOneAssignmentId",
    /same file name/,
  ],
  [
    "a gap between phases",
    (d) => (d.phases[0]!.toDay = 2),
    "/phases/1/fromDay",
    /start on day 3/,
  ],
  [
    "overlapping phases",
    (d) => (d.phases[1]!.fromDay = 3),
    "/phases/1/fromDay",
    /start on day 4/,
  ],
  [
    "a phase ending before it starts",
    (d) => (d.phases[1]!.toDay = 1),
    "/phases/1/toDay",
    /before the first day/,
  ],
  [
    "a later phase without unlock",
    (d) => delete d.phases[1]!.unlock,
    "/phases/1",
    /unlock/,
  ],
  [
    "an unlock above the earlier patterns",
    (d) => (d.phases[1]!.unlock = { minPatternsFound: 4 }),
    "/phases/1/unlock/minPatternsFound",
    /only 3/,
  ],
  [
    "a check in a day's lesson",
    (d, f) => (lab(f, 12).lessonId = d.dayPlan[0]!.lessonId),
    "/patternChecks/0/assignmentId",
    /day's lesson/,
  ],
  [
    "this course as prerequisite",
    (d, f) => (d.prerequisite = samplePrerequisite({ courseId: f.courseId })),
    "/prerequisite/courseId",
    /this same course/,
  ],
  [
    "a prerequisite that does not exist",
    (d) => (d.prerequisite = samplePrerequisite()),
    "/prerequisite/courseId",
    /does not exist/,
  ],
  [
    "two parts that start on the same day",
    (d) => (
      d.parts.push({ ...d.parts[0]!, key: "till", name: "Till" }),
      (item(d, 2).partKey = "till")
    ),
    "/parts/2",
    /both start on day 1/,
  ],
];

for (const [name, change, path, message] of ERRORS) {
  void test(`error: ${name}`, () => {
    const { errors } = check(change);
    assert.ok(
      errors.some((e) => e.path === path && message.test(e.message)),
      JSON.stringify(errors),
    );
  });
}

const WARNINGS: Case[] = [
  [
    "a pattern nobody could find",
    (d) => (item(d, 10).hidePattern = false),
    "/patterns/3",
    /Nobody can find/,
  ],
  [
    "too few patterns to spare for the next phase",
    (d) => (d.phases[1]!.unlock = { minPatternsFound: 2 }),
    "/phases/1/unlock/minPatternsFound",
    /only 3/,
  ],
  [
    "a web lab",
    (_, f) => (lab(f, 2).kind = "web"),
    "/items/2/assignmentId",
    /does not check it/,
  ],
  [
    "a React lab",
    (_, f) => (lab(f, 2).kind = "react"),
    "/items/2/assignmentId",
    /does not check it/,
  ],
  [
    "a lab without tests",
    (_, f) => (lab(f, 12).hasTests = false),
    "/patternChecks/0/assignmentId",
    /no tests/,
  ],
  [
    "a draft lab",
    (_, f) => (lab(f, 2).status = "draft"),
    "/items/2/assignmentId",
    /draft/,
  ],
  [
    "a Part 2 without a big test",
    (_, f) => (lab(f, 1).hasGeneratedCases = false),
    "/items/1/partOneAssignmentId",
    /big generated test/,
  ],
  [
    "a title naming a pattern",
    (_, f) => (lab(f, 3).title = "The twin-markers trick"),
    "/items/3",
    /Twin markers/,
  ],
  [
    "a lesson title naming a pattern",
    (d, f) => f.lessons.set(d.dayPlan[1]!.lessonId, { title: "MOVING FRAMES" }),
    "/items/3",
    /Moving frame/,
  ],
  [
    "a part name naming one",
    (d) => {
      item(d, 3).partKey = "counter";
      d.parts[0]!.name = "Twin markers desk";
    },
    "/items/3",
    /Twin markers/,
  ],
  [
    "a part's job naming one",
    (d) => {
      item(d, 3).partKey = "counter";
      d.parts[0]!.job = "Keeps a tally board.";
    },
    "/items/3",
    /Tally board/,
  ],
  [
    "a shown Part 2 of a hidden problem naming one",
    (d, f) => {
      item(d, 11).partOneAssignmentId = item(d, 10).assignmentId;
      item(d, 11).hidePattern = false;
      lab(f, 11).title = "Ladder walk, fast";
    },
    "/items/11",
    /Ladder walk/,
  ],
  [
    "a Part 2 does not help find its pattern",
    (d) => (item(d, 11).partOneAssignmentId = item(d, 10).assignmentId),
    "/patterns/3",
    /Nobody can find/,
  ],
  [
    "the line under the title naming one",
    (d) => (item(d, 3).line = "Keep a tally board as you go."),
    "/items/3",
    /Tally board/,
  ],
  [
    "a statement or hint naming one",
    (_, f) => (lab(f, 12).texts = ["Fine.", "Use a tally board."]),
    "/patternChecks/0",
    /Tally board/,
  ],
];

for (const [name, change, path, message] of WARNINGS) {
  void test(`warning: ${name}`, () => {
    const { errors, warnings } = check(change);
    assert.deepEqual(errors, []);
    assert.ok(
      warnings.some((w) => w.path === path && message.test(w.message)),
      JSON.stringify(warnings),
    );
  });
}

void test("a pattern name inside a longer word, or on a shown problem, is fine", () => {
  const { warnings } = check((_, f) => {
    lab(f, 3).title = "Tally boardroom";
    lab(f, 0).title = "Tally board";
  });
  assert.deepEqual(warnings, []);
});

void test("an ungraded hidden lab does not help find its pattern", () => {
  const { warnings } = check((_, f) => (lab(f, 10).kind = "web"));
  assert.ok(warnings.some((w) => w.path === "/patterns/3"));
});

void test("defaultPickOptions: tops up to 3 with patterns of no later phase", () => {
  const def = sampleDefinition();
  assert.deepEqual(defaultPickOptions(def, item(def, 0)), [
    "tally",
    "twins",
    "frame",
  ]);
});

void test("defaultPickOptions: the right one and 5 of all the earlier ones, per problem", () => {
  const def = sampleDefinition();
  const keys = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
  def.patterns = keys.map((key) => ({ ...def.patterns[0]!, key }));
  def.phases = [{ ...def.phases[0]!, toDay: 12 }];
  // Day n uses p(n); p12 comes on the item's own day, so it is not earlier.
  def.items = keys.map((patternKey, i) => ({
    ...item(def, 0),
    assignmentId: `lab-${i}`,
    day: i + 1,
    patternKey,
  }));
  const options = (assignmentId: string) =>
    defaultPickOptions(def, {
      ...item(def, 11),
      assignmentId,
      patternKey: "p1",
    });
  const sets = Array.from({ length: 10 }, (_, i) => options(`other-${i}`));
  for (const set of sets) {
    assert.equal(set.length, 6);
    assert.ok(set.includes("p1"));
    assert.ok(!set.includes("p12"));
    assert.deepEqual(
      set,
      keys.filter((key) => set.includes(key)),
      "in the file's order",
    );
  }
  assert.deepEqual(options("other-0"), sets[0], "the same on every import");
  assert.ok(new Set(sets.map(String)).size > 1, "they differ per problem");
  assert.ok(
    sets.some((set) => set.includes("p2")),
    "reaches past the latest five",
  );
});

void test("defaultPickOptions: a pattern check draws on its whole phase", () => {
  const def = sampleDefinition();
  def.items = def.items.filter((i) => i.day === 3);
  def.patterns.unshift({ ...def.patterns[0]!, key: "spare" });
  assert.deepEqual(defaultPickOptions(def, def.patternChecks[0]!), [
    "tally",
    "twins",
    "frame",
  ]);
});

void test("a later phase may openly practise an earlier phase's pattern", () => {
  const { errors } = check((d) => (item(d, 9).patternKey = "tally"));
  assert.deepEqual(errors, []);
});

/* ------------------------------------------------- the course before Day 1 */

type Before = NonNullable<ChallengeDefinition["prerequisite"]>;
type BeforeFacts = NonNullable<CourseFacts["prerequisite"]>;

function checkBefore(
  change: (before: Before, facts: BeforeFacts) => unknown = () => {},
  options?: { publishing: boolean },
) {
  const def = sampleDefinition({ prerequisite: samplePrerequisite() });
  const facts = sampleFacts(def);
  change(def.prerequisite!, facts.prerequisite!);
  return checkChallengeDefinition(def, facts, options);
}
const beforeFact = (facts: BeforeFacts, n: number) =>
  facts.labs.get(beforeLab(n))!;

void test("a course before Day 1 with groups, days and questions is clean", () => {
  const clean = { errors: [], warnings: [] };
  assert.deepEqual(checkBefore(), clean);
  assert.deepEqual(checkBefore(undefined, { publishing: true }), clean);
});

const BEFORE_ERRORS: [
  name: string,
  change: (before: Before, facts: BeforeFacts) => unknown,
  path: string,
  message: RegExp,
][] = [
  [
    "a course with no questions at all",
    (b, f) => (f.labs.clear(), (b.questions = [])),
    "/prerequisite/courseId",
    /no questions/,
  ],
  [
    "a group key used twice",
    (b) => (b.groups[1]!.key = "steps"),
    "/prerequisite/groups/1/key",
    /used twice/,
  ],
  [
    "a group with no lesson",
    (b) => b.groups.push({ key: "empty", name: "Empty" }),
    "/prerequisite/groups/2",
    /has no lesson/,
  ],
  [
    "a lesson of another course",
    (b) => (b.dayPlan[1]!.lessonId = OTHER_ID),
    "/prerequisite/dayPlan/1/lessonId",
    /not in that course/,
  ],
  [
    "a lesson listed twice",
    (b) => (b.dayPlan[2]!.lessonId = beforeLesson(2)),
    "/prerequisite/dayPlan/2/lessonId",
    /listed twice/,
  ],
  [
    "an unknown group",
    (b) => (b.dayPlan[1]!.groupKey = "nope"),
    "/prerequisite/dayPlan/1/groupKey",
    /no group "nope"/,
  ],
  [
    "days out of order",
    (b) => (b.dayPlan[2]!.day = 1),
    "/prerequisite/dayPlan/2/day",
    /in order/,
  ],
  [
    "a question of no planned lesson",
    (b) => (b.questions[0]!.assignmentId = OTHER_ID),
    "/prerequisite/questions/0/assignmentId",
    /not in one of these lessons/,
  ],
  [
    "a question listed twice",
    (b) => (b.questions[1]!.assignmentId = beforeLab(1)),
    "/prerequisite/questions/1/assignmentId",
    /listed twice/,
  ],
  [
    "a clip that ends before it starts",
    (b) => (b.questions[1]!.idea = { from: 90, to: 90 }),
    "/prerequisite/questions/1/idea",
    /ends before it starts/,
  ],
  [
    "a quick check question our server cannot check",
    (_, f) => (beforeFact(f, 1).serverGraded = false),
    "/prerequisite/questions/0/quickCheck",
    /server cannot check/,
  ],
  [
    "a group with too few questions for the quick check",
    (b) => (
      (b.questions[4]!.quickCheck = false),
      (b.questions[5]!.quickCheck = false)
    ),
    "/prerequisite/groups/1",
    /at least 3/,
  ],
];

for (const [name, change, path, message] of BEFORE_ERRORS) {
  void test(`error in the course before Day 1: ${name}`, () => {
    const { errors } = checkBefore(change);
    assert.ok(
      errors.some((e) => e.path === path && message.test(e.message)),
      JSON.stringify(errors),
    );
  });
}

void test("with no question marked for it, there is simply no quick check", () => {
  const { errors } = checkBefore((before) => {
    for (const question of before.questions) question.quickCheck = false;
  });
  assert.deepEqual(errors, []);
});

void test("an unpublished course before Day 1 may be uploaded, not published", () => {
  const close = (_: Before, facts: BeforeFacts) => (facts.published = false);
  const at = "/prerequisite/courseId";
  const upload = checkBefore(close);
  assert.deepEqual(upload.errors, []);
  assert.ok(upload.warnings.some((w) => w.path === at));
  const publish = checkBefore(close, { publishing: true });
  assert.match(publish.errors.find((e) => e.path === at)!.message, /Publish/);
});

void test("publishing counts only questions learners can open", () => {
  const { errors } = checkBefore(
    (_, facts) => {
      for (const lesson of facts.lessons.values()) lesson.published = false;
    },
    { publishing: true },
  );
  assert.ok(errors.some((e) => /no questions/.test(e.message)));
});

void test("a lesson with questions that the plan leaves out gets a warning", () => {
  const { errors, warnings } = checkBefore((_, facts) => {
    facts.lessons.set(OTHER_ID, { title: "Extra day", published: true });
    facts.labs.set(OTHER_ID, {
      ...beforeFact(facts, 1),
      lessonId: OTHER_ID,
    });
  });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => /Extra day/.test(w.message)));
});
