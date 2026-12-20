# Quiz and Lab Blocks in Lesson Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can link a practice quiz and a coding lab into a lesson note. Learners answer the quiz one question at a time and solve the lab inside the note.

**Architecture:** Two new note block types, `quiz` and `lab`, each hold only an id. The quiz module grades a note question with its existing `gradeQuizQuestion`. The lab block reuses the lab page's runner, draft, timer and submit hooks, so a pass in the note is the same pass. Learner and staff routes sit next to the existing note routes. The reader and editor get the blocks through `NoteBlocksEnvironment` and Tiptap atom nodes.

**Tech Stack:** Zod (`packages/contracts`), `packages/lesson-notes` (`node --test` with tsx), Fastify plus Kysely (`apps/api`), React with TanStack Query and Tiptap 3 (`apps/web`), Playwright journeys.

**Spec:** `docs/superpowers/specs/2026-12-02-notes-quiz-and-lab-design.md`. It is approved and is the source of every value below. Read it first.

## Global Constraints

- The branch is `feat/notes-quiz-and-lab`, cut from `dev`. Never commit to `dev` or `development`. Never push.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `docs/superpowers/` is in `.git/info/exclude`. Add files there with `git add -f`.
- Commit hooks need pnpm: `corepack enable --install-directory <scratch dir> pnpm`, then put that directory on `PATH`. Never use `--no-verify`.
- Never run `db:migrate` or `db:seed` on the main `veolms` DB. Flow and journey tests use their own Docker Postgres.
- No frontend unit tests under `apps/web`. Browser tests are journeys. Find elements by role, label or text.
- Never change, skip or delete an existing test to get a green run. If an existing test fails, stop and report whether the app or the test is wrong.
- Before each commit touching `apps/web`, run `pnpm --filter @veolms/web typecheck` and `pnpm lint`. Also run the production-build memory regression suite (`apps/web/AGENTS.md` §memory). If that suite is not in the repo, say so in the task report and do not claim it passed.
- Layering: `apps/api/AGENTS.md` (routes, controller, service, repository) and `apps/web/AGENTS.md` (UI, then query hook, then service, then `api-client`). Use contracts from `@veolms/contracts` only.
- Block caps: at most 3 `quiz` blocks and 3 `lab` blocks per note. A note quiz has at most 5 questions. Option `feedback` is at most 300 characters.
- Rate limit on the check route: 30 per user per minute.
- Copy, verbatim from the spec:
  - wrong, no reason: "Not quite. Try again."
  - missing right answer: "Not all the right answers are picked."
  - picker warning: "Learners can check these answers as often as they like. Don't reuse graded quiz questions here."
  - lab footer: "Hints and the solution are on the full lab", and after a pass that unlocks the solution, "See the solution on the full lab"
  - quiz end: "{n} of {total} right on the first try."
- Problem codes (string union `NoteLinkProblem`): `graded`, `unpublished`, `deleted`, `too_many_questions`, `short_answer`, `other_lesson`, `duplicate`.
- Error codes: `NOTE_LINK_INVALID` (400), `NOTE_QUIZ_INVALID_ANSWER` (400), `NOTE_QUIZ_GRADED` (409), `NOTE_QUIZ_CHANGED` (409), `NOTE_QUIZ_NOT_FOUND` (404). Coded errors use `httpError(status, code, message, issues?)`. Issues are `{ path, message }`.

## Review Focus

1. **A quiz republished while the learner is in the middle of it.** The check answers `NOTE_QUIZ_CHANGED`, and the reader reloads the quiz and starts again without an error screen. Pinned in Task 5's flow test and Task 8's reader.
2. **A link that breaks after publish** (quiz archived, deleted or assigned; lab unpublished). Only that block disappears for learners; the rest of the note reads normally. Pinned in Task 5's flow test (404 and 409) and Task 11's journey (a deleted quiz leaves the note readable).
3. **The same lab linked twice** would give two editors on one draft that overwrite each other. Publish refuses it with `duplicate`. Pinned in Task 6's flow test.
4. **Opening a note must not load the lab.** With the Practice fold closed, no request goes to `/coding-assignments/`. Pinned in Task 11's journey.
5. **A multiple-choice answer with one wrong pick and one missed right option.** The reason is the wrong pick's feedback, not the "missing" line. Pinned in Task 4's unit test.

---

### Task 1: Quiz and lab blocks in the note format

**Files:**

- Modify: `packages/contracts/src/course/lesson-notes.ts` (`NoteBlock` union ~297-312, `blockSchemas` 356-471, `lessonNoteDocSchema` 500)
- Modify: `packages/lesson-notes/src/doc.ts`, `markdownDigest.ts`, `tiptap/types.ts`, `tiptap/toDoc.ts`, `tiptap/fromDoc.ts`, `index.ts`
- Test: `packages/lesson-notes/src/schema.test.ts`, `doc.test.ts`, `markdownDigest.test.ts`, `tiptap/roundTrip.test.ts` (new test cases only, existing cases untouched)

**Interfaces:**

- Produces, in contracts:
  ```ts
  export interface NoteQuizBlock {
    type: "quiz";
    quizId: string;
  }
  export interface NoteLabBlock {
    type: "lab";
    assignmentId: string;
  }
  export const NOTE_LINK_BLOCK_LIMIT = 3;
  ```
  Both are in the `NoteBlock` union and `blockSchemas` as `z.strictObject` with `z.uuid()`.
- Produces, in `@veolms/lesson-notes`:

  ```ts
  export interface NoteLinkRef {
    kind: "quiz" | "lab";
    id: string;
    path: string;
  } // path like "/blocks/4/children/1"
  export function noteLinkRefs(doc: LessonNoteDoc): NoteLinkRef[]; // document order
  export function noteHasLinkBlocks(doc: LessonNoteDoc): boolean;
  ```

  Tiptap node names are `TIPTAP_NODE.quiz = "noteQuiz"` and `TIPTAP_NODE.lab = "noteLab"`, with attrs `{quizId}` and `{assignmentId}`.

- [ ] **Step 1: Write the failing schema tests** in `schema.test.ts`:

```ts
test("a quiz and a lab block pass at the top level and inside a toggle and a toggle heading", () => {
  const quiz = { type: "quiz", quizId: UUID_A },
    lab = { type: "lab", assignmentId: UUID_B };
  assert.ok(lessonNoteDocSchema.safeParse(doc(quiz, lab)).success);
  assert.ok(
    lessonNoteDocSchema.safeParse(
      doc({ type: "toggle", summary: [], open: false, children: [lab] }),
    ).success,
  );
  assert.ok(
    lessonNoteDocSchema.safeParse(doc(toggleHeading("Practice", [lab])))
      .success,
  );
});
test("quiz and lab blocks are refused inside columns, lists, quotes and callouts", () => {
  /* one safeParse per parent, each .success === false */
});
test("a quiz block with any other key is refused", () => {
  /* { type:"quiz", quizId, title:"x" } fails */
});
test("a fourth quiz block or a fourth lab block is refused", () => {
  /* 3 pass, 4 fail, for each kind */
});
```

Use the file's existing doc and paragraph helpers. Build `toggle` with the exact fields the file's existing toggle test uses.

- [ ] **Step 2: Run it and check that it fails**

Run: `pnpm test:notes`
Expected: FAIL, with the new tests failing because `quiz` is not a valid `type`.

- [ ] **Step 3: Add the two block schemas and the placement and cap rules**

Add the two schemas to `blockSchemas`. Put both rules in `lessonNoteDocSchema`'s existing `superRefine`:

- walk the tree with the same child lists `childBlockLists` uses;
- add a Zod issue at the block's path when a `quiz` or `lab` sits under any parent other than the doc root, `toggle` or `heading`;
- add an issue when either kind passes `NOTE_LINK_BLOCK_LIMIT`.

- [ ] **Step 4: Write the failing helper and round-trip tests**
  - `doc.test.ts`: `noteLinkRefs` returns refs in document order with paths `"/blocks/0"` and `"/blocks/2/children/0"`. `noteHasLinkBlocks` is true for each kind and false for a plain doc.
  - `markdownDigest.test.ts`: a doc of one paragraph plus quiz and lab blocks digests to exactly the paragraph's digest. `notePlainText` is unchanged by link blocks.
  - `roundTrip.test.ts`: `toDoc(fromDoc(d))` deep-equals `d` for a doc with both blocks, one of them inside a toggle.

- [ ] **Step 5: Implement the helpers and the Tiptap mapping**

Add `noteLinkRefs` and `noteHasLinkBlocks` to `doc.ts`. Make `markdownDigest` and `notePlainText` skip both types. Add `quiz: "noteQuiz"` and `lab: "noteLab"` to `TIPTAP_NODE`. Map them in `toDoc.ts` next to `N.toc` (612) and in `fromDoc.ts` next to `"toc"` (200), carrying the id attr.

- [ ] **Step 6: Run the tests and check that they pass**

Run: `pnpm test:notes`, then `pnpm --filter @veolms/contracts typecheck`
Expected: PASS. The `NoteBlockList.tsx` switch in `apps/web` now fails typecheck because it does not handle the new types. Task 8 fixes that. Add temporary `case "quiz": case "lab": return null;` lines there now so the web keeps building.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src/course/lesson-notes.ts packages/lesson-notes/src apps/web/src/lesson-notes/blocks/NoteBlockList.tsx
git commit -m "feat(notes): quiz and lab blocks in the note format"
```

### Task 2: Personal notes refuse quiz and lab blocks

**Files:**

- Modify: `apps/api/src/modules/learning/discussions/notes/note-doc.ts` (`parseLearnerNoteDoc`)
- Test: `apps/api/src/modules/learning/discussions/notes/note-doc.test.ts` (it exists: add new cases with its `await test(...)` style and `doc(...)` helper; leave the existing cases untouched)

**Interfaces:**

- Consumes: `noteHasLinkBlocks` (Task 1).

- [ ] **Step 1: Write the failing test**

```ts
test("a personal note with a quiz block is refused", () => {
  assert.throws(
    () =>
      parseLearnerNoteDoc({
        schemaVersion: 1,
        blocks: [{ type: "quiz", quizId: UUID }],
      }),
    (e: AppError) => e.statusCode === 400 && e.code === "NOTES_INVALID",
  );
});
// the same test for a lab block, and one where the lab block sits inside a toggle
test("a personal note of plain blocks still parses", () => {
  /* returns the doc */
});
```

- [ ] **Step 2: Run it and check that it fails**

Run: `pnpm test:api`
Expected: the three refusal tests FAIL (nothing is thrown).

- [ ] **Step 3: Refuse link blocks in `parseLearnerNoteDoc`**

After `checkNoteDoc` succeeds, throw `httpError(400, "NOTES_INVALID", "Personal notes can't hold quizzes or labs.")` when `noteHasLinkBlocks(doc)` is true.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `pnpm test:api`
Expected: PASS.

- [ ] **Step 5: Commit** `apps/api/src/modules/learning/discussions/notes/note-doc.ts` and its test, with the message `fix(notes): personal notes refuse quiz and lab blocks`.

### Task 3: A reason per quiz option (storage, API, graded result)

**Files:**

- Create: `packages/database/migrations/20261202120000-quiz-option-feedback.ts`
- Modify: `packages/database/src/schema/quizzes.schema.ts:44` (`feedback: string | null`)
- Modify: `packages/contracts/src/quiz.ts`:
  - `quizOptionInputSchema` (210)
  - the options inside `quizAuthoringQuestionSchema` (140)
  - `quizResultSchema` answers (~378)
- Modify: `apps/api/src/modules/quizzes/shared/quiz.repository.ts`:
  - `listOptions` (420) selects `feedback`
  - `insertOptions` (521) accepts it
- Modify: `apps/api/src/modules/quizzes/authoring/authoring.service.ts`. Write `feedback` everywhere options are inserted (~200, ~351, ~481, ~553), and in the copy path.
- Modify: `apps/api/src/modules/quizzes/attempts/attempt.result.ts:191`, `attempt.service.ts:659`, `attempt.closing.ts:110`
- Modify: `apps/web/src/quizzes/quizBuilderDraft.ts`, `apps/web/src/quizzes/QuizAuthoringPanel.tsx`, `apps/web/src/quizzes/attempt/QuizResultView.tsx`
- Test: create `apps/api/src/modules/quizzes/shared/quiz-option-feedback.test.ts`. The flow cases are in Task 5's new flow file.

**Interfaces:**

- Produces, in contracts:
  - `quizOptionInputSchema.feedback: z.string().trim().max(300).nullable().optional()`;
  - authoring option `feedback: string | null`;
  - result answer `pickedOptionFeedback: { optionId: string; text: string }[]`, filled only when `scope.revealAnswers`, otherwise `[]`.
- Never on `quizOptionSchema` (learner attempt options).

- [ ] **Step 1: Write the failing contract tests**

```ts
test("an option accepts a 300-character reason and refuses 301", () => {
  assert.ok(
    quizOptionInputSchema.safeParse({
      text: "A",
      isCorrect: false,
      feedback: "x".repeat(300),
    }).success,
  );
  assert.ok(
    !quizOptionInputSchema.safeParse({
      text: "A",
      isCorrect: false,
      feedback: "x".repeat(301),
    }).success,
  );
});
test("the learner attempt option has no feedback field", () => {
  assert.deepEqual(Object.keys(quizOptionSchema.shape).sort(), ["id", "text"]);
});
```

- [ ] **Step 2: Run them and check that they fail**

Run: `pnpm test:api`
Expected: the first test FAILS. The second may already pass; it guards against a regression.

- [ ] **Step 3: Write the migration**

Copy the style of `20261128100000-quiz-importance.ts`:

- `up`: `alter table quiz_question_options add column if not exists feedback text check (char_length(feedback) <= 300)`
- `down`: drop the column.

Then update the Kysely type and the contracts.

- [ ] **Step 4: Read and write `feedback` in the repository and the authoring service**

`updateQuestion` re-inserts options, so carry `feedback` through on that path too. Unknown or missing means `null`.

- [ ] **Step 5: Fill `pickedOptionFeedback` in graded results**

Fill it only where `explanation` is already revealed. Load the picked options' feedback with the same scope gate as `listGradingQuestions` (`scope.includeFeedback && scope.revealAnswers`).

- [ ] **Step 6: Run the tests and typecheck**

Run: `pnpm test:api`, then `pnpm --filter @veolms/api typecheck`
Expected: PASS.

- [ ] **Step 7: Add the reason field to the quiz builder**

- `apps/web/src/quizzes/quizBuilderDraft.ts:12`: `QuizBuilderOptionDraft` gets `feedback: string`, with `""` meaning none.
- `sendableQuizOptions` (207) and `toCreateQuizQuestionRequest` (~274) send `feedback: text.trim() || null`.
- `QuizAuthoringPanel.tsx`:
  - under each option's text input (2559-2581), add one input labelled "Why this is wrong / right" (`maxLength={300}`) that autosaves the same way the option text does (`scheduleAutoSaveQuestion`, `flushQuestionSave`);
  - `flushQuestionSave`'s payload (1063-1075) carries `feedback`;
  - `initialOptions` (146) reads it.

- [ ] **Step 8: Show the reason on the graded result**

In `apps/web/src/quizzes/attempt/QuizResultView.tsx`, render `answer.pickedOptionFeedback` texts under the explanation (337-346), with the same `QuizFormattedText` treatment and the label "Why".

- [ ] **Step 9: Typecheck, lint and run the quiz journey**

Run: `pnpm --filter @veolms/web typecheck`, then `pnpm lint`, then `pnpm test:browser 17-quiz-attempt`
Expected: PASS. Then check in the browser that a reason typed in the builder survives a reload and appears on a graded result after a wrong pick.

- [ ] **Step 10: Commit** with the message `feat(quizzes): a one-line reason per answer option`.

### Task 4: Grading one note question in the quiz module

**Files:**

- Create: `apps/api/src/modules/quizzes/notes/note-quiz.service.ts`
- Create: `apps/api/src/modules/quizzes/notes/note-quiz.verdict.ts`
- Test: create `apps/api/src/modules/quizzes/notes/note-quiz.verdict.test.ts`
- Create: `packages/contracts/src/course/lesson-note-quiz.ts`, exported from the contracts index

**Interfaces:**

- Produces, in contracts:
  ```ts
  noteQuizSchema; // { quizId, title, questions: { id, type: "single_choice"|"multiple_choice"|"true_false", prompt, options: { id, text }[] }[] }
  noteQuizCheckRequestSchema; // { questionId: uuid, optionIds: uuid[] (1..10) }
  noteQuizCheckResponseSchema; // { correct: boolean, reason: string | null, missedRight: boolean }
  noteLinkProblemSchema; // z.enum([...the 7 problem codes])
  ```
- Produces, in the API:
  ```ts
  // note-quiz.verdict.ts (pure)
  export function noteQuestionVerdict(input: {
    questionType: string;
    explanation: string | null;
    options: {
      id: string;
      isCorrect: boolean;
      feedback: string | null;
      position: number;
    }[];
    pickedIds: readonly string[];
  }): NoteQuizCheckResponse;
  // note-quiz.service.ts
  export async function noteQuizProblem(
    db: DatabaseExecutor,
    quizId: string,
  ): Promise<NoteLinkProblem | null>;
  export async function loadNoteQuiz(
    db: DatabaseExecutor,
    quizId: string,
  ): Promise<NoteQuiz>; // throws NOTE_QUIZ_NOT_FOUND / NOTE_QUIZ_GRADED
  export async function checkNoteQuestion(
    db: DatabaseExecutor,
    quizId: string,
    req: NoteQuizCheckRequest,
  ): Promise<NoteQuizCheckResponse>; // also NOTE_QUIZ_CHANGED
  ```
- `noteQuizProblem` order:
  1. `deleted`: `findQuiz` returns nothing.
  2. `unpublished`: `status !== "published"`, or there is no published version (`findLatestVersion(db, id, true)`).
  3. `graded`: `listAssignmentRefsForQuizzes` is non-empty.
  4. `short_answer`: any question has that type.
  5. `too_many_questions`: more than 5 questions.
  6. Otherwise `null`.
- `loadNoteQuiz` maps `deleted`, `unpublished`, `short_answer` and `too_many_questions` to 404 `NOTE_QUIZ_NOT_FOUND`, and `graded` to 409 `NOTE_QUIZ_GRADED`.

- [ ] **Step 1: Write the failing verdict tests**

```ts
test("a right single choice gives the explanation", () =>
  assert.deepEqual(v("single_choice", ["B"]), {
    correct: true,
    reason: "Because B.",
    missedRight: false,
  }));
test("a wrong pick gives that option's feedback", () =>
  assert.deepEqual(v("single_choice", ["A"]), {
    correct: false,
    reason: "A is the browser.",
    missedRight: false,
  }));
test("a wrong pick without feedback gives a null reason", () =>
  assert.deepEqual(v("single_choice", ["C"]), {
    correct: false,
    reason: null,
    missedRight: false,
  }));
test("multiple choice: two wrong picks give the first wrong pick's feedback by option position", () => {
  /* picked [D, A] -> A's feedback */
});
test("multiple choice: a wrong pick plus a missed right gives the wrong pick's feedback, missedRight false", () => {
  /* Review Focus 5 */
});
test("multiple choice: only right picks, one missing, gives missedRight true and a null reason", () => {});
test("true/false right and wrong", () => {});
```

`v` builds options A (wrong, with feedback "A is the browser."), B (right), C (wrong, no feedback) and D (wrong, with feedback). The explanation is "Because B.". Correctness comes from `gradeQuizQuestion`.

- [ ] **Step 2: Run them and check that they fail**

Run: `pnpm test:api`
Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement `noteQuestionVerdict`**

Compute `correct` with `gradeQuizQuestion({ questionType, points: 1, selectedOptionIds: pickedIds, correctOptionIds })`. When wrong:

- take the wrong picks sorted by `position`; the first one's `feedback` is the reason;
- if there are no wrong picks, `missedRight` is true and the reason is `null`.

- [ ] **Step 4: Implement the service functions**

Use the repository functions named above. `checkNoteQuestion`:

- finds the question in the quiz's latest published version, and throws 409 `NOTE_QUIZ_CHANGED` if it is not there;
- throws 400 `NOTE_QUIZ_INVALID_ANSWER` if an option id is not one of that question's options;
- loads options with `is_correct` and `feedback`, then calls `noteQuestionVerdict`.

- [ ] **Step 5: Run the tests and typecheck**

Run: `pnpm test:api`, then `pnpm --filter @veolms/api typecheck`
Expected: PASS.

- [ ] **Step 6: Commit** with the message `feat(quizzes): grade one note question with its reason`.

### Task 5: Learner routes for the note quiz

**Files:**

- Modify: `apps/api/src/modules/courses/course/course.routes.ts` (after the notes route ~437), `course.controller.ts`, `course.service.ts` (next to `getLessonNotes` 1962)
- Modify: `apps/api/src/modules/courses/notes/lesson-notes.service.ts` (add `publishedLinkRefs`)
- Create: `apps/api/test/flows/51-notes-quiz-and-lab.flow.test.ts`. Add a row to `apps/api/test/flows/README.md`.

**Interfaces:**

- Consumes: `loadNoteQuiz`, `checkNoteQuestion` (Task 4); `noteLinkRefs` (Task 1); `findReadableLesson` (course.service:1788).
- Produces:
  - `GET /v1/courses/:courseId/lessons/:lessonId/notes/quizzes/:quizId`: 200 `noteQuizSchema`.
  - `POST /v1/courses/:courseId/lessons/:lessonId/notes/quizzes/:quizId/check`: 200 `noteQuizCheckResponseSchema`.
  - `lessonNotesService.publishedLinkRefs(lessonId): Promise<NoteLinkRef[]>`, which is `[]` when there is no published note.
- Both routes:
  - use the notes route's `preHandler` plus `Cache-Control: private, no-store`;
  - check `findReadableLesson(courseId, lessonId, user, () => false)` first;
  - answer 404 `NOTE_QUIZ_NOT_FOUND` unless the quiz id appears in `publishedLinkRefs` as kind `quiz`.
- The check route adds `config: { rateLimit: { max: 30, timeWindow: "1 minute", hook: "preHandler", keyGenerator: (r) => r.user?.id ?? r.ip } }`. If an equivalent `perPerson` helper exists outside `assistant/`, use it; do not import across modules.

- [ ] **Step 1: Write the failing flow tests**

Write them in `51-notes-quiz-and-lab.flow.test.ts`, with setup copied from `39-lesson-notes.flow.test.ts`. Create the note quiz as admin with `POST /v1/quizzes/complete` and publish it. Never assign it. Its questions:

1. single choice with feedback on one wrong option;
2. multiple choice;
3. true/false.

```ts
await test("a learner reads a note quiz with no answer key", async () => {
  // publish a note with { type:"quiz", quizId }, enrolled learner GETs the quiz
  // assert no option has isCorrect or feedback; prompts and ids match
});
await test("checking a wrong option gives its reason, the right one gives the explanation", async () => {});
await test("a learner without access to the lesson gets 403", async () => {
  /* not enrolled, non-preview lesson */
});
await test("a quiz not linked in the published note gives 404", async () => {});
await test("a quiz assigned to a lesson after publish gives 409 NOTE_QUIZ_GRADED on read and check", async () => {});
await test("a quiz archived after publish gives 404", async () => {
  /* PATCH /quizzes/:id/status draft */
});
await test("an old question id after the quiz is republished gives 409 NOTE_QUIZ_CHANGED", async () => {});
await test("option feedback saved by staff comes back in the authoring view and in a graded result", async () => {
  // second, graded quiz with feedback_mode after_submit; learner submits a wrong pick; result answer has pickedOptionFeedback
});
```

- [ ] **Step 2: Run them and check that they fail**

Run: `docker compose up -d postgres`, then `node apps/api/test/flows/setup/prepare-database.ts`, then `node --test apps/api/test/flows/51-notes-quiz-and-lab.flow.test.ts`
Expected: FAIL with 404 on the new routes. The feedback test passes, because Task 3 already built it.

- [ ] **Step 3: Implement the routes, controller and service methods**

Follow the existing notes route layering.

- [ ] **Step 4: Run the flow file and `pnpm test:api`**

Expected: PASS.

- [ ] **Step 5: Commit** with the message `feat(notes): learners read and check a note quiz`.

### Task 6: Publish checks and the staff link routes

**Files:**

- Modify: `apps/api/src/modules/courses/notes/lesson-notes.service.ts`. Add to `publish` (241) after `assertNoteMedia` (260). Add new `linkOptions` and `links`.
- Modify: `apps/api/src/modules/courses/notes/lesson-notes.controller.ts`, `apps/api/src/modules/courses/curriculum/curriculum.routes.ts` (after the publish route, ~187)
- Modify: `apps/api/src/modules/coding-practice/learner/learner.service.ts`. Export `noteLabProblem` there, so the notes service never reads coding tables.
- Modify: `packages/contracts/src/course/lesson-note-quiz.ts` (`noteLinkOptionsSchema`, `noteLinksSchema`)
- Test: add cases to `apps/api/test/flows/51-notes-quiz-and-lab.flow.test.ts`, the new file from Task 5.

**Interfaces:**

- Consumes: `noteQuizProblem` (Task 4), `noteLinkRefs` (Task 1), `findAssignment` / `listLecturePractice` (coding repository 183, 280).
- Produces:
  ```ts
  // coding-practice learner.service.ts
  export async function noteLabProblem(
    db: DatabaseExecutor,
    assignmentId: string,
    lessonId: string,
  ): Promise<"other_lesson" | "unpublished" | "deleted" | null>;
  // contracts
  noteLinkOptionsSchema; // { quizzes: { quizId, title, questionCount }[], labs: { assignmentId, title, kind, estimatedMinutes: number | null }[] }
  noteLinksSchema; // { quizzes: { quizId, title: string | null, questionCount: number | null, problem: NoteLinkProblem | null, canOpenInBuilder: boolean }[],
  //   labs: { assignmentId, title: string | null, kind: CodingExerciseKind | null, problem: NoteLinkProblem | null }[] }
  ```
  - `GET /v1/courses/:id/lessons/:lessonId/notes/link-options`
  - `GET /v1/courses/:id/lessons/:lessonId/notes/links?quizIds=a,b&assignmentIds=c` (at most 10 ids per list)
  - Both routes: `preHandler: ctx.authorize("lesson.content.update", "lesson")`, plus `getCourseAndVerifyOwner`, as the draft route does.
  - `canOpenInBuilder`: the caller is the quiz's creator, or `reachesEveryQuiz(db, actor, "quiz.update")` is true.
- Publish refuses with 400 `NOTE_LINK_INVALID`. Its `issues` has one entry per broken ref: `{ path: ref.path, message: problem }`. A second ref to the same id is `duplicate`.

- [ ] **Step 1: Write the failing flow tests** in `51-notes-quiz-and-lab.flow.test.ts`:

```ts
await test("publish refuses a graded quiz, a short-answer quiz and another lesson's lab", async () => {
  // failsWith(400, "NOTE_LINK_INVALID"); issues paths "/blocks/0", "/blocks/1", "/blocks/2"; messages graded, short_answer, other_lesson
});
await test("publish refuses the same lab twice with duplicate", async () => {}); // Review Focus 3
await test("a draft may point at an unpublished quiz; publish then refuses it as unpublished", async () => {});
await test("a course editor who did not make the quiz sees it in link-options and links", async () => {
  // second staff user with lesson.content.update only; quiz made by admin; canOpenInBuilder false for them, true for admin
});
await test("link-options lists this lesson's published labs only", async () => {});
await test("a learner gets 403 on link-options and links", async () => {});
```

Seed labs the way `11-coding-practice.flow.test.ts` does.

- [ ] **Step 2: Run them and check that they fail**

Run: `node --test apps/api/test/flows/51-notes-quiz-and-lab.flow.test.ts`
Expected: the new cases FAIL.

- [ ] **Step 3: Implement `noteLabProblem`, the publish check, both routes and the contracts**

- [ ] **Step 4: Run the flow file, `pnpm test:api`, and the existing notes flows**

Run: `node --test apps/api/test/flows/39-lesson-notes.flow.test.ts apps/api/test/flows/40-personal-notes.flow.test.ts apps/api/test/flows/11-coding-practice.flow.test.ts apps/api/test/flows/21-quiz-draft-publish.flow.test.ts`
Expected: PASS, with the existing files unchanged.

- [ ] **Step 5: Commit** with the message `feat(notes): publish checks quiz and lab links; staff link pickers`.

### Task 7: Web services for note quizzes and links

**Files:**

- Modify: `apps/web/src/services/lesson-notes/lesson-notes.service.ts`, `.keys.ts`, `.queries.ts`, `.mutations.ts`

**Interfaces:**

- Produces:
  ```ts
  lessonNotesKeys.noteQuiz(courseId, lessonId, quizId); lessonNotesKeys.linkOptions(courseId, lessonId); lessonNotesKeys.links(courseId, lessonId, ids: string)
  useNoteQuiz(courseId: string, lessonId: string, quizId: string, enabled: boolean): UseQueryResult<NoteQuiz, ApiError>   // retry: false on 404/409
  useCheckNoteQuestion(courseId: string, lessonId: string, quizId: string): UseMutationResult<NoteQuizCheckResponse, ApiError, NoteQuizCheckRequest>
    // onError NOTE_QUIZ_CHANGED: invalidate noteQuiz key
  useNoteLinkOptions(courseId: string, lessonId: string, enabled: boolean)
  useNoteLinks(courseId: string, lessonId: string, refs: { quizIds: string[]; assignmentIds: string[] })
  ```
- `usePublishLessonNote` keeps its invalidations and also invalidates `links`.

- [ ] **Step 1: Implement the four functions and keys** in the existing service pattern (`api.get` and `api.post` with the paths from Tasks 5 and 6).
- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @veolms/web typecheck`
Expected: PASS.

- [ ] **Step 3: Commit** with the message `feat(web): services for note quizzes and links`.

### Task 8: The quiz block in the note reader

**Files:**

- Modify: `apps/web/src/lesson-notes/blocks/NoteBlocksContext.tsx`. Add `renderLinkBlock?: (block: NoteQuizBlock | NoteLabBlock) => ReactNode` to `NoteBlocksEnvironment`.
- Modify: `apps/web/src/lesson-notes/blocks/NoteBlockList.tsx`. Replace Task 1's `return null` with `renderLinkBlock?.(block) ?? null`.
- Modify: `apps/web/src/lesson-notes/reader/NoteRenderer.tsx` (pass `renderLinkBlock` through), `reader/NotesStage.tsx` (provide it, ~213)
- Create: `apps/web/src/lesson-notes/reader/NoteQuizBlock.tsx`
- Create: `apps/web/src/lesson-notes/reader/LearnerLinkBlock.tsx`, which switches to `NoteQuizBlock` or `NoteLabBlock` (Task 10)
- Modify: `apps/web/src/quizzes/attempt/QuizQuestionView.tsx`. Add an optional prop `verdict?: { optionIds: readonly string[]; correct: boolean } | null`.

**Interfaces:**

- Consumes: `useNoteQuiz`, `useCheckNoteQuestion` (Task 7).
- Produces: `NoteQuizBlock({ courseId, lessonId, quizId }: { courseId: string; lessonId: string; quizId: string })`.

Behaviour (spec §12):

- Load the quiz when the block is within about one screen of view (`IntersectionObserver`, `rootMargin: "600px"`).
- 404 or 409 renders nothing.
- Show "Question i of n", the prompt, and `QuizQuestionView`, then **Check** (disabled until a pick).
- After Check, show a `role="status"` line: "Right" plus the explanation, or "Not quite" plus the reason, or the fixed copy for a null reason or `missedRight`.
- Right: **Next question**, or **See how you did** on the last question. Wrong: **Try again** clears the pick and the verdict.
- End: the "{n} of {total} right on the first try." line and **Start again**.
- On `NOTE_QUIZ_CHANGED`, restart at question 1 with the reloaded quiz.
- `verdict` marks the picked options right or wrong (check or ✕ icon, green or red from the existing quiz tokens). With `verdict` unset, the component renders exactly as today.

- [ ] **Step 1: Add the context field, the `QuizQuestionView` prop and both components**
- [ ] **Step 2: Typecheck and lint**

Run: `pnpm --filter @veolms/web typecheck`, then `pnpm lint`
Expected: PASS.

- [ ] **Step 3: Check it in the browser**

Seed a note with a quiz block through the journey control server, or use a local flow DB, never `veolms`. Answer wrong, then right. Check light and dark modes and a 375 px width. Then run the existing journeys `17-quiz-attempt` and `19-lesson-notes` (`pnpm test:browser 17-quiz-attempt 19-lesson-notes`).
Expected: both PASS unchanged.

- [ ] **Step 4: Commit** with the message `feat(web): answer a note's quiz one question at a time`.

### Task 9: Move the lab run and submit steps out of `CodingWorkspace`

**Files:**

- Create: `apps/web/src/coding-practice/learner/labRun.ts`
- Modify: `apps/web/src/coding-practice/learner/CodingWorkspace.tsx`. Remove the moved code from `run` (~365-480), `mergeReports` (185) and `submit` (~484-548), and call the helpers instead.

**Interfaces:**

- Produces:
  ```ts
  export function mergeReports(...)   // moved verbatim from CodingWorkspace.tsx:185
  export async function runLab(runner: Runner, lesson: CodingLesson, files: CodeFile[], scope: "visible" | "all",
    opts?: { caseDrafts?: CaseDraft[]; onProgress?: (r: RunReport) => void }): Promise<RunReport>
  export function submissionBody(lesson: CodingLesson, files: CodeFile[], report: RunReport,
    times: { solveSeconds: number; activeSeconds: number }): SubmitCodingRequest
  ```
  Use the exact parameter types the moved code uses today. If it uses different local names for `CodeFile` or `CaseDraft`, keep those names.

This is a move with no behaviour change. Do it only after checking whether `feat/server-test-runs` has merged into `dev`:

- if it has, rebase first and move the merged version of these functions;
- if it has not, note in the task report that the second branch to merge must rebase over this move.

- [ ] **Step 1: Move the code and point `CodingWorkspace` at it**
- [ ] **Step 2: Typecheck and lint**

Run: `pnpm --filter @veolms/web typecheck`, then `pnpm lint`
Expected: PASS.

- [ ] **Step 3: Run the lab journeys that cover the lab page**

Run: `pnpm test:browser` for each journey file whose name or README row mentions practice or coding (check `apps/web/tests/journeys/README.md`).
Expected: PASS unchanged.

- [ ] **Step 4: Commit** with the message `refactor(web): lab run and submit steps in their own file`.

### Task 10: The lab block in the note reader

**Files:**

- Create: `apps/web/src/lesson-notes/reader/NoteLabBlock.tsx`, `apps/web/src/lesson-notes/reader/NoteLabPanel.tsx` (lazy chunk)
- Modify: `apps/web/src/lesson-notes/reader/LearnerLinkBlock.tsx` (Task 8). Add the `lab` case.

**Interfaces:**

- Consumes:
  - `useCodingPractice(assignmentId)` (`services/coding-practice/coding-practice.queries.ts:70`)
  - `createRunner` (`runner/runner.ts:193`)
  - `runLab` and `submissionBody` (Task 9)
  - `useCodingDraft` (`learner/useCodingDraft.ts:42`)
  - `usePracticeTimer` (`learner/usePracticeTimer.ts:94`)
  - `useActiveTime` (`learner/useActiveTime.ts:15`)
  - `useSubmitWithRetry` (`learner/useSubmitWithRetry.ts:25`)
  - `CodeEditor` (`editor/CodeEditor.tsx:364`)
  - `TestResultView` and `VerdictHeading` (`learner/TestResultView.tsx`)
  - `practicePath` (`lab/practicePaths.ts:2`)
- Produces: `NoteLabBlock({ courseId, courseSlug, lessonId, assignmentId })`. `NotesStage` already knows the course; pass its slug through the `LearnerLinkBlock` props.

Behaviour (spec §12, §13):

- Closed state: one line with the lab title and kind, and "about N min" when `estimatedMinutes` is set. It makes no request until it is visible and its fold is open.
- `NoteLabPanel` is `React.lazy`. Create the runner only when the panel mounts, and `dispose` it on unmount.
- Inline only when the kind is `function` or `node` and there is exactly one editable starter file. Otherwise show a card with the title and an **Open lab** link to `practicePath(courseSlug, assignmentId)`.
- **Run** calls `runLab(..., "visible")`. **Submit** runs `runLab(..., "all")` and then `useSubmitWithRetry().submit(submissionBody(...))`.
- The submitted verdict comes from `outcome`. The local report is never used as the verdict.
- **Reset** calls `resetToStarter`.
- Under the panel: "Open full lab", and the hints and solution line from Global Constraints.

- [ ] **Step 1: Build both components and wire the `lab` case**
- [ ] **Step 2: Typecheck and lint**

Run: `pnpm --filter @veolms/web typecheck`, then `pnpm lint`
Expected: PASS.

- [ ] **Step 3: Check it in the browser**

Seed a note with a function lab inside a toggle heading "Practice". Then:

- open the note with the fold closed and confirm the network tab shows no `/coding-assignments/` request;
- open the fold, Run failing code, fix it, Submit, and see Accepted;
- open the full lab and confirm it shows the same code and the solved state.

Check light and dark modes and a 375 px width.

- [ ] **Step 4: Commit** with the message `feat(web): solve a lesson's lab inside its notes`.

### Task 11: Quiz and lab blocks in the notes editor, plus the journey

**Files:**

- Modify: `apps/web/src/lesson-notes/editor/extensions/atoms.tsx`. Add `NoteQuizAtom = atom(N.quiz, { quizId: … }, DrawQuizCard, check)` and `NoteLabAtom` in the style of `NoteMath` (186).
- Modify: `apps/web/src/lesson-notes/editor/extensions/index.ts` (register them, 104-108)
- Create: `apps/web/src/lesson-notes/editor/NoteLinkContext.tsx`. This context carries `courseId`, `lessonId` and the `useNoteLinks` result for the atom cards.
- Create: `apps/web/src/lesson-notes/editor/NoteLinkCards.tsx` (the editor cards) and `NoteLinkPicker.tsx` (the dialog, built on the app's existing dialog component)
- Modify: `apps/web/src/lesson-notes/editor/NotesToolbar.tsx`. Add "Check yourself" and "Lab" buttons next to "Table of contents" (332). Show them only when the new optional prop `lessonTools` is given: `NotesEditorSession` passes it, and the personal note editor (`apps/web/src/learning/note-doc/NoteDocEditor.tsx`, which shares this toolbar) does not, because personal notes refuse these blocks (Task 2).
- Modify: `apps/web/src/lesson-notes/editor/NotesEditorSession.tsx`. Provide `NoteLinkContext`, and give `renderLinkBlock` in its environment (92) the same cards.
- Modify: `apps/web/src/lesson-notes/editor/noteSaveErrors.ts`. Map `NOTE_LINK_INVALID` issues to plain lines, one per problem.
- Modify: `apps/api/test/journeys/control-server.ts`. Add `POST /note-quizzes`, which creates and publishes a quiz with **no** assignment, the way `POST /quizzes` creates one (381) but without the assign step.
- Create: `apps/web/tests/journeys/24-notes-quiz-and-lab.spec.ts`. Add a row to `apps/web/tests/journeys/README.md`.

**Interfaces:**

- Consumes: `useNoteLinkOptions` and `useNoteLinks` (Task 7), `TIPTAP_NODE.quiz` and `TIPTAP_NODE.lab` (Task 1).
- The quiz builder link is `/quizzes/${quizId}` (route `quiz-edit`, `routeDescriptors.ts:596`). The Practice link opens the lesson studio's "practice" tab the way the existing studio tab switch does.

- [ ] **Step 1: Write the failing journey**

```ts
test("a learner answers a note's quiz and solves its lab inside the note", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("notelab");
  await academy.giveCourse(learner, course);
  // POST /note-quizzes: one single-choice question, option "Your API" right, "The browser" wrong with feedback "The browser is not in this exchange."
  // POST /lesson-extras: a function lab on lesson 1 (starter fails, answer passes)
  // POST /lesson-notes: blocks [paragraph, {type:"quiz",quizId}, toggle heading "Practice" with [{type:"lab",assignmentId}]], publish
  const labRequests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/coding-assignments/")) labRequests.push(r.url());
  });
  // open notes from the lesson's More menu (as 19-lesson-notes does)
  // pick "The browser", Check -> status shows "Not quite" and the feedback; Try again; pick "Your API", Check -> "Right"
  expect(labRequests).toEqual([]); // Review Focus 4
  // open "Practice"; type the answer into the editor (role textbox, label = lab title); Run; Submit
  await expect(page.getByRole("heading", { name: "Accepted" })).toBeVisible();
  // follow "Open full lab": same code, solved state shown
});
test("a note whose quiz was deleted still reads, without the quiz", async ({
  page,
  academy,
}) => {
  /* Review Focus 2 */
});
```

- [ ] **Step 2: Run it and check that it fails**

Run: `docker compose up -d postgres`, then `pnpm test:browser 24-notes-quiz-and-lab`
Expected: FAIL, because `POST /note-quizzes` is not in the control server yet.

- [ ] **Step 3: Add the control-server route, the atoms, cards, picker and toolbar buttons, and the error mapping**

The picker shows the warning line from Global Constraints.

- [ ] **Step 4: Run the new journey and the neighbouring ones**

Run: `pnpm test:browser 24-notes-quiz-and-lab 19-lesson-notes 18-lesson-card-menu 17-quiz-attempt`
Expected: PASS.

- [ ] **Step 5: Check the editor in the browser as staff**

Add both blocks with the pickers and publish. Publish a note that links a graded quiz and read the error. Check that a broken link shows its warning card.

- [ ] **Step 6: Run the full gate**

Run: `pnpm test:all`
Expected: PASS, apart from failures that also happen on `dev` at the base commit. Record any such failure with proof from the base commit, and never edit a test to pass.

- [ ] **Step 7: Commit** with the message `feat(web): staff link a quiz and a lab into a note; journey`.
