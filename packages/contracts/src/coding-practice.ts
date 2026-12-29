import { z } from "zod";

/**
 * Coding practice: a lecture's practice questions, written in the course
 * editor's Practice tab of that lecture; learners practise them in the
 * browser. The code runs on the learner's device (a sandboxed frame); the API
 * stores exercises, drafts and results and never runs code.
 *
 * The file, test and run shapes are kept independent of exercises so a later
 * free playground or project workspace can use the same runner and editor.
 */

/**
 * `function`: a function tested with a table of calls. `web`: an HTML page.
 * `react`: a React component. `node`: Node.js modules (require, events,
 * fs, path…) tested with a test file, run in the browser.
 */
export const codingExerciseKindSchema = z.enum([
  "function",
  "web",
  "react",
  "node",
]);
/** The language a new exercise's files start in. */
export const codingLanguageSchema = z.enum(["javascript", "typescript"]);
export const codingDifficultySchema = z.enum(["easy", "medium", "hard"]);
export const codingExerciseStatusSchema = z.enum([
  "draft",
  "published",
  "archived",
]);
export const codingSolutionPolicySchema = z.enum([
  "after_pass",
  "after_failed_submits",
  "always",
  "never",
]);
export const codingCompareSchema = z.enum(["deepEqual", "approx"]);
export const codingModeSchema = z.enum(["practice", "machine_coding"]);
export const codingTopicSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{N} .#+/-]+$/u, "Letters, digits, spaces and . # + / -.");
export const codingTopicsSchema = z.array(codingTopicSchema).max(8);

/** Limits shared by the API (validation) and the page (editor hints). */
export const CODING_LIMITS = {
  maxFiles: 10,
  maxFileBytes: 64 * 1024,
  maxSubmissionBytes: 128 * 1024,
  maxPathLength: 120,
  maxTests: 100,
  maxTestSourceBytes: 64 * 1024,
  maxStatementChars: 20_000,
  maxHints: 10,
  maxMocks: 20,
  maxTitleChars: 160,
  maxEditorialChars: 20_000,
  /** Active coding seconds one save or submit may add to the ledger. */
  maxActiveSecondsPerSave: 900,
  defaultTestTimeoutMs: 2_000,
  minTestTimeoutMs: 100,
  maxTestTimeoutMs: 5_000,
  /** Failed submissions per learner per lesson that keep their code. */
  keptFailedSubmissions: 5,
  submitsPerHour: 60,
  /** Sealed editor attempts per learner per hour. */
  attemptsPerHour: 120,
  /** Editor attempts per learner per lesson that keep their code. */
  keptEditorAttempts: 500,
  draftSavesPerMinute: 6,
} as const;

/**
 * The most characters a sealed attempt's `ct` can need. The server accepts
 * 128 KB of code; JSON writes a control character (a NUL) as 6 characters,
 * and a test message (500 characters) the same; base64url adds a third.
 */
const MAX_ATTEMPT_JSON_CHARS =
  6 * CODING_LIMITS.maxSubmissionBytes +
  CODING_LIMITS.maxTests * (6 * 500 + 200) +
  16 * 1024;
export const ATTEMPT_CIPHERTEXT_MAX_CHARS = Math.ceil(
  (MAX_ATTEMPT_JSON_CHARS * 4) / 3,
);
/** The attempt request body: the ciphertext and the rest of the envelope. */
export const ATTEMPT_REQUEST_MAX_BYTES = ATTEMPT_CIPHERTEXT_MAX_CHARS + 4096;

const uuid = z.uuid();
const shortId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Use letters, digits, - or _.");

export const codingFilePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(CODING_LIMITS.maxPathLength)
  .regex(
    /^(?!\/)(?!.*\.\.)[A-Za-z0-9_\-./]+$/,
    "Use letters, digits, -, _, . and / only.",
  );

/** One file of a workspace: starter, solution, draft or submission. */
export const codingFileSchema = z.strictObject({
  path: codingFilePathSchema,
  content: z.string().max(CODING_LIMITS.maxFileBytes),
  /** Shown but not editable (e.g. the HTML of a CSS exercise). */
  readOnly: z.boolean().optional(),
  /** Sent with the lesson and used by tests, never shown in the editor. */
  hidden: z.boolean().optional(),
});
export const codingFilesSchema = z
  .array(codingFileSchema)
  .max(CODING_LIMITS.maxFiles)
  .superRefine((files, ctx) => {
    const seen = new Set<string>();
    for (const [index, file] of files.entries()) {
      if (seen.has(file.path))
        ctx.addIssue({
          code: "custom",
          path: [index, "path"],
          message: `Two files are named ${file.path}.`,
        });
      seen.add(file.path);
    }
  });

/**
 * Where the runner starts. `function`: the file and the function the tests
 * call. `web`: the HTML page. `react`: the module that exports the App.
 */
export const codingEntrySchema = z.strictObject({
  file: codingFilePathSchema,
  name: z
    .string()
    .trim()
    .max(80)
    .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/, "Not a valid JavaScript name.")
    .optional(),
});

/**
 * An input too big to write in the table: our server calls this function of
 * a hidden file with the seed and the size, and it returns the arguments.
 */
export const codingGeneratedInputSchema = z.strictObject({
  file: codingFilePathSchema,
  name: z
    .string()
    .trim()
    .max(80)
    .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/, "Not a valid JavaScript name."),
  seed: z
    .number()
    .int()
    .min(0)
    .max(2 ** 31 - 1),
  size: z.number().int().min(1).max(10_000_000),
});

/** One row of a `function` exercise's table: call with args, expect a value. */
export const codingTestCaseSchema = z
  .strictObject({
    id: shortId,
    name: z.string().trim().min(1).max(160),
    /** `[]` for a generated case. */
    args: z.array(z.unknown()).max(20),
    /** `null` for a generated case. */
    expected: z.unknown(),
    compare: codingCompareSchema.default("deepEqual"),
    hidden: z.boolean().default(false),
    timeoutMs: z
      .number()
      .int()
      .min(CODING_LIMITS.minTestTimeoutMs)
      .max(CODING_LIMITS.maxTestTimeoutMs)
      .optional(),
    /** Makes this a generated case: only our server runs it. */
    generate: codingGeneratedInputSchema.optional(),
    /**
     * A generated case's right answer, from the author's solution. Set by the
     * API at publish; a long answer is kept as its hash.
     */
    answer: z
      .union([
        z.strictObject({ value: z.unknown() }),
        z.strictObject({ hash: z.string().regex(/^[0-9a-f]{64}$/) }),
      ])
      .optional(),
  })
  .superRefine((test, ctx) => {
    if (!test.generate) {
      if (test.answer !== undefined)
        ctx.addIssue({
          code: "custom",
          path: ["answer"],
          message: "Only a generated case has a stored answer.",
        });
      return;
    }
    if (test.args.length > 0)
      ctx.addIssue({
        code: "custom",
        path: ["args"],
        message: "A generated case takes its inputs from its generator.",
      });
    if (test.expected !== null)
      ctx.addIssue({
        code: "custom",
        path: ["expected"],
        message: "The answer of a generated case is worked out at publish.",
      });
    if (!test.hidden)
      ctx.addIssue({
        code: "custom",
        path: ["hidden"],
        message: "A generated case is always hidden.",
      });
  });

/** A test the page found in a script suite (names it, says if hidden). */
export const codingScriptTestSchema = z.strictObject({
  id: shortId,
  name: z.string().min(1).max(160),
  hidden: z.boolean(),
});

export const codingTestsSchema = z.discriminatedUnion("format", [
  z.strictObject({
    format: z.literal("cases"),
    cases: z.array(codingTestCaseSchema).max(CODING_LIMITS.maxTests),
  }),
  z.strictObject({
    format: z.literal("script"),
    source: z.string().max(CODING_LIMITS.maxTestSourceBytes),
    /**
     * The tests the author's validation run found, in order. Set by the
     * API at publish from the validation report; submissions are checked
     * against it.
     */
    tests: z.array(codingScriptTestSchema).max(CODING_LIMITS.maxTests),
    timeoutMs: z
      .number()
      .int()
      .min(CODING_LIMITS.minTestTimeoutMs)
      .max(CODING_LIMITS.maxTestTimeoutMs)
      .optional(),
  }),
]);

/** Stands in a hint for a text the learner has not been sent yet. */
export const HINT_NOT_SENT =
  "This hint is open now. Reload the page to read it.";

export const codingHintSchema = z.strictObject({
  id: shortId,
  body: z.string().trim().min(1).max(4_000),
  /** 0: shown on request at once. N: after N failed submits. */
  unlockAfterFailedSubmits: z.number().int().min(0).max(50).default(0),
});

/** A route the sandbox's `fetch` answers instead of the network. */
export const codingMockRouteSchema = z.strictObject({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  path: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^\/[^\s]*$/, "Start with /, no spaces."),
  status: z.number().int().min(100).max(599).default(200),
  body: z.unknown(),
  delayMs: z.number().int().min(0).max(5_000).default(0),
});

export const codingSettingsSchema = z.strictObject({
  mocks: z.array(codingMockRouteSchema).max(CODING_LIMITS.maxMocks).default([]),
  bestOnDesktop: z.boolean().default(false),
  /** After a failed submit, show a hidden test's input and expected value. */
  showHiddenInputs: z.boolean().default(false),
  /**
   * `machine_coding`: an interview-style round with a countdown
   * (`timeLimitMinutes`). The learner may go on after it; the submit is
   * then marked "after time".
   */
  mode: codingModeSchema.default("practice"),
  timeLimitMinutes: z.number().int().min(5).max(240).nullable().default(null),
});

/* ---------------------------------------------------------------- authoring */

export const codingExerciseVersionSchema = z.strictObject({
  id: uuid,
  versionNumber: z.number().int().positive(),
  statement: z.string(),
  starterFiles: codingFilesSchema,
  solutionFiles: codingFilesSchema,
  entry: codingEntrySchema,
  tests: codingTestsSchema,
  hints: z.array(codingHintSchema),
  settings: codingSettingsSchema,
  /** How the answer works (Markdown); learners see it by the solution policy. */
  editorial: z.string(),
  /**
   * A right but slow answer. A lab with generated cases needs one: it must
   * run out of time on at least one of them. Only there when it has files: an
   * editor opened before this key existed refuses an answer that names it.
   */
  slowSolutionFiles: codingFilesSchema.optional(),
  suiteHash: z.string(),
  validatedAt: z.string().nullable(),
  publishedAt: z.string().nullable(),
});

/** One exercise on the course editor's Practice panel. */
export const courseCodingExerciseSchema = z.strictObject({
  id: uuid,
  title: z.string(),
  kind: codingExerciseKindSchema,
  difficulty: codingDifficultySchema,
  estimatedMinutes: z.number().int().positive(),
  status: codingExerciseStatusSchema,
  latestPublishedVersion: z.number().int().positive().nullable(),
  hasUnpublishedChanges: z.boolean(),
  /** The lecture it belongs to (one row; a list for older data). */
  lectures: z.array(
    z.strictObject({
      assignmentId: uuid,
      lessonId: uuid,
      lessonTitle: z.string(),
      /** Lives only in the lesson's notes, not in learners' lab lists. */
      noteOnly: z.boolean(),
      /** A draft or published note of that lesson has a lab block for it. */
      linkedFromNote: z.boolean(),
    }),
  ),
  updatedAt: z.string(),
});
export const courseCodingExercisesResponseSchema = z.strictObject({
  exercises: z.array(courseCodingExerciseSchema),
});

export const codingAssignmentSchema = z.strictObject({
  id: uuid,
  exerciseId: uuid,
  /** Null while the exercise has no published version: learners don't see it yet. */
  exerciseVersionId: uuid.nullable(),
  versionNumber: z.number().int().positive().nullable(),
  courseId: uuid,
  lessonId: uuid.nullable(),
  required: z.boolean(),
  noteOnly: z.boolean(),
  solutionPolicy: codingSolutionPolicySchema,
  solutionAfterFailedSubmits: z.number().int().min(1).max(50),
});

/** Moves a lab between the lesson's lab list and its notes only. */
export const updateCodingAssignmentPlacementRequestSchema = z.strictObject({
  noteOnly: z.boolean(),
});

/** An exercise as its author edits it. */
export const codingExerciseSchema = z.strictObject({
  id: uuid,
  title: z.string(),
  kind: codingExerciseKindSchema,
  difficulty: codingDifficultySchema,
  estimatedMinutes: z.number().int().positive(),
  status: codingExerciseStatusSchema,
  topics: codingTopicsSchema,
  createdWithAi: z.boolean(),
  /** The version edits apply to: the draft, or the newest version. */
  editable: codingExerciseVersionSchema,
  versions: z.array(
    z.strictObject({
      id: uuid,
      versionNumber: z.number().int().positive(),
      publishedAt: z.string().nullable(),
    }),
  ),
  assignments: z.array(
    codingAssignmentSchema.extend({
      courseTitle: z.string(),
      lessonTitle: z.string(),
    }),
  ),
  updatedAt: z.string(),
});

export const createCodingExerciseRequestSchema = z.strictObject({
  /** The lecture the question belongs to; learners find it there. */
  lessonId: uuid,
  title: z.string().trim().min(1).max(CODING_LIMITS.maxTitleChars),
  kind: codingExerciseKindSchema,
  language: codingLanguageSchema.optional(),
  difficulty: codingDifficultySchema.optional(),
  estimatedMinutes: z.number().int().min(1).max(240).optional(),
  /** A lab that lives only in the lesson's notes (never required). */
  noteOnly: z.boolean().optional(),
});

export const updateCodingExerciseRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(CODING_LIMITS.maxTitleChars).optional(),
  difficulty: codingDifficultySchema.optional(),
  estimatedMinutes: z.number().int().min(1).max(240).optional(),
  statement: z.string().max(CODING_LIMITS.maxStatementChars).optional(),
  starterFiles: codingFilesSchema.optional(),
  solutionFiles: codingFilesSchema.optional(),
  entry: codingEntrySchema.optional(),
  tests: codingTestsSchema.optional(),
  hints: z.array(codingHintSchema).max(CODING_LIMITS.maxHints).optional(),
  settings: codingSettingsSchema.optional(),
  editorial: z.string().max(CODING_LIMITS.maxEditorialChars).optional(),
  slowSolutionFiles: codingFilesSchema.optional(),
  topics: codingTopicsSchema.optional(),
  /** When learners may open the editorial and answer (every lecture it is on). */
  solutionPolicy: codingSolutionPolicySchema.optional(),
  solutionAfterFailedSubmits: z.number().int().min(1).max(50).optional(),
});

/** What the author's browser found when it ran the suite. */
export const publishCodingExerciseRequestSchema = z.strictObject({
  suiteHash: z.string().min(1).max(128),
  solutionPassed: z.boolean(),
  starterFailed: z.boolean(),
  /** For a script suite: the tests found, in order. */
  scriptTests: z
    .array(codingScriptTestSchema)
    .max(CODING_LIMITS.maxTests)
    .optional(),
});

/* ------------------------------------------------------------------ learner */

export const codingLearnerStateSchema = z.strictObject({
  attempts: z.number().int().nonnegative(),
  failedAttempts: z.number().int().nonnegative(),
  passed: z.boolean(),
  firstPassedAt: z.string().nullable(),
  solutionViewed: z.boolean(),
  /** The solution may be fetched now (policy and state allow it). */
  solutionAvailable: z.boolean(),
  /** The fastest passing solve the learner's timer showed, in seconds. */
  bestSolveSeconds: z.number().int().nonnegative().nullable(),
});

/** Everything a learner's page needs to practise one lesson. */
/** Practice exercises as a learner sees them: the course's list, or a lecture's. */
export const lecturePracticeResponseSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      assignmentId: uuid,
      /** The lecture it belongs to (null: shown for the whole course). */
      lessonId: uuid.nullable(),
      title: z.string(),
      kind: codingExerciseKindSchema,
      difficulty: codingDifficultySchema,
      estimatedMinutes: z.number().int().positive(),
      status: z.enum(["new", "started", "done"]),
      /** The lecture's and its section's titles (list grouping, filters). */
      lessonTitle: z.string().nullable(),
      sectionTitle: z.string().nullable(),
      topics: codingTopicsSchema,
      mode: codingModeSchema,
      timeLimitMinutes: z.number().int().positive().nullable(),
      /**
       * Not published yet: listed only to staff who manage the course, who
       * open it as a preview (nothing they do is recorded).
       */
      draft: z.boolean().optional(),
    }),
  ),
});

export const codingLessonSchema = z.strictObject({
  assignment: z.strictObject({
    id: uuid,
    courseId: uuid,
    /** Null when opened from the course's practice list. */
    lessonId: uuid.nullable(),
    lessonTitle: z.string().nullable(),
    required: z.boolean(),
    solutionPolicy: codingSolutionPolicySchema,
    solutionAfterFailedSubmits: z.number().int(),
  }),
  exercise: z.strictObject({
    id: uuid,
    versionId: uuid,
    title: z.string(),
    kind: codingExerciseKindSchema,
    difficulty: codingDifficultySchema,
    estimatedMinutes: z.number().int().positive(),
    statement: z.string(),
    /** Editable and read-only files the learner sees. */
    starterFiles: codingFilesSchema,
    /** Files the tests use but the learner never sees. */
    supportFiles: codingFilesSchema,
    entry: codingEntrySchema,
    tests: codingTestsSchema,
    /** Big-input tests that only our server runs, on submit. */
    serverCases: z
      .array(z.strictObject({ id: shortId, name: z.string() }))
      .optional(),
    /**
     * All of them, in order. One that needs more failed submits says only
     * that: its text stays on the server.
     */
    hints: z.array(codingHintSchema),
    settings: codingSettingsSchema,
    suiteHash: z.string(),
    topics: codingTopicsSchema,
    /** The author wrote an editorial (it opens by the solution policy). */
    hasEditorial: z.boolean(),
  }),
  state: codingLearnerStateSchema,
  draft: z
    .strictObject({
      versionId: uuid,
      files: codingFilesSchema,
      updatedAt: z.string(),
    })
    .nullable(),
  /**
   * Staff trying the newest version (a draft, or edits not yet published)
   * as a student would: Run and Submit work in the browser; nothing is
   * saved or recorded.
   */
  preview: z.boolean().optional(),
  /** Set while it is in the learner's quick check: hints and answer wait. */
  quickCheck: z
    .strictObject({ slug: z.string(), title: z.string() })
    .optional(),
});

/** The hints again after a failed submit: more of them may be open now. */
export const codingHintsResponseSchema = z.strictObject({
  hints: z.array(codingHintSchema),
});

/** Seconds of coding since the last save (tab visible, recently typed). */
const activeSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(CODING_LIMITS.maxActiveSecondsPerSave);

export const saveCodingDraftRequestSchema = z.strictObject({
  versionId: uuid,
  files: codingFilesSchema,
  activeSeconds: activeSecondsSchema.optional(),
});
export const saveCodingDraftResponseSchema = z.strictObject({
  savedAt: z.string(),
});

export const codingTestResultSchema = z.strictObject({
  id: shortId,
  passed: z.boolean(),
  ms: z.number().int().min(0).max(60_000).optional(),
  /** What went wrong, shown to staff with the submission. */
  message: z.string().max(500).optional(),
});

export const submitCodingRequestSchema = z.strictObject({
  /**
   * Made once per submit on the learner's computer and kept by every retry,
   * so a submit whose answer was lost is stored once. Optional for pages
   * that were loaded before this existed.
   */
  attemptId: uuid.optional(),
  versionId: uuid,
  suiteHash: z.string().min(1).max(128),
  files: codingFilesSchema,
  results: z.array(codingTestResultSchema).max(CODING_LIMITS.maxTests),
  durationMs: z.number().int().min(0).max(600_000).optional(),
  /** What the learner's timer showed (seconds since they opened it). */
  solveSeconds: z
    .number()
    .int()
    .min(0)
    .max(30 * 24 * 3600)
    .optional(),
  activeSeconds: activeSecondsSchema.optional(),
});
export const codingCheckStatusSchema = z.enum(["checking", "checked", "error"]);

/** What the learner's computer made: one run, before it is sealed. */
export const attemptPlainSchema = z.strictObject({
  /** UUIDv7 made on the learner's computer. */
  attemptId: uuid,
  assignmentId: uuid,
  versionId: uuid,
  suiteHash: z.string().min(1).max(128),
  files: codingFilesSchema,
  results: z.array(codingTestResultSchema).max(CODING_LIMITS.maxTests),
  durationMs: z.number().int().min(0).max(600_000),
  madeAt: z.iso.datetime(),
  nodeVersion: z.string().max(40),
});
/** An attempt sealed to the server's key; only the server can open it. */
export const attemptEnvelopeSchema = z.strictObject({
  v: z.literal(1),
  kid: z.string().min(1).max(40),
  epk: z.string().max(64),
  iv: z.string().max(32),
  tag: z.string().max(32),
  ct: z.string().max(ATTEMPT_CIPHERTEXT_MAX_CHARS),
});
export const sendAttemptRequestSchema = z.strictObject({
  envelope: attemptEnvelopeSchema,
});
export const sealingKeyResponseSchema = z.strictObject({
  kid: z.string(),
  publicKey: z.string(),
});

/** The server's check of an attempt, next to what the learner's run said. */
export const codingCheckSchema = z.strictObject({
  status: codingCheckStatusSchema,
  clientPassed: z.boolean(),
  /** Null while checking or on error. */
  agreed: z.boolean().nullable(),
  serverNodeVersion: z.string().nullable(),
  /** The server's once checked; empty while checking. */
  results: z.array(codingTestResultSchema),
});

/** Stream event sent when a check finishes. */
export const CODING_CHECKED_EVENT = "coding.checked";
export const codingCheckedEventSchema = z.strictObject({
  assignmentId: uuid,
  submissionId: uuid,
  attemptId: uuid.nullable(),
});

/**
 * `passed`, `passedCount`, `totalCount` and `firstPass` are the server's
 * verdict: false or 0 while `check.status` is "checking" or "error".
 */
export const submitCodingResponseSchema = z.strictObject({
  submissionId: uuid,
  attemptId: uuid.nullable(),
  passed: z.boolean(),
  passedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  /** True when this submission completed the lesson for the first time. */
  firstPass: z.boolean(),
  check: codingCheckSchema,
  /** True only when the server itself ran the checker; false when it accepted the learner's results. */
  rerun: z.boolean().default(false),
  state: codingLearnerStateSchema,
});
/**
 * The website submit's answer. A submit without an attempt id comes from a
 * page loaded before attempt ids: its reader refuses fields it does not know
 * and would send the submit again, so it gets only the fields of that time.
 * An API from that time answers the same way.
 */
export const submitCodingOlderResponseSchema = submitCodingResponseSchema.omit({
  attemptId: true,
  check: true,
  rerun: true,
});
export const submitCodingWebsiteResponseSchema = z.union([
  submitCodingResponseSchema,
  submitCodingOlderResponseSchema,
]);

export const codingSubmissionSummarySchema = z.strictObject({
  id: uuid,
  passed: z.boolean(),
  passedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  failedTestIds: z.array(z.string()),
  versionNumber: z.number().int().positive(),
  createdAt: z.string(),
  /** Null when the code was not kept (older failed attempts). */
  files: codingFilesSchema.nullable(),
  /** Each test's result, in suite order (empty for older rows). */
  results: z.array(codingTestResultSchema),
  durationMs: z.number().int().nonnegative().nullable(),
  /** The learner's timer at this submit. */
  solveSeconds: z.number().int().nonnegative().nullable(),
  status: codingCheckStatusSchema,
  attemptId: uuid.nullable(),
  source: z.enum(["website", "editor"]),
  /** True only when the server itself ran the checker for this submission. */
  rerun: z.boolean().default(false),
});
/** `source` keeps only that source's submissions, before the history limit. */
export const codingSubmissionsQuerySchema = z.object({
  source: z.enum(["editor", "website"]).optional(),
});
export const codingSubmissionsResponseSchema = z.strictObject({
  submissions: z.array(codingSubmissionSummarySchema),
});

export const codingSolutionResponseSchema = z.strictObject({
  files: codingFilesSchema,
  /** The author's explanation (Markdown); may be empty. */
  editorial: z.string(),
  state: codingLearnerStateSchema,
});

/* --------------------------------------------------------------- AI writing */

/** "auto": the AI picks what fits the lecture best. */
export const generateCodingExerciseRequestSchema = z.strictObject({
  lessonId: uuid,
  /** What the author wants, in their own words; empty: AI chooses. */
  brief: z.string().trim().max(2_000).optional(),
  kind: z.union([codingExerciseKindSchema, z.literal("auto")]).default("auto"),
  difficulty: z
    .union([codingDifficultySchema, z.literal("auto")])
    .default("auto"),
  language: codingLanguageSchema.default("javascript"),
  mode: codingModeSchema.default("practice"),
  timeLimitMinutes: z.number().int().min(5).max(240).nullable().optional(),
});

/** Ask the AI to change the editable version of a question. */
export const reviseCodingExerciseRequestSchema = z.strictObject({
  /** "Add edge cases", "make it harder"… Empty: fix what the check found. */
  instruction: z.string().trim().max(2_000).optional(),
  /** What the author's Check tests found, as plain text. */
  checkReport: z.string().max(8_000).optional(),
});

/**
 * The streamed answer of the AI routes: one JSON object per line. Progress
 * lines while the AI writes, then `done` with the saved question, or
 * `error`.
 */
export const codingAiStreamEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("progress"),
    stage: z.enum(["context", "writing", "checking", "saving"]),
    message: z.string(),
    /** Characters written so far (the writing stage). */
    chars: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({
    type: z.literal("done"),
    exercise: codingExerciseSchema,
    /** One-line summary of what the AI made or changed. */
    summary: z.string(),
  }),
  z.strictObject({
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
]);

/* ----------------------------------------------------------- learner stats */

const difficultyCountsSchema = z.strictObject({
  easy: z.number().int().nonnegative(),
  medium: z.number().int().nonnegative(),
  hard: z.number().int().nonnegative(),
});

/** A learner's practice at a glance (one course, or all of them). */
export const codingPracticeStatsSchema = z.strictObject({
  solved: difficultyCountsSchema,
  /** Questions the learner can open now. */
  available: difficultyCountsSchema,
  attempted: z.number().int().nonnegative(),
  submissions: z.number().int().nonnegative(),
  activeMinutes: z.number().int().nonnegative(),
  streak: z.strictObject({
    /** Days in a row (ending today or yesterday) with a submit. */
    current: z.number().int().nonnegative(),
    best: z.number().int().nonnegative(),
  }),
  /** Submits per day for the last year (days with none left out). */
  calendar: z.array(
    z.strictObject({
      date: z.string(),
      submissions: z.number().int().positive(),
      solved: z.number().int().nonnegative(),
    }),
  ),
  recent: z.array(
    z.strictObject({
      assignmentId: uuid,
      courseId: uuid,
      title: z.string(),
      difficulty: codingDifficultySchema,
      passed: z.boolean(),
      createdAt: z.string(),
    }),
  ),
  timeZone: z.string(),
});

/** The learner's courses that have practice, for /practice. */
export const practiceCoursesResponseSchema = z.strictObject({
  courses: z.array(
    z.strictObject({
      courseId: uuid,
      slug: z.string(),
      title: z.string(),
      thumbnailUrl: z.string().nullable(),
      total: z.number().int().nonnegative(),
      solved: z.number().int().nonnegative(),
      attempted: z.number().int().nonnegative(),
      lastActivityAt: z.string().nullable(),
    }),
  ),
});

/* -------------------------------------------------------------------- staff */

export const codingAssignmentAnalyticsSchema = z.strictObject({
  exerciseTitle: z.string(),
  lessonTitle: z.string(),
  learnersWithAccess: z.number().int().nonnegative(),
  opened: z.number().int().nonnegative(),
  submitted: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  medianAttemptsToPass: z.number().nonnegative().nullable(),
  solutionViewedBeforePass: z.number().int().nonnegative(),
  /** Tests ordered by how many learners' latest attempt failed them. */
  tests: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      hidden: z.boolean(),
      failedBy: z.number().int().nonnegative(),
    }),
  ),
  learners: z.array(
    z.strictObject({
      userId: uuid,
      name: z.string(),
      email: z.string().nullable(),
      attempts: z.number().int().nonnegative(),
      passed: z.boolean(),
      firstPassedAt: z.string().nullable(),
      solutionViewedBeforePass: z.boolean(),
      lastSubmittedAt: z.string().nullable(),
    }),
  ),
});

export type CodingExerciseKind = z.infer<typeof codingExerciseKindSchema>;
export type CodingDifficulty = z.infer<typeof codingDifficultySchema>;
export type CodingExerciseStatus = z.infer<typeof codingExerciseStatusSchema>;
export type CodingSolutionPolicy = z.infer<typeof codingSolutionPolicySchema>;
export type CodingCompare = z.infer<typeof codingCompareSchema>;
export type CodingFile = z.infer<typeof codingFileSchema>;
export type CodingEntry = z.infer<typeof codingEntrySchema>;
export type CodingGeneratedInput = z.infer<typeof codingGeneratedInputSchema>;
export type CodingTestCase = z.infer<typeof codingTestCaseSchema>;
export type CodingScriptTest = z.infer<typeof codingScriptTestSchema>;
export type CodingTests = z.infer<typeof codingTestsSchema>;
export type CodingHint = z.infer<typeof codingHintSchema>;
export type CodingMockRoute = z.infer<typeof codingMockRouteSchema>;
export type CodingSettings = z.infer<typeof codingSettingsSchema>;
export type CodingExerciseVersion = z.infer<typeof codingExerciseVersionSchema>;
export type CourseCodingExercise = z.infer<typeof courseCodingExerciseSchema>;
export type CourseCodingExercisesResponse = z.infer<
  typeof courseCodingExercisesResponseSchema
>;
export type LecturePracticeResponse = z.infer<
  typeof lecturePracticeResponseSchema
>;
export type CodingExercise = z.infer<typeof codingExerciseSchema>;
export type CodingAssignment = z.infer<typeof codingAssignmentSchema>;
export type UpdateCodingAssignmentPlacementRequest = z.infer<
  typeof updateCodingAssignmentPlacementRequestSchema
>;
export type CreateCodingExerciseRequest = z.infer<
  typeof createCodingExerciseRequestSchema
>;
export type UpdateCodingExerciseRequest = z.infer<
  typeof updateCodingExerciseRequestSchema
>;
export type PublishCodingExerciseRequest = z.infer<
  typeof publishCodingExerciseRequestSchema
>;
export type CodingLanguage = z.infer<typeof codingLanguageSchema>;
export type CodingLearnerState = z.infer<typeof codingLearnerStateSchema>;
export type CodingLesson = z.infer<typeof codingLessonSchema>;
export type CodingHintsResponse = z.infer<typeof codingHintsResponseSchema>;
export type SaveCodingDraftRequest = z.infer<
  typeof saveCodingDraftRequestSchema
>;
export type CodingTestResult = z.infer<typeof codingTestResultSchema>;
export type SubmitCodingRequest = z.infer<typeof submitCodingRequestSchema>;
export type AttemptPlain = z.infer<typeof attemptPlainSchema>;
export type AttemptEnvelope = z.infer<typeof attemptEnvelopeSchema>;
export type SendAttemptRequest = z.infer<typeof sendAttemptRequestSchema>;
export type SealingKeyResponse = z.infer<typeof sealingKeyResponseSchema>;
export type CodingCheck = z.infer<typeof codingCheckSchema>;
export type CodingCheckedEvent = z.infer<typeof codingCheckedEventSchema>;
export type SubmitCodingResponse = z.infer<typeof submitCodingResponseSchema>;
export type CodingSubmissionSummary = z.infer<
  typeof codingSubmissionSummarySchema
>;
export type CodingSolutionResponse = z.infer<
  typeof codingSolutionResponseSchema
>;
export type CodingAssignmentAnalytics = z.infer<
  typeof codingAssignmentAnalyticsSchema
>;
export type CodingMode = z.infer<typeof codingModeSchema>;
export type GenerateCodingExerciseRequest = z.input<
  typeof generateCodingExerciseRequestSchema
>;
export type ReviseCodingExerciseRequest = z.infer<
  typeof reviseCodingExerciseRequestSchema
>;
export type CodingAiStreamEvent = z.infer<typeof codingAiStreamEventSchema>;
export type CodingPracticeStats = z.infer<typeof codingPracticeStatsSchema>;
export type PracticeCoursesResponse = z.infer<
  typeof practiceCoursesResponseSchema
>;
