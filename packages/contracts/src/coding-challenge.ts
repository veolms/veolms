import { z } from "zod";
import {
  codingDifficultySchema,
  codingExerciseKindSchema,
} from "./coding-practice.ts";

/**
 * A coding challenge: a layer on one course. Its days are the course's
 * lessons and its items are the coding labs assigned to them. Staff describe
 * the whole challenge in one file (`challengeDefinitionSchema`); every name,
 * number of days and pattern comes from that file. It sets no points: the
 * ranking reads what was solved and pays by its own rules.
 */

const key = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,59}$/,
    "Small letters, digits and dashes, up to 60.",
  );
const shortText = z.string().trim().min(1).max(160);
const lineText = z.string().trim().min(1).max(300);
const markdown = z.string().trim().min(1).max(4_000);
const MAX_DAYS = 120;
const day = z.number().int().min(1).max(MAX_DAYS);

export const challengeProblemTypeSchema = z.enum([
  "core",
  "real_world",
  "interview",
]);
export const challengeDayKindSchema = z.enum([
  "learn",
  "review",
  "mock",
  "final",
]);
export const challengeStatusSchema = z.enum(["draft", "published"]);

export const challengeSettingsSchema = z.strictObject({
  /** Right picks with a pass that a pattern needs to count as found. */
  solvesToFind: z.number().int().min(1).max(10).default(2),
});

export const challengePhaseSchema = z.strictObject({
  key,
  title: shortText,
  fromDay: day,
  toDay: day,
  projectKey: key,
  intro: markdown.optional(),
  /** Every phase after the first needs one; the first has none. */
  unlock: z
    .strictObject({
      minPatternsFound: z.number().int().min(0).max(60).default(10),
    })
    .optional(),
});

/** The small drawings a pattern can be shown with, named by their shape. */
export const challengePictureSchema = z.enum([
  "table",
  "two-arrows",
  "window",
  "bars",
  "middle",
  "pile",
  "chain",
  "branch-down",
  "branch-wide",
  "network",
  "pyramid",
  "spans",
  "fork",
  "big-to-small",
  "grid",
]);

/** The icons a pattern, a part or a group can show, named by their shape. */
export const challengeIconSchema = z.enum([
  "arrows-inward",
  "book",
  "brackets",
  "bug",
  "chart-bars",
  "code",
  "coins",
  "flow",
  "gauge",
  "graph",
  "grid",
  "hash",
  "link",
  "magnifier",
  "map",
  "queue",
  "ranking",
  "rows",
  "sigma",
  "sort",
  "stack",
  "text",
  "tray",
  "tree",
  "undo",
]);

export const challengePatternSchema = z.strictObject({
  key,
  phaseKey: key,
  name: shortText,
  /** Left out: a plain one is shown. */
  icon: challengeIconSchema.optional(),
  /** Left out: its number is shown instead. */
  picture: challengePictureSchema.optional(),
  /** Heading the pattern is listed under, such as "Start here". */
  group: shortText,
  meaning: markdown,
  whenToUse: markdown,
  /** A tiny worked example, in Markdown. */
  example: markdown,
  /** One line: where it shows up in real work. */
  realWork: lineText,
});

export const challengePartSchema = z.strictObject({
  key,
  projectKey: key,
  name: shortText,
  /** For the narrow steps of the Climb. Left out: the name. */
  shortName: z.string().trim().min(1).max(24).optional(),
  icon: challengeIconSchema.optional(),
  /** One line: what this part of the project does. */
  job: lineText,
  /** Shown as "Now that it works". */
  worksText: lineText,
});

export const challengeDaySchema = z.strictObject({
  day,
  lessonId: z.uuid(),
  kind: challengeDayKindSchema,
  /** Mock days only: how long the clock runs. */
  minutes: z.number().int().min(15).max(240).optional(),
  label: shortText.optional(),
});

const pickOptions = z.array(key).min(3).max(6);

export const challengeItemSchema = z.strictObject({
  assignmentId: z.uuid(),
  day,
  /** Order inside the day, from 1. */
  position: z.number().int().min(1).max(50),
  patternKey: key,
  partKey: key.optional(),
  stage: z.number().int().min(1).max(50).optional(),
  type: challengeProblemTypeSchema,
  /** Review, mock and final days: the learner names the pattern first. */
  hidePattern: z.boolean().default(false),
  /** Filled in when left out: the right one and up to 5 from earlier days. */
  pickOptions: pickOptions.optional(),
  /** Makes this lab the "make it fast" part of that one. */
  partOneAssignmentId: z.uuid().optional(),
  /** One sentence shown under the title. Never name a hidden pattern here. */
  line: z.string().trim().min(1).max(160).optional(),
});

/** Extra problems that hide their pattern. They never hold anything back. */
export const challengePatternCheckSchema = z.strictObject({
  assignmentId: z.uuid(),
  phaseKey: key,
  position: z.number().int().min(1).max(50),
  patternKey: key,
  type: challengeProblemTypeSchema,
  pickOptions: pickOptions.optional(),
});

/** A place in a video, in seconds. */
const second = z.number().int().min(0).max(86_400);

/**
 * The course that comes before Day 1, as the challenge's first stage. It stays
 * its own course: this only says how its lessons and questions are shown here.
 */
export const challengePrerequisiteSchema = z.strictObject({
  courseId: z.uuid(),
  minPassedPercent: z.number().int().min(1).max(100).default(100),
  /** The sections of the stage, in order. */
  groups: z
    .array(
      z.strictObject({
        key,
        name: shortText,
        icon: challengeIconSchema.optional(),
      }),
    )
    .min(1)
    .max(20),
  /** One entry per lesson, in order. A day can have two lessons. */
  dayPlan: z
    .array(z.strictObject({ day, lessonId: z.uuid(), groupKey: key }))
    .min(1)
    .max(MAX_DAYS),
  /** What the course itself cannot say about a question; the rest stay out. */
  questions: z
    .array(
      z.strictObject({
        assignmentId: z.uuid(),
        /** Listed under "Homework", after the class questions. */
        homework: z.boolean().default(false),
        /** The part of the day's video that explains the idea. */
        idea: z.strictObject({ from: second, to: second }).optional(),
        /** Where the video solves it. */
        answerAt: second.optional(),
        /** May be drawn for the quick check. */
        quickCheck: z.boolean().default(false),
      }),
    )
    .max(600)
    .default([]),
});

export const challengeDefinitionSchema = z.strictObject({
  slug: key,
  title: shortText,
  intro: markdown,
  whyPatterns: markdown,
  howADay: z
    .array(
      z.strictObject({
        title: shortText,
        minutes: z.number().int().min(1).max(600),
        body: lineText,
      }),
    )
    .min(1)
    .max(6),
  settings: challengeSettingsSchema.prefault({}),
  /** Another course whose labs come before Day 1. */
  prerequisite: challengePrerequisiteSchema.optional(),
  phases: z.array(challengePhaseSchema).min(1).max(4),
  projects: z
    .array(z.strictObject({ key, name: shortText, description: markdown }))
    .min(1)
    .max(4),
  patterns: z.array(challengePatternSchema).min(1).max(60),
  parts: z.array(challengePartSchema).max(40),
  dayPlan: z.array(challengeDaySchema).min(1).max(MAX_DAYS),
  items: z.array(challengeItemSchema).min(1).max(600),
  patternChecks: z.array(challengePatternCheckSchema).max(100).default([]),
});

export const challengeImportMessageSchema = z.strictObject({
  /** Where in the file, such as `/items/4/partOneAssignmentId`. */
  path: z.string(),
  message: z.string(),
});
export const challengeImportReportSchema = z.strictObject({
  errors: z.array(challengeImportMessageSchema),
  warnings: z.array(challengeImportMessageSchema),
});

/** Staff: the stored file and its state. `definition` null: none yet. */
export const staffChallengeResponseSchema = z.strictObject({
  slug: z.string().nullable(),
  status: challengeStatusSchema.nullable(),
  publishedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  definition: challengeDefinitionSchema.nullable(),
});
/** Any JSON is taken, so that every mistake is reported, not only the first. */
export const importChallengeRequestSchema = z.strictObject({
  definition: z.unknown(),
});
export const importChallengeResponseSchema = z.strictObject({
  saved: z.boolean(),
  report: challengeImportReportSchema,
});

export const patternPickRequestSchema = z.strictObject({
  patternKey: key,
  reason: z.string().trim().min(20).max(300),
});
/** Whether the pick was right stays unsaid until the problem is passed. */
export const patternPickResponseSchema = z.strictObject({
  lockedAt: z.iso.datetime(),
  correct: z.null(),
});

/* ---------- What learners see ---------- */

const patternRefSchema = z.strictObject({ key: z.string(), name: z.string() });
const pictureOrNull = challengePictureSchema.nullable();
const isoDay = z.iso.date();

const publicPhaseSchema = z.strictObject({
  key: z.string(),
  title: z.string(),
  fromDay: z.number().int(),
  toDay: z.number().int(),
  intro: z.string().nullable(),
  minPatternsFound: z.number().int().nullable(),
  project: z.strictObject({ name: z.string(), description: z.string() }),
});

/** The public page about the challenge: no learner data. */
export const challengeOverviewResponseSchema = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  intro: z.string(),
  whyPatterns: z.string(),
  howADay: z.array(
    z.strictObject({
      title: z.string(),
      minutes: z.number().int(),
      body: z.string(),
    }),
  ),
  course: z.strictObject({ id: z.uuid(), slug: z.string(), title: z.string() }),
  prerequisite: z
    .strictObject({
      courseTitle: z.string(),
      courseSlug: z.string(),
      minPassedPercent: z.number().int(),
    })
    .nullable(),
  phases: z.array(publicPhaseSchema),
  patterns: z.array(
    z.strictObject({
      key: z.string(),
      phaseKey: z.string(),
      name: z.string(),
      picture: pictureOrNull,
      group: z.string(),
      realWork: z.string(),
    }),
  ),
  parts: z.array(
    z.strictObject({
      phaseKey: z.string(),
      name: z.string(),
      job: z.string(),
    }),
  ),
});

/**
 * `needs_check`: passed, but our server has not confirmed it (an old pass or
 * one it gave up on): submitting again settles it. `pending_check`: being
 * checked now. `unavailable`: the lab or its lesson is not published.
 */
export const challengeItemStateSchema = z.enum([
  "passed",
  "open",
  "locked",
  "pending_check",
  "needs_check",
  "unavailable",
]);
export const challengeItemViewSchema = z.strictObject({
  assignmentId: z.uuid(),
  title: z.string(),
  difficulty: codingDifficultySchema,
  kind: codingExerciseKindSchema,
  type: challengeProblemTypeSchema,
  estimatedMinutes: z.number().int(),
  line: z.string().nullable(),
  state: challengeItemStateSchema,
  /** Locked: the problem that opens this one. */
  waitingFor: z
    .strictObject({ assignmentId: z.uuid(), title: z.string() })
    .nullable(),
  day: z.number().int().nullable(),
  /** The day hides its patterns ("Mixed review"). */
  hidden: z.boolean(),
  /** Null while its pattern is hidden from this learner. */
  pattern: patternRefSchema.nullable(),
  /** Set on a "make it fast" lab. */
  partOneAssignmentId: z.uuid().nullable(),
});

export const challengeStageSchema = z.strictObject({
  stage: z.number().int(),
  built: z.boolean(),
  items: z.array(challengeItemViewSchema),
});
export const challengePartViewSchema = z.strictObject({
  key: z.string(),
  phaseKey: z.string(),
  name: z.string(),
  job: z.string(),
  worksText: z.string(),
  state: z.enum(["working", "in_progress", "locked"]),
  fromDay: z.number().int().nullable(),
  toDay: z.number().int().nullable(),
  /** Only from problems that show their pattern. */
  patterns: z.array(patternRefSchema),
  stages: z.array(challengeStageSchema),
});

export const challengeDayViewSchema = z.strictObject({
  day: z.number().int(),
  phaseKey: z.string(),
  kind: challengeDayKindSchema,
  label: z.string().nullable(),
  minutes: z.number().int().nullable(),
  /** The learner's own date for it; null until its phase is started. */
  date: isoDay.nullable(),
  goalMet: z.boolean(),
  learnedSeconds: z.number().int(),
  /** Every problem of the day passed on our server ("make it fast" aside). */
  done: z.boolean(),
  /** Problems of the day that belong to no part of the project. */
  otherItems: z.array(challengeItemViewSchema),
  /** Every problem of the day, in order. */
  items: z.array(challengeItemViewSchema),
});

export const challengePrerequisiteStateSchema = z.strictObject({
  courseId: z.uuid(),
  /** Null when the course is gone: then nobody new gets past it. */
  courseTitle: z.string().nullable(),
  courseSlug: z.string().nullable(),
  passed: z.number().int(),
  total: z.number().int(),
  needed: z.number().int(),
  /** The number of its last day here ("21 Days"). */
  days: z.number().int(),
  met: z.boolean(),
});
/** Why nobody can get past the course before Day 1; only staff are told. */
export const challengePrerequisiteProblemSchema = z.enum([
  "course_missing",
  "no_questions",
  "not_published",
]);

/**
 * Days that belong together, over which the list, the climb and the counts
 * agree. `total` counts every problem a learner can open, review days too;
 * a "make it fast" is the same problem again and is not counted.
 */
export const challengeSectionSchema = z.strictObject({
  phaseKey: z.string(),
  /** Null: the days after the last part, or a phase without parts. */
  part: z
    .strictObject({
      key: z.string(),
      name: z.string(),
      shortName: z.string().nullable(),
      icon: challengeIconSchema.nullable(),
      job: z.string(),
      worksText: z.string(),
    })
    .nullable(),
  fromDay: z.number().int(),
  toDay: z.number().int(),
  passed: z.number().int(),
  total: z.number().int(),
});

const closestPatternSchema = z.strictObject({
  patternKey: z.string(),
  name: z.string(),
  finds: z.number().int(),
});

/** Everything the home and the track need for one learner. */
export const challengeMeResponseSchema = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  courseSlug: z.string(),
  /** `planned`: starts on a later date. */
  status: z.enum(["not_started", "planned", "active"]),
  startsOn: isoDay.nullable(),
  /** The learner's day now, and how many days they signed up for. */
  dayNumber: z.number().int(),
  days: z.number().int(),
  today: isoDay,
  goalSeconds: z.number().int(),
  prerequisite: challengePrerequisiteStateSchema
    .extend({ problem: challengePrerequisiteProblemSchema.nullable() })
    .nullable(),
  sections: z.array(challengeSectionSchema),
  upNext: z
    .strictObject({
      item: challengeItemViewSchema,
      dayKind: challengeDayKindSchema,
      dayLabel: z.string().nullable(),
      partName: z.string().nullable(),
      stage: z.number().int().nullable(),
      stagesInPart: z.number().int().nullable(),
    })
    .nullable(),
  mock: z
    .strictObject({
      day: z.number().int(),
      minutes: z.number().int(),
      startedAt: z.iso.datetime().nullable(),
      endsAt: z.iso.datetime().nullable(),
      /** To count down by the server's clock, not the device's. */
      serverNow: z.iso.datetime(),
    })
    .nullable(),
  phases: z.array(
    publicPhaseSchema.extend({
      started: z.boolean(),
      startedOn: isoDay.nullable(),
      completedAt: z.iso.datetime().nullable(),
    }),
  ),
  parts: z.array(challengePartViewSchema),
  dayPlan: z.array(challengeDayViewSchema),
  week: z.strictObject({
    days: z.array(
      z.strictObject({
        date: isoDay,
        goalMet: z.boolean(),
        learnedSeconds: z.number().int(),
      }),
    ),
    streak: z.number().int(),
  }),
  patterns: z.strictObject({
    found: z.number().int(),
    total: z.number().int(),
    solvesToFind: z.number().int(),
    /** The patterns of the phases the learner is in, in order. */
    tiles: z.array(
      patternRefSchema.extend({
        picture: pictureOrNull,
        icon: challengeIconSchema.nullable(),
        finds: z.number().int(),
        found: z.boolean(),
      }),
    ),
    closestNext: closestPatternSchema.nullable(),
  }),
  revisit: z
    .strictObject({
      assignmentId: z.uuid(),
      title: z.string(),
      passedOn: isoDay,
      doneToday: z.boolean(),
    })
    .nullable(),
  nextPhase: z
    .strictObject({
      key: z.string(),
      title: z.string(),
      canStart: z.boolean(),
      missing: z.array(z.enum(["complete", "patterns"])),
      found: z.number().int(),
      needed: z.number().int(),
      closest: z.array(closestPatternSchema),
      checks: z.array(
        z.strictObject({
          assignmentId: z.uuid(),
          title: z.string(),
          state: challengeItemStateSchema,
        }),
      ),
    })
    .nullable(),
  settings: challengeSettingsSchema,
});

export const challengePatternsResponseSchema = z.strictObject({
  title: z.string(),
  courseSlug: z.string(),
  found: z.number().int(),
  total: z.number().int(),
  solvesToFind: z.number().int(),
  patterns: z.array(
    challengePatternSchema.extend({
      phaseLocked: z.boolean(),
      /** The first day of its phase. */
      opensAtDay: z.number().int(),
      finds: z.number().int(),
      found: z.boolean(),
      /** Where the learner met it, once they have reached it. */
      metIn: z
        .strictObject({
          projectName: z.string(),
          partName: z.string(),
          job: z.string(),
        })
        .nullable(),
      /** Problems that show this pattern's name; never the hidden ones. */
      practise: z.array(
        z.strictObject({
          assignmentId: z.uuid(),
          title: z.string(),
          state: challengeItemStateSchema,
        }),
      ),
    }),
  ),
});

const linkedPartSchema = z.strictObject({
  assignmentId: z.uuid(),
  open: z.boolean(),
  passed: z.boolean(),
});
/** The header over a lab. `challenge` null: the lab is in no challenge. */
export const assignmentChallengeResponseSchema = z.strictObject({
  challenge: z
    .strictObject({
      slug: z.string(),
      title: z.string(),
      day: z.number().int().nullable(),
      dayNumber: z.number().int(),
      days: z.number().int(),
      dayKind: challengeDayKindSchema.nullable(),
      partName: z.string().nullable(),
      stage: z.number().int().nullable(),
      stagesInPart: z.number().int().nullable(),
      projectName: z.string(),
      parts: z.array(
        z.strictObject({
          name: z.string(),
          job: z.string(),
          state: z.enum(["working", "in_progress", "locked"]),
          current: z.boolean(),
        }),
      ),
      item: challengeItemViewSchema,
      partOne: linkedPartSchema.nullable(),
      partTwo: linkedPartSchema.nullable(),
      /** After a pass on a problem that hid its pattern. */
      revealedPattern: patternRefSchema
        .extend({ whenToUse: markdown })
        .nullable(),
      pickWasRight: z.boolean().nullable(),
      /** What the learner locked, with nothing said about it being right. */
      pick: patternRefSchema.nullable(),
      mockEndsAt: z.iso.datetime().nullable(),
      serverNow: z.iso.datetime(),
      /** The answer was opened before the problem was solved. */
      solutionViewed: z.boolean(),
      /** The lesson that teaches the pattern, once the learner may know it. */
      ideaLesson: z
        .strictObject({ lessonId: z.uuid(), title: z.string() })
        .nullable(),
    })
    .nullable(),
});

/** The course before Day 1, laid out as the challenge's first stage. */
export const challengeBasicsResponseSchema = z.strictObject({
  course: z
    .strictObject({ id: z.uuid(), slug: z.string(), title: z.string() })
    .nullable(),
  /** Whether this learner may open its lessons now. */
  open: z.boolean(),
  passed: z.number().int(),
  total: z.number().int(),
  days: z.number().int(),
  groups: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      icon: challengeIconSchema.nullable(),
      passed: z.number().int(),
      total: z.number().int(),
      lessons: z.array(
        z.strictObject({
          day: z.number().int(),
          lessonId: z.uuid(),
          title: z.string(),
          questions: z.array(
            z.strictObject({
              assignmentId: z.uuid(),
              title: z.string(),
              difficulty: codingDifficultySchema,
              kind: codingExerciseKindSchema,
              estimatedMinutes: z.number().int(),
              passed: z.boolean(),
              homework: z.boolean(),
              /** In the learner's running quick check: no help is given. */
              inQuickCheck: z.boolean(),
              idea: z.strictObject({ from: second, to: second }).nullable(),
              answerAt: second.nullable(),
            }),
          ),
        }),
      ),
    }),
  ),
});

/**
 * The quick check: one question per group of the course before Day 1. Passing
 * all of them on our server opens Day 1. The questions are told only once the
 * check runs.
 */
export const challengeQuickCheckResponseSchema = z.strictObject({
  /**
   * `not_needed`: Day 1 is open already. `unavailable`: there is none for this
   * learner now. `tomorrow`: a new try opens at `nextTryAt`.
   */
  status: z.enum([
    "ready",
    "running",
    "tomorrow",
    "passed",
    "not_needed",
    "unavailable",
  ]),
  nextTryAt: z.iso.datetime().nullable(),
  topics: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      icon: challengeIconSchema.nullable(),
    }),
  ),
  /** About how long it takes. */
  minutes: z.number().int(),
  running: z
    .strictObject({
      startedAt: z.iso.datetime(),
      questions: z.array(
        z.strictObject({
          assignmentId: z.uuid(),
          groupKey: z.string(),
          title: z.string(),
          difficulty: codingDifficultySchema,
          estimatedMinutes: z.number().int(),
          state: z.enum(["passed", "pending_check", "not_yet"]),
          tries: z.number().int(),
        }),
      ),
    })
    .nullable(),
  /** After a check that was not passed: which topics, and where they are. */
  missed: z
    .array(
      z.strictObject({
        groupKey: z.string(),
        name: z.string(),
        days: z.array(z.number().int()),
      }),
    )
    .nullable(),
});

export const challengeEnrolmentSchema = z.strictObject({
  phaseKey: z.string(),
  startedOn: isoDay,
});
export const challengeMockStartSchema = z.strictObject({
  startedAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
});

/** The challenge of a course, and the learner's day in it. For links to it. */
export const courseChallengeResponseSchema = z.strictObject({
  challenge: z
    .strictObject({
      slug: z.string(),
      title: z.string(),
      started: z.boolean(),
      dayNumber: z.number().int(),
      days: z.number().int(),
    })
    .nullable(),
});
/** The learner's own challenges, newest start first. */
export const myChallengesResponseSchema = z.strictObject({
  challenges: z.array(courseChallengeResponseSchema.shape.challenge.unwrap()),
});

/**
 * Why a challenge lab will not open (409). The API sends the code with the
 * matching `details` below.
 */
export const CHALLENGE_ERROR_CODES = {
  prerequisite: "CHALLENGE_PREREQUISITE_REQUIRED",
  phaseLocked: "CHALLENGE_PHASE_LOCKED",
  itemLocked: "CHALLENGE_ITEM_LOCKED",
  mockStart: "CHALLENGE_MOCK_START_REQUIRED",
  pickRequired: "CHALLENGE_PICK_REQUIRED",
  pickLocked: "CHALLENGE_PICK_LOCKED",
  quickCheck: "CHALLENGE_QUICK_CHECK_RUNNING",
} as const;

const doorBase = { slug: z.string(), challengeTitle: z.string() };
export const challengePrerequisiteDetailsSchema =
  challengePrerequisiteStateSchema.extend(doorBase);
export const challengePhaseLockedDetailsSchema = z.strictObject({
  ...doorBase,
  phaseTitle: z.string(),
  missing: z.array(z.enum(["complete", "patterns"])),
  found: z.number().int(),
  needed: z.number().int(),
});
export const challengeItemLockedDetailsSchema = z.strictObject({
  ...doorBase,
  waitingFor: z.strictObject({ assignmentId: z.uuid(), title: z.string() }),
});
export const challengeMockStartDetailsSchema = z.strictObject({
  ...doorBase,
  day: z.number().int(),
  minutes: z.number().int(),
  problems: z.number().int(),
});
export const challengePickRequiredDetailsSchema = z.strictObject({
  ...doorBase,
  day: z.number().int().nullable(),
  title: z.string(),
  statement: z.string(),
  options: z.array(patternRefSchema),
});

export const challengeCompletedEventSchema = z.strictObject({
  userId: z.uuid(),
  challengeId: z.uuid(),
  phaseKey: z.string(),
  completedAt: z.iso.datetime(),
});

export type ChallengeProblemType = z.infer<typeof challengeProblemTypeSchema>;
export type ChallengeDayKind = z.infer<typeof challengeDayKindSchema>;
export type ChallengeStatus = z.infer<typeof challengeStatusSchema>;
export type ChallengeSettings = z.infer<typeof challengeSettingsSchema>;
export type ChallengeDefinition = z.infer<typeof challengeDefinitionSchema>;
/** The file as staff write it, with the defaults left out. */
export type ChallengeDefinitionInput = z.input<
  typeof challengeDefinitionSchema
>;
export type ChallengePicture = z.infer<typeof challengePictureSchema>;
export type ChallengeItem = z.infer<typeof challengeItemSchema>;
export type ChallengePatternCheck = z.infer<typeof challengePatternCheckSchema>;
export type ChallengeImportMessage = z.infer<
  typeof challengeImportMessageSchema
>;
export type ChallengeImportReport = z.infer<typeof challengeImportReportSchema>;
export type StaffChallengeResponse = z.infer<
  typeof staffChallengeResponseSchema
>;
export type ImportChallengeRequest = z.infer<
  typeof importChallengeRequestSchema
>;
export type ImportChallengeResponse = z.infer<
  typeof importChallengeResponseSchema
>;
export type PatternPickRequest = z.infer<typeof patternPickRequestSchema>;
export type PatternPickResponse = z.infer<typeof patternPickResponseSchema>;
export type ChallengeOverviewResponse = z.infer<
  typeof challengeOverviewResponseSchema
>;
export type ChallengeItemState = z.infer<typeof challengeItemStateSchema>;
export type ChallengeItemView = z.infer<typeof challengeItemViewSchema>;
export type ChallengeStage = z.infer<typeof challengeStageSchema>;
export type ChallengePartView = z.infer<typeof challengePartViewSchema>;
export type ChallengeDayView = z.infer<typeof challengeDayViewSchema>;
export type ChallengePrerequisiteState = z.infer<
  typeof challengePrerequisiteStateSchema
>;
export type ChallengeIcon = z.infer<typeof challengeIconSchema>;
export type ChallengePrerequisiteProblem = z.infer<
  typeof challengePrerequisiteProblemSchema
>;
export type ChallengeSection = z.infer<typeof challengeSectionSchema>;
export type ChallengeBasicsResponse = z.infer<
  typeof challengeBasicsResponseSchema
>;
export type ChallengeQuickCheckResponse = z.infer<
  typeof challengeQuickCheckResponseSchema
>;
export type ChallengeMeResponse = z.infer<typeof challengeMeResponseSchema>;
export type ChallengePatternsResponse = z.infer<
  typeof challengePatternsResponseSchema
>;
export type AssignmentChallengeResponse = z.infer<
  typeof assignmentChallengeResponseSchema
>;
export type ChallengeEnrolment = z.infer<typeof challengeEnrolmentSchema>;
export type ChallengeMockStart = z.infer<typeof challengeMockStartSchema>;
export type CourseChallengeResponse = z.infer<
  typeof courseChallengeResponseSchema
>;
export type MyChallengesResponse = z.infer<typeof myChallengesResponseSchema>;
export type ChallengePrerequisiteDetails = z.infer<
  typeof challengePrerequisiteDetailsSchema
>;
export type ChallengePhaseLockedDetails = z.infer<
  typeof challengePhaseLockedDetailsSchema
>;
export type ChallengeItemLockedDetails = z.infer<
  typeof challengeItemLockedDetailsSchema
>;
export type ChallengeMockStartDetails = z.infer<
  typeof challengeMockStartDetailsSchema
>;
export type ChallengePickRequiredDetails = z.infer<
  typeof challengePickRequiredDetailsSchema
>;
