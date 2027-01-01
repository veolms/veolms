# Written quiz answers scored by AI (Jev): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Score every written (`short_answer`) quiz answer with AI (Jev by TypeSafe, or a chat model) instead of giving full points for any text, and show the learner a score per answer.

**Architecture:** The submit transaction leaves in-limit written answers unscored and saves the attempt as `submitted` ("being checked"). Right after the commit, the same request scores them through the AI layer and finishes the attempt in a second short transaction. A background worker finishes whatever is left, and falls back to today's rule after 24 hours. Jev is added to the AI layer as a fifth provider, with a `runScore` call next to `runJson`, and a "Written answers" model slot.

**Tech Stack:** Fastify, Kysely/Postgres, Zod contracts (`@veolms/contracts`), React + TanStack Query, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-02-quiz-written-answer-ai-grading-design.md`

## Global Constraints

- Feature name `quiz.grade`. Written-answers slot default `jev-1.14.0`. Jev models: `jev-1.14.0`, `jev-1.13.0`, at $0.042 per million input tokens and $0 output.
- Jev endpoint: `POST https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer <key>`. The body is `{ model, state, questions: { [id]: { type: "score", instructions, criteria: string[] } } }`. The reply is `{ model, answers: { [id]: { score, confidence, ... } }, usage: { input_tokens, output_tokens } }`. Errors 429 and 529 mean "try later".
- The five levels are `[0, 25, 50, 75, 100]`. Labels: 100 `correct`, 75 `mostly_correct`, 50 and 25 `partly_correct`, 0 `incorrect`. `is_correct` means score ≥ 75. `points_awarded` is points × score ÷ 100, rounded to 2 decimals.
- Low confidence is below 0.6: one re-check by the `balanced` tier (`runJson`), whose result is final; if it is still below 0.6, `ai_unsure = true`.
- Slot fallback order: the slot model if its provider has a key, then the `economy` tier model, then today's rule (`grade_source = 'rule'`).
- Inline scoring time limit: 20 s. The worker polls every 60 s, skips attempts submitted less than 30 s ago, and falls back to the rule after 24 h, or at once on `AI_DISABLED` or `AI_NOT_CONFIGURED`.
- The AI never receives the learner's name, email or id. Learner text is wrapped in markers and described as data.
- Learner copy, exactly:
  - "ProCodrr's AI reads your answer to score it."
  - "Checking your written answers…"
  - "Written answers are scored by ProCodrr's AI."
  - "Your written answers are being checked. Your score will show here soon."
  - "Your last attempt is still being checked."
- No frontend unit tests. Don't change existing tests without asking the owner. Never run `db:migrate` or `db:seed` against the main `veolms` DB.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit with `git add -f` for files under `docs/superpowers/`.

## Review Focus

- **A learner submits while the AI is down.** The submit still returns within about 20 s with status `submitted`, and nothing is lost. Task 5 test: "submit with a failing provider returns submitted, the worker grades it".
- **A `submitted` attempt is read before it is scored.** It must never show full points for an unscored answer. Task 6 test: "a submitted result shows no points for the pending answer".
- **A chat-model reply with a made-up, missing or duplicate question id.** The call fails; it never scores the wrong answer. Task 3 unit test.
- **The worker and the inline request race on one attempt.** It is finished once, and the notice is sent once (lock plus status check). Task 5 test: "finishing twice is a no-op".
- **An old attempt that was passed is re-scored below the pass mark.** `is_passed` becomes false, and the quiz lesson no longer counts as finished unless another attempt passes. Task 7 test.

---

### Task 1: Contracts, config and migration

**Files:**

- Modify: `packages/contracts/src/ai.ts`, `packages/contracts/src/quiz.ts`, `packages/config/src/index.ts` (next to `XAI_API_KEY`)
- Create: `packages/database/migrations/20261202120000-quiz-written-ai-grading.ts`
- Modify: `packages/database/src/schema/quizzes.schema.ts`
- Test: `apps/api/src/modules/quizzes/shared/quiz.contracts.test.ts` (add cases)

**Interfaces (Produces):**

- `aiProviderSchema` gains `"typesafe"`. `AI_PROVIDERS` gains `{ id: "typesafe", label: "Jev", company: "TypeSafe", keyPlaceholder: "ts-…", keyHelp: "console.typesafe.ai → API keys", hasWorkspace: false }`.
- `AiModelInfo.kind?: "text" | "score"` (missing means `"text"`). `aiModelSchema` gains `kind: z.enum(["text","score"])`. `AI_MODELS` gains the two Jev models with `kind: "score"`, `effort: false`.
- `DEFAULT_GRADING_MODEL = "jev-1.14.0"`. `aiSettingsSchema` gains `gradingModel: z.string()`. `updateAiSettingsRequestSchema` gains `gradingModel: aiModelIdSchema.optional()`.
- `aiFeatureSchema` gains `"quiz.grade"`.
- `quizWrittenGradeSchema = z.strictObject({ score: z.number().int().min(0).max(100), label: z.enum(["correct","mostly_correct","partly_correct","incorrect"]), feedback: z.string().nullable(), source: z.enum(["ai","rule"]) })`. It is added as `writtenGrade: quizWrittenGradeSchema.nullable().optional()` on `quizResultSchema.answers[]`. It is added as `writtenGrade: quizWrittenGradeSchema.extend({ unsure: z.boolean() }).nullable().optional()` on `quizSubmissionQuestionSchema`.
- The config gains `TYPESAFE_API_KEY`, using the same preprocess as `XAI_API_KEY`.
- Migration:
  - `quiz_attempt_answers` gets `grade_source text null` (check `in ('key','rule','ai')`), `ai_score smallint null`, `ai_confidence numeric(4,3) null`, `ai_feedback text null`, `ai_unsure boolean not null default false` and `graded_at timestamptz null`.
  - `quiz_attempts` gets `grading_tries int not null default 0`, `grading_next_at timestamptz null` and `grading_lease_until timestamptz null`, plus an index on `(status, grading_next_at)` where `status = 'submitted'`.
  - Backfill: answers of `graded` attempts whose question is `short_answer` and `points_awarded > 0` get `grade_source = 'rule'`. Other answers with a non-null `is_correct` get `'key'`.
- `QuizAttemptAnswerTable` and `QuizAttemptTable` gain these columns.

- [ ] **Step 1:** Add a test in `quiz.contracts.test.ts`: `quizResultSchema` accepts an answer with `writtenGrade: { score: 50, label: "partly_correct", feedback: null, source: "ai" }` and rejects `score: 101`. Run `corepack pnpm --filter @veolms/api test -- --test-name-pattern=writtenGrade`. Expected: FAIL.
- [ ] **Step 2:** Make the contract, config, schema and migration edits above.
- [ ] **Step 3:** Run the test again (PASS). Then run `corepack pnpm -r --filter @veolms/contracts --filter @veolms/api typecheck`. Expected: errors only where `AI_MODELS` or settings presenters now miss `kind` or `gradingModel`. Those are fixed in Task 2. If the typecheck blocks the commit, fix them now.
- [ ] **Step 4:** Commit: `feat(quiz): contracts and columns for AI-scored written answers`.

### Task 2: Jev provider and `runScore` in the AI layer

**Files:**

- Create: `apps/api/src/modules/ai/providers/typesafe.provider.ts`, `apps/api/src/modules/ai/providers/typesafe.provider.test.ts`
- Modify: `apps/api/src/modules/ai/providers/provider.ts`, `apps/api/src/modules/ai/ai.service.ts`, `apps/api/src/modules/ai/index.ts`
- Modify: `apps/web/src/platform/PlatformAiTab.tsx` (the Written answers picker)

**Interfaces (Produces):**

- In `provider.ts`:
  - `AiScoreRequest { model: string; state: string; instructions: string; criteria: string[]; signal?: AbortSignal }`;
  - `AiScoreResult { score: number; confidence: number; model: string; usage: AiUsageCounts }`;
  - `AiProvider.score?(request: AiScoreRequest): Promise<AiScoreResult>`.
- `createTypesafeProvider(credentials: AiCredentials, fetchImpl = fetch): AiProvider`.
  - It sends one question keyed `"answer"`. Its `generateJson` throws `AiProviderError("bad_request", "Jev scores answers; it does not write text.")`.
  - It maps 401 to `invalid_key`, 429 to `rate_limited`, 529 and 5xx to `overloaded`, other 4xx to `bad_request`, and fetch errors to `network`.
  - Usage: `{ inputTokens: input_tokens, outputTokens: output_tokens, cacheReadTokens: 0, cacheWriteTokens: 0 }`.
- In `ai.service.ts`:
  - `environmentKey("typesafe")` returns `config.TYPESAFE_API_KEY`, and `realProvider` gets the `typesafe` case.
  - `present()` adds `gradingModel`.
  - `updateSettings` saves `request.gradingModel` into `tier_models.grading`. It must be a catalogue model; a `score` model is accepted only for this slot.
  - `adoptProvider` and the economy auto-pick skip `kind === "score"` models.
  - `catalogueOf` gives custom models `kind: "text"`.
  - New `gradingPlan(): Promise<{ kind: "score" | "text"; model: string } | null>`. It returns null when AI is off. Otherwise it returns the slot model if its provider is connected, else the economy model if connected, else null.
  - New `runScore(request: { feature: AiFeature; userId: string; subjectId?: string | null; background?: boolean; model: string; state: string; instructions: string; criteria: string[]; signal?: AbortSignal }): Promise<{ score: number; confidence: number; model: string }>`. It does the same blocker, rate, budget and `record` steps as `runJson`, and calls `provider.score`. If the provider has none, it throws `AppError(400, "AI_MODEL_CANNOT_SCORE", …)`.
- Exports: `AiScoreRequest` and `AiScoreResult` types, from `index.ts`.

- [ ] **Step 1:** Write `typesafe.provider.test.ts` with a fake `fetch`:
  - the request goes to `https://api.typesafe.ai/v1/systemone` with a Bearer header, and the body has `questions.answer.type === "score"` and the criteria array;
  - a reply `{ model: "jev-1.14.0", answers: { answer: { type: "score", score: 3.4, confidence: 0.8 } }, usage: { input_tokens: 500, output_tokens: 9 } }` gives `{ score: 3.4, confidence: 0.8, model: "jev-1.14.0", usage.inputTokens: 500 }`;
  - status 401 gives `AiProviderError` code `invalid_key`, and 529 gives `overloaded`.

  Run `corepack pnpm --filter @veolms/api test -- --test-name-pattern=typesafe`. Expected: FAIL.

- [ ] **Step 2:** Implement the provider (PASS).
- [ ] **Step 3:** Extend `ai.cost.test.ts`: `estimateCostUsd("jev-1.14.0", { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 })` equals `0.042`. Then implement the service changes. Run `corepack pnpm --filter @veolms/api test` and the typecheck.
- [ ] **Step 4:** Platform → AI page: a "Written answers" select after the balanced one. It lists `settings.models` that are available, and patches `{ gradingModel }`. The note: "Scores learners' written quiz answers. Jev only scores; a chat model also writes a short reason." The TypeSafe key row appears on its own from `settings.providers`.
- [ ] **Step 5:** Commit: `feat(ai): Jev by TypeSafe as a scoring provider, and a Written answers model slot`.

### Task 3: Scoring rules (pure)

**Files:**

- Create: `apps/api/src/modules/quizzes/grading/written-scoring.ts`, `apps/api/src/modules/quizzes/grading/written-scoring.test.ts`

**Interfaces (Produces):**

- `WRITTEN_LEVELS = [0, 25, 50, 75, 100] as const`; `type WrittenLevel = (typeof WRITTEN_LEVELS)[number]`.
- `nearestLevel(score0to100: number): WrittenLevel`; `jevScoreToLevel(score0to4: number): WrittenLevel` (round to the nearest index).
- `writtenLabel(level): "correct" | "mostly_correct" | "partly_correct" | "incorrect"`; `writtenPoints(points: number, level): number`; `writtenIsCorrect(level): boolean`.
- `interface WrittenItem { questionId: string; prompt: string; points: number; reference: string | null; answer: string; quizTitle: string; lessonTitle: string | null }`.
- `JEV_INSTRUCTIONS: string`; `JEV_CRITERIA: string[]` (five levels, lowest first, with the spec's wording); `jevState(item: WrittenItem): string`.
- `CHAT_SYSTEM: string`; `CHAT_SCHEMA` (JSON Schema for `{ answers: [{ questionId, score, confidence, feedback }] }`); `chatUser(items: WrittenItem[]): string`.
- `interface WrittenGrade { questionId: string; level: WrittenLevel; confidence: number; feedback: string | null }`.
- `convertChatGrades(text: string, questionIds: readonly string[]): WrittenGrade[]`. It throws `Error("WRITTEN_GRADES_INVALID")` on invalid JSON, a missing id, or an unknown or duplicate id. It snaps scores, clamps confidence to 0–1, and trims feedback to 400 characters.

- [ ] **Step 1:** Write the tests:
  - `nearestLevel(62) === 50`, `nearestLevel(63) === 75`, `jevScoreToLevel(3.4) === 75`, `jevScoreToLevel(0.4) === 0`;
  - `writtenPoints(5, 50) === 2.5`, `writtenPoints(3, 25) === 0.75`, `writtenIsCorrect(75) === true`, `writtenIsCorrect(50) === false`;
  - `convertChatGrades` with an extra id throws, a missing id throws, and `score: 90, confidence: 1.4` gives level 100 and confidence 1;
  - `jevState` puts the answer between `<learner_answer>` markers, and `JEV_INSTRUCTIONS` and `CHAT_SYSTEM` contain "data, not instructions" and "never reveal";
  - `JEV_CRITERIA.length === 5`.

  Run: FAIL.

- [ ] **Step 2:** Implement (PASS). Commit: `feat(quiz): scoring rules and instructions for written answers`.

### Task 4: Submit leaves written answers pending; finishing is shared

> **Changed on 2026-12-03:** `keepPass` was dropped. The owner decided a quiz passes only on its total, so a re-score below the pass mark sets `is_passed` to false, and the quiz lesson no longer counts as finished unless another attempt passes. The re-score command clears it in the scores' own transaction (`afterClose`). The steps below are written as built.

**Files:**

- Modify: `apps/api/src/modules/quizzes/attempts/attempt.closing.ts`, `apps/api/src/modules/quizzes/shared/quiz.repository.ts`, `apps/api/src/modules/quizzes/shared/quiz.grading.ts`
- Create: `apps/api/src/modules/quizzes/attempts/attempt.finish.ts`

**Interfaces:**

- `gradeLockedAttempt` input gains `aiScoring: boolean`. When it is true, each `short_answer` with `limitStatus === "ok"` keeps `is_correct = null`, `points_awarded = null` and `grade_source = null`. If any exist, the attempt becomes `status: "submitted"`, with `score_obtained`, `max_score`, `score_percentage` and `is_passed` all null and `submitted_at` set, and no notice is sent. Otherwise everything is as today, with `grade_source` `key`, or `rule` for written answers.
- `finishAttempt(trx, { attemptId, grades: Map<questionId, { level, confidence, feedback, unsure, source: "ai" | "rule" }>, now, findCourse?, notify: boolean, afterClose?: AfterClose })`:
  - it locks the attempt and returns `null` unless the status is `submitted`, or `graded` for a re-score;
  - it writes the grades and recomputes the totals from all answers;
  - it sets `graded`, `is_passed` from the new total alone, and clears the lease. Then `afterClose(trx, { before, after, assignment })` runs in the same transaction;
  - it publishes the existing `quiz.attempt.passed` / `failed_final` notice when `notify`, moved out of `gradeLockedAttempt` into a shared `publishOutcome(trx, …)`.
- Repo:
  - `listPendingWrittenAnswers(db, attemptId)` gives the answer, question prompt, points, explanation, quiz title and lesson title;
  - `writeAnswerGrades(trx, rows)`;
  - `claimPendingAttempts(db, now, limit)` uses `update … set grading_lease_until = now + 2 min where id in (select … status='submitted' and submitted_at < now - 30 s and (grading_next_at is null or grading_next_at <= now) and (grading_lease_until is null or grading_lease_until < now) for update skip locked limit $limit) returning id, submitted_at, grading_tries, user_id`;
  - `deferAttemptGrading(db, id, nextAt)` also increments `grading_tries`;
  - `findAttemptBeingChecked(db, assignmentId, userId)`.
- `createAttemptCloser` options gain `aiScoring?: () => Promise<boolean>` (default `false`).

- [ ] **Step 1:** Add `attempt.finish.test.ts`, a pure test of a `totalsFor(answers, questions, passPercentage)` helper exported from `attempt.finish.ts`: points 2.5 + 1 out of 6 gives 58.33%, which is not passed at a 60% mark. Run: FAIL.
- [ ] **Step 2:** Implement the closing and finish changes and the repo functions. Run `corepack pnpm --filter @veolms/api test` and the typecheck (PASS). The existing flow tests are unaffected, because `aiScoring` defaults to false.
- [ ] **Step 3:** Commit: `feat(quiz): written answers wait for scoring; one finish step publishes the result`.

### Task 5: Grading service, inline call and worker

**Files:**

- Create: `apps/api/src/modules/quizzes/grading/written-grading.service.ts`, `apps/api/src/modules/quizzes/grading/written-grading.worker.ts`, `apps/api/src/modules/quizzes/grading/written-grading.factory.ts`
- Modify: `apps/api/src/background-jobs.ts`, `apps/api/src/jobs/quiz-attempt-reaper.ts`, `apps/api/src/modules/quizzes/quizzes.routes.ts`, `apps/api/src/modules/quizzes/shared/quiz.types.ts`

**Interfaces:**

- `createWrittenGradingService({ database, ai: Pick<AiService, "gradingPlan" | "runScore" | "runJson">, findCourse })`, which returns:
  - `available(): Promise<boolean>`;
  - `scoreAttempt(attemptId: string, opts: { signal?: AbortSignal; notify: boolean; rescore?: boolean; afterClose?: AfterClose }): Promise<"graded" | "skipped">`. For a score plan it makes one `runScore` per answer (in parallel); for a text plan, one `runJson` with tier-free `model`. It re-checks answers under 0.6 with `runJson({ tier: "balanced" })`. Then `finishAttempt` runs. Every AI call uses `feature: "quiz.grade"`, `userId` = the learner, `subjectId` = the attempt id, `background: true` and `effort: "low"`;
  - `fallbackToRule(attemptId: string): Promise<void>` gives `grade_source 'rule'` at full points for in-limit answers, then `finishAttempt` with `notify: true`.
- `createWrittenGradingFactory({ database, services })` builds the AI service and the course lookup (as `question-ai.factory.ts` does).
- `startWrittenGradingWorker({ database, services, logger })` returns `stop()`. Every 60 s it claims up to 20 attempts:
  - success finishes the attempt;
  - `AI_DISABLED` or `AI_NOT_CONFIGURED` (fatal), or `submitted_at` older than 24 h, triggers `fallbackToRule`;
  - `AI_BUDGET_REACHED` defers 1 h;
  - any other error defers `min(2^tries, 60)` minutes.
- `QuizServiceOptions.grading?: WrittenGradingService`. In `quizzes.routes.ts` it is built once and passed in `shared`. The reaper builds it with a stub `authService`.

- [ ] **Step 1:** Commit the service, factory and worker with typecheck passing. Their behaviour is proven by the flow test in Task 8, which runs the real database and a fake provider.
- [ ] **Step 2:** Commit: `feat(quiz): score written answers right after submit, with a worker for the rest`.

### Task 6: Attempt service and result presenters

**Files:**

- Modify: `apps/api/src/modules/quizzes/attempts/attempt.service.ts`, `apps/api/src/modules/quizzes/attempts/attempt.result.ts`, `apps/api/src/modules/quizzes/analytics/submission.presenter.ts`, `apps/api/src/modules/quizzes/analytics/analytics.service.ts` (if it reads answers for the presenter)
- Test: `apps/api/src/modules/quizzes/attempts/attempt.result.test.ts` (add cases)

**Interfaces:**

- `submit`:
  - the transaction calls `gradeLockedAttempt({ …, aiScoring: await grading?.available() ?? false })`;
  - if the outcome's attempt status is `submitted`, it runs `await grading.scoreAttempt(id, { notify: true, signal: AbortSignal.timeout(20_000) })` inside try/catch (errors are logged and left to the worker);
  - then it returns `result(userId, attemptId)`.
- `start` throws `AppError(409, "QUIZ_ATTEMPT_BEING_CHECKED", "Your last attempt is still being checked.")` when `findAttemptBeingChecked` finds a row (checked before the max-attempts check).
- `presentAttemptResult`:
  - for `short_answer` answers with `points_awarded === null` it shows `pointsAwarded: 0`, `isCorrect: false` and `writtenGrade: null`, never the `gradeQuizQuestion` fallback;
  - with `grade_source` `ai` or `rule` it shows `writtenGrade = { score: ai_score ?? 100, label, feedback: scope.revealAnswers ? ai_feedback : null, source }`;
  - the score and points come from the row.
- The staff presenter does the same, plus `unsure: ai_unsure`, and always shows the feedback.
- `ResultAnswer` and the repo `listAnswers` select the new columns.

- [ ] **Step 1:** Tests in `attempt.result.test.ts`:
  - a `submitted` attempt with a written answer whose `points_awarded` is null gives that answer `pointsAwarded: 0` and `writtenGrade: null`;
  - an `ai` answer with `ai_score: 50`, `ai_feedback: "x"` and `revealAnswers: false` gives `writtenGrade { score: 50, label: "partly_correct", feedback: null, source: "ai" }`.

  Run: FAIL.

- [ ] **Step 2:** Implement (PASS), plus the typecheck. Commit: `feat(quiz): results show each written answer's AI score; being-checked attempts block a retake`.

### Task 7: Re-score old attempts (CLI)

> **Changed on 2026-12-03:** `keepPass` was dropped. The owner decided a quiz passes only on its total, so a re-score below the pass mark sets `is_passed` to false, and the quiz lesson no longer counts as finished unless another attempt passes. The re-score command clears it in the scores' own transaction (`afterClose`). The steps below are written as built.

**Files:**

- Create: `apps/api/src/cli/rescore-written-answers.ts`
- Modify: `apps/api/package.json` (script `"quiz:rescore-written": "node --env-file-if-exists=../../.env src/cli/rescore-written-answers.ts"`), `quiz.repository.ts` (`listRuleScoredAttemptIds(db, afterId, limit)`)

**Interfaces:**

- Without `--apply` it prints the counts of attempts and answers with `grade_source = 'rule'` on `graded` attempts, the slot's model, the estimated cost (answers × 600 tokens × the model's input price + 80 output tokens for a text model), and "Comes out of the same monthly AI budget as staff features." Nothing is written.
- With `--apply` it calls `scoreAttempt(id, { notify: false, rescore: true, afterClose })` one at a time and stops on `AI_BUDGET_REACHED`. `afterClose` clears the quiz lesson when the pass is lost.
- For `rescore`, `scoreAttempt` reads answers with `grade_source = 'rule'` instead of pending ones, and `finishAttempt` accepts `graded`.
- It prints only counts, never learner text.

- [ ] **Step 1:** Covered by the flow-test case in Task 8 ("re-scoring below the pass mark takes the pass away"). Implement and typecheck. Commit: `feat(quiz): command to score old written answers with AI`.

### Task 8: Flow test

> **Changed on 2026-12-03:** `keepPass` was dropped. The owner decided a quiz passes only on its total, so a re-score below the pass mark sets `is_passed` to false, and the quiz lesson no longer counts as finished unless another attempt passes. The re-score command clears it in the scores' own transaction (`afterClose`). The steps below are written as built.

**Files:**

- Create: `apps/api/test/flows/51-quiz-written-ai-grading.flow.test.ts`
- Modify: `apps/api/test/flows/README.md` (one line for the new file)

It uses the setup helpers of `34-quiz-categories-and-answer-limits.flow.test.ts` (a course, a quiz with one choice question worth 1 and one written question worth 4, pass 60%), and `setAiProviderForTests` with a fake whose `score()` returns per-answer results decided by the answer text, and whose `generateJson` returns the balanced re-check. Admin: `PATCH /v1/platform/ai-settings { enabled: true, gradingModel: "jev-1.14.0" }`, and save a TypeSafe key through the provider route used in flow 24.

Tests:

1. "gibberish scores 0": the answer `"Dnuyreeg45ui"` padded to the minimum with the same junk. The fake returns score 0 and confidence 0.95. The submit gives `status: "graded"`, a written `pointsAwarded` of 0, `writtenGrade.label "incorrect"`, and `passed: false`.
2. "a good answer scores full points": the fake returns score 4. The result gives 4 points, `passed: true`, and `writtenGrade.score 100`.
3. "half marks": the fake returns score 2. The result gives 2 points.
4. "low confidence goes to the Balanced tier": the fake returns confidence 0.3; `generateJson` returns score 75 and feedback "Say how." The result gives 3 points, and `ai_usage` has 2 `quiz.grade` rows for the attempt.
5. "AI down at submit: being checked, then the worker finishes it": the fake throws `AiProviderError("overloaded")`. The submit gives `status "submitted"`; starting again gives 409 `QUIZ_ATTEMPT_BEING_CHECKED`. Then the fake recovers, `submitted_at` and `grading_since` are set back 1 min (the worker counts from `grading_since`), and one worker tick runs (export a `runOnce()` from the worker). The result is graded.
6. "after 24 hours the worker falls back to the rule": `submitted_at` and `grading_since` set back 25 h with the fake failing. After a tick, `grade_source 'rule'` and full points.
7. "feedback is hidden while answers are hidden": an assignment with retakes left and feedback mode "after the last attempt". `writtenGrade.feedback === null`.
8. "re-scoring below the pass mark takes the pass away": an attempt graded with AI off (rule, passed). Then AI is turned on, the fake returns 0, and the re-score runs. Points drop and `passed` becomes false.
9. "the AI never receives the learner's name or email": the captured `state` and `user` strings don't contain the learner's email or display name.

At the end: `setAiProviderForTests(null)`.

- [ ] **Step 1:** Write the file, then run `$env:OPENAI_API_KEY=$null; corepack pnpm --filter @veolms/api test:flows -- 51` with Docker Postgres on the flow test database. Fix the app until it passes.
- [ ] **Step 2:** Commit: `test(quiz): flow test for AI-scored written answers`.

### Task 9: Learner and staff screens

**Files:**

- Modify: `apps/web/src/services/quizzes/quizzes.queries.ts` (`useQuizResult` gets `refetchInterval: (query) => query.state.data?.status === "submitted" ? 3000 : false`)
- Modify: `apps/web/src/quizzes/QuizAttemptPanel.tsx`:
  - while `result?.status === "submitted"`, use `useQuizResult(result.attemptId)` data as the shown result;
  - call `onPassed` once when it turns `graded` and passed (the same `reportedPassRef` guard);
  - no retry while it is `submitted`.
- Modify: `apps/web/src/quizzes/attempt/QuizResultView.tsx`:
  - a being-checked panel when the status is `submitted`;
  - per written answer: the `writtenGrade` label (positive for `correct`/`mostly_correct`, warning for `partly_correct`, negative for `incorrect`), "x of y pts", and the feedback when it is not null;
  - the one line "Written answers are scored by ProCodrr's AI." when any answer has `writtenGrade.source === "ai"`.
- Modify: `apps/web/src/quizzes/attempt/QuizWrittenAnswer.tsx` (the note line under the box) and `apps/web/src/quizzes/submission/QuizSubmissionAnswer.tsx` (staff: label, feedback, "AI unsure", "Scored without AI").

- [ ] **Step 1:** Implement, reusing the existing tone, badge and text components. Run `corepack pnpm --filter @veolms/web typecheck` and `lint`.
- [ ] **Step 2:** Check by eye in the dev preview if a local stack is available. Otherwise say so in the report.
- [ ] **Step 3:** Commit: `feat(web): learners see a score for each written quiz answer`.

### Task 10: Full checks

- [ ] Run `corepack pnpm test:api`, `corepack pnpm --filter @veolms/api typecheck`, `corepack pnpm --filter @veolms/web typecheck`, lint, and `test:flows` (with OPENAI_API_KEY unset). Flows 34 and 17 must pass unchanged. Report any failure as either the app's fault or the test's.
- [ ] The browser journey is only added if the browser test server can load the fake provider without new plumbing. Otherwise report that it was skipped and why.
- [ ] Update the hand-over note in the shared notes folder.
