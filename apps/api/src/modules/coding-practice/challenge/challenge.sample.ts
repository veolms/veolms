import {
  challengeDefinitionSchema,
  type ChallengeDefinition,
  type ChallengeItem,
} from "@veolms/contracts";
import type { CourseFacts } from "./challenge.check.ts";

/** A made-up challenge for unit tests. It passes the import check as it is. */

const uuid = (group: number, n: number) =>
  `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lesson = (day: number) => uuid(1, day);
const CHECKS_LESSON = uuid(1, 99);
const lab = (n: number) => uuid(2, n);
const COURSE = uuid(3, 1);
const BEFORE = uuid(3, 2);
/** Lessons and labs of the made-up course that comes before Day 1. */
export const beforeLesson = (n: number) => uuid(1, 200 + n);
export const beforeLab = (n: number) => uuid(2, 200 + n);

const pattern = (key: string, phaseKey: string, name: string) => ({
  key,
  phaseKey,
  name,
  group: "Start here",
  meaning: "What it is.",
  whenToUse: "When to reach for it.",
  example: "A tiny example.",
  realWork: "Where it shows up.",
});

type Prerequisite = NonNullable<ChallengeDefinition["prerequisite"]>;

type ItemRow = [
  day: number,
  position: number,
  patternKey: string,
  hidden: boolean,
  extra?: Partial<ChallengeItem>,
];

// items[0] is a Part 1 and items[1] its Part 2; days 2, 3 and 5 hide patterns.
const ITEMS: ItemRow[] = [
  [1, 1, "tally", false, { partKey: "counter", stage: 1 }],
  [
    1,
    2,
    "tally",
    false,
    {
      partKey: "counter",
      stage: 1,
      type: "interview",
      partOneAssignmentId: lab(1),
    },
  ],
  [1, 3, "twins", false, { type: "real_world" }],
  [2, 1, "tally", true],
  [2, 2, "twins", true],
  [2, 3, "frame", true],
  [3, 1, "tally", true],
  [3, 2, "twins", true],
  [3, 3, "frame", true],
  [4, 1, "ladder", false, { partKey: "shelf", stage: 1 }],
  [5, 1, "ladder", true],
  [5, 2, "ladder", true],
];

export function sampleDefinition(
  overrides: Partial<ChallengeDefinition> = {},
): ChallengeDefinition {
  const definition = challengeDefinitionSchema.parse({
    slug: "sample-run",
    title: "Sample run",
    intro: "A made-up challenge.",
    whyPatterns: "Because they repeat.",
    howADay: [{ title: "Solve", minutes: 30, body: "Solve one problem." }],
    phases: [
      {
        key: "first",
        title: "First days",
        fromDay: 1,
        toDay: 3,
        projectKey: "shop",
      },
      {
        key: "second",
        title: "Later days",
        fromDay: 4,
        toDay: 5,
        projectKey: "depot",
        unlock: { minPatternsFound: 1 },
      },
    ],
    projects: [
      { key: "shop", name: "Tiny shop", description: "A small shop." },
      { key: "depot", name: "Tiny depot", description: "A small depot." },
    ],
    patterns: [
      pattern("tally", "first", "Tally board"),
      pattern("twins", "first", "Twin markers"),
      pattern("frame", "first", "Moving frame"),
      pattern("ladder", "second", "Ladder walk"),
    ],
    parts: [
      {
        key: "counter",
        projectKey: "shop",
        name: "Counter",
        job: "Counts sales.",
        worksText: "Sales are counted.",
      },
      {
        key: "shelf",
        projectKey: "depot",
        name: "Shelf",
        job: "Holds boxes.",
        worksText: "Boxes are held.",
      },
    ],
    dayPlan: [
      { day: 1, lessonId: lesson(1), kind: "learn" },
      { day: 2, lessonId: lesson(2), kind: "review" },
      { day: 3, lessonId: lesson(3), kind: "mock", minutes: 60 },
      { day: 4, lessonId: lesson(4), kind: "learn" },
      { day: 5, lessonId: lesson(5), kind: "final" },
    ],
    items: ITEMS.map(([day, position, patternKey, hidePattern, extra], i) => ({
      assignmentId: lab(i + 1),
      day,
      position,
      patternKey,
      hidePattern,
      type: "core",
      ...extra,
    })),
    patternChecks: ["tally", "twins", "frame"].map((patternKey, i) => ({
      assignmentId: lab(ITEMS.length + i + 1),
      phaseKey: "first",
      position: i + 1,
      patternKey,
      type: "core",
    })),
  });
  return { ...definition, ...overrides };
}

/** Two groups over three days, four questions a group, any may be drawn. */
export function samplePrerequisite(
  overrides: Partial<Prerequisite> = {},
): Prerequisite {
  return {
    courseId: BEFORE,
    minPassedPercent: 100,
    groups: [
      { key: "steps", name: "First steps", icon: "code" },
      { key: "sums", name: "Sums", icon: "hash" },
    ],
    dayPlan: [
      { day: 1, lessonId: beforeLesson(1), groupKey: "steps" },
      { day: 2, lessonId: beforeLesson(2), groupKey: "sums" },
      { day: 3, lessonId: beforeLesson(3), groupKey: "sums" },
    ],
    questions: BEFORE_LABS.map(([, homework], i) => ({
      assignmentId: beforeLab(i + 1),
      homework,
      quickCheck: true,
      idea: { from: 60 * i, to: 60 * i + 30 },
      answerAt: 1000 + i,
    })),
    ...overrides,
  };
}

/** The lesson of each question, and whether it is homework. */
const BEFORE_LABS: [lesson: number, homework: boolean][] = [
  [1, false],
  [1, false],
  [1, false],
  [1, true],
  [2, false],
  [2, false],
  [3, false],
  [3, true],
];

/** The course as it would look if every lab of `def` were in its right place. */
export function sampleFacts(def: ChallengeDefinition): CourseFacts {
  const lessonOfDay = new Map(def.dayPlan.map((d) => [d.day, d.lessonId]));
  const labs = [
    ...def.items.map((item) => ({
      assignmentId: item.assignmentId,
      lessonId: lessonOfDay.get(item.day) ?? CHECKS_LESSON,
      hasGeneratedCases: item.partOneAssignmentId !== undefined,
    })),
    ...def.patternChecks.map((check) => ({
      assignmentId: check.assignmentId,
      lessonId: CHECKS_LESSON,
      hasGeneratedCases: false,
    })),
  ];
  return {
    courseId: COURSE,
    prerequisite: def.prerequisite
      ? {
          published: true,
          lessons: new Map(
            [1, 2, 3].map((n) => [
              beforeLesson(n),
              { title: `Before, lesson ${n}`, published: true },
            ]),
          ),
          labs: new Map(
            BEFORE_LABS.map(([n], i) => [
              beforeLab(i + 1),
              {
                lessonId: beforeLesson(n),
                title: `Before, question ${i + 1}`,
                published: true,
                serverGraded: true,
              },
            ]),
          ),
        }
      : null,
    lessons: new Map([
      ...def.dayPlan.map(
        (d) => [d.lessonId, { title: `Day ${d.day} lesson` }] as const,
      ),
      [CHECKS_LESSON, { title: "Extra practice" }],
    ]),
    assignments: new Map(
      labs.map(({ assignmentId, ...rest }, i) => [
        assignmentId,
        {
          ...rest,
          title: `Lab ${i + 1}`,
          kind: "function",
          status: "published",
          entryFile: "index.js",
          entryName: "solve",
          hasTests: true,
          texts: ["Solve it."],
        },
      ]),
    ),
  };
}
