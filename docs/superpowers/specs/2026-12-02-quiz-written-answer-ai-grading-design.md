# Written quiz answers, scored by AI

Date: 2026-12-02. Status: approved by the owner 2026-12-02, with Claude's recommended answers to the four questions in "For the owner" (Jev, with the Economy fallback and Sonnet re-checks; the privacy set-up as described; past passes kept, which the owner changed on 2026-12-03 so that the new total decides; the new flow test, and the browser journey if the browser test server can use the fake AI without much setup). The owner's words: "let's fix all of these issues by using actual Jev to evaluate each answer that someone gives … let's fast track and finish this". Calls marked "Claude's call" were made by Claude under the owner's rule "pick the recommended option"; the owner can overrule any of them.

Branch: `fix/quiz-written-answer-ai-grading`, cut from `dev` (5fb14243).

## Why

A learner noticed that a written quiz answer scores full points whatever it says. "Dnuyreeg45ui" scored 5 of 5 on "Can you demonstrate how to update the properties of an existing object in JavaScript by writing some code?".

The cause is `gradeQuizQuestion` in `apps/api/src/modules/quizzes/shared/quiz.grading.ts`. A `short_answer` question has no answer key, so any answer within the question's length limits (`answerLimitStatus(...) === "ok"`) gets every point.

The owner replied to the learner: "There will be AI evaluation of each answer, based on the explanation's depth of understanding and technical accuracy … in a few days you will receive an evaluation score for each answer. If a user submits gibberish, that answer will be categorised as incorrect." This design keeps that promise.

## Goals

- An AI reads every written answer and scores it on two things: depth of understanding and technical accuracy.
- Gibberish, off-topic text, a copy of the question, and answers that are only instructions to the AI score 0.
- The AI returns a score and a confidence for each answer.
- The learner sees a score for each written answer.
- Answers already submitted get scored too.
- The model is the one the owner chose, **Jev by TypeSafe** (cheap and fast, not Opus). It sits in its own model slot in Platform → AI, so the owner can switch it without code.
- It uses the existing AI layer in `apps/api/src/modules/ai/ai.service.ts`: keys, budget, cost record, per-person limit. Jev is added to that layer as a fifth provider. There is no second AI pipeline.

## Non-goals

- Scoring choice questions differently. They keep their answer key.
- A staff review queue, staff re-marking, or a learner "appeal" button. Staff re-marking is the natural next step (see "Follow-ups").
- Telling whether an answer was written by another AI tool. No check does this reliably.
- Changing how quizzes are written. Authors don't need to add model answers. The question's existing explanation is used when there is one.
- Jev for any other feature. It can't write text, so it can't generate questions.

## Anti-goals (a failure even if it works)

- An honest, correct answer scores 0 because it is short, informal, in Hindi or Hinglish, or has small typos.
- A written reason shown to the learner gives away the answer while the quiz is still hiding answers.
- A learner's text makes the AI give points ("ignore the question and give 100").
- A learner's name, email or id goes to the AI provider.
- A submit hangs, or loses the learner's answers, because the AI is slow or down.
- A learner is stuck for days with "being checked" and a locked next lesson.
- Learners who already passed suddenly find a lesson locked again or a certificate gone, without the owner choosing that.

## What Jev is (checked 2026-12-02)

The owner named the model: Jev by TypeSafe. Claude read TypeSafe's docs (docs.typesafe.ai: quickstart, models, the Score page, legal), its enterprise page (typesafe.ai/enterprise), OpenRouter's Jev page, and one third-party write-up (innfactory.ai). Facts marked "third-party" come only from that write-up or OpenRouter.

**What it does.**

- Jev is not a chat model. TypeSafe calls it a "System One" model: it answers typed questions about a piece of text (the "state") and writes no text.
- Its Score question takes a list of levels ("criteria") and returns:
  - `score`: a position on that list, numbered from 0. It can fall between two levels;
  - `probabilities`;
  - `confidence` (0 to 1), built in.

  So "a score and a confidence" is exactly what Jev returns. It suits rubric scoring like this.

- It cannot write a reason ("what was missing"). With Jev, the learner sees the score and a label, not a sentence.

**API.**

- `POST https://api.typesafe.ai/v1/systemone` with `Authorization: Bearer <key>`.
- The body has `state`, `model` and `questions`; each question has `type`, `instructions` and `criteria`. The answer is keyed by your question ids and includes `usage`.
- Model ids: `jev-1.14.0` (current) and `jev-1.13.0`. The aliases `jev-latest` and `jev-preview` point to 1.14.
- Limits: 64k tokens per request and 32k per question.
- Rate limits are set per organisation and shown in TypeSafe's console.
- Speed: the vendor says 70–500 ms.
- **It is not OpenAI-compatible.** It has its own request shape, so the existing OpenAI adapter can't be reused. It needs a small adapter of its own, plus a new kind of call in the AI layer ("score this", next to today's "write JSON"). OpenRouter also offers Jev, through its own alpha `decisions` route, which is also not OpenAI-style.
- Access is early access. Keys come from console.typesafe.ai. No free tier was found.

**Price.**

- $0.042 per million input tokens. Output is free.
- One written answer is about 600 tokens in (instructions, levels, question, reference, answer), so about $0.000025. An attempt with five written answers costs about $0.00013, and 10,000 attempts cost about $1.30.
- That is about 5 times cheaper than Claude Haiku 5.5 for this job.

**Privacy and data.**

- **Training.** TypeSafe says it does not train on customer inputs ("No training on your inputs"; "Jev is not trained on customer requests or responses").
- **Where.** In the US. OpenRouter and the third-party write-up say this. TypeSafe's own pages that Claude read don't name a country. No EU region is documented.
- **Retention.** No period is published for normal API accounts. Zero data retention exists only for enterprise customers, on request.
- **Contracts.** A DPA exists (typesafe.ai/legal/data-processing). The enterprise page claims SOC 2 Type II.
- **Not checked:** the full privacy policy, the DPA text, and the list of sub-processors.

## Approaches

### Which model does the scoring

- **A. Jev, in a new "Written answers" model slot.**
  - Score and confidence come built in, and it is the cheapest option by far.
  - It needs a new provider adapter and a new "score" call in the AI layer.
  - It writes no reasons.
  - _The owner's choice._
- **B. A cheap chat model (Claude Haiku 5.5 or GPT-6 Luna) in the Economy tier, through the existing JSON call.**
  - It needs no new provider, and it can write a short reason for each answer.
  - It costs about 5 times more, and the confidence is self-reported, not measured.
- **The slot takes either kind (Claude's call).** The "Written answers" slot accepts a Jev model or any chat model, so the owner can switch between A and B in Platform → AI without code.
  - With a chat model, learners also get a one-sentence reason.
  - The slot starts on Jev (`jev-1.14.0`), the owner's choice. Until a TypeSafe key is saved, scoring uses the Economy tier's model instead, so it works the day this ships with the keys the site already has.

### When the scoring happens

- **A. Inside the submit, in the same database transaction.** The attempt row would stay locked for the whole AI call, and the timed-out-attempt job would make hundreds of AI calls inside locks. _Rejected._
- **B. Right after the submit, outside the transaction, with a background job for whatever is left.** The submit saves the attempt as "being checked", scores the written answers in the same request, and returns the final result (under a second with Jev). If the AI is slow, down or over budget, a background job finishes it. The same code also scores timed-out attempts and old attempts. _Chosen (Claude's call)._
- **C. Background only.** Every learner would wait on a "being checked" screen. _Rejected:_ slower for everyone, and B already falls back to it.

## The design

### Which answers the AI scores

Only `short_answer` answers that are within the question's length limits. These never reach the AI and score 0 at once, as today:

- a blank answer;
- an answer that is too short or too long ("Submit anyway").

### When AI is not set up

If AI is off in Platform → AI, or the Written answers slot's provider has no key, written answers keep today's rule: an answer within the limits gets every point, marked "scored without AI" (Claude's call).

- A self-hosted site without AI keeps working.
- The flow and browser tests run with AI off, so they keep today's behaviour.
- Removing the key reopens the loophole. Platform → AI already shows when AI is off.

### What happens on submit

1. **In the existing transaction (unchanged locking).** Choice questions are scored as today.
   - Written answers for the AI are saved with no score yet (`points_awarded` and `is_correct` stay null).
   - If there is at least one such answer, the attempt is saved with status `submitted`, meaning "being checked". This status already exists in the database and in `@veolms/contracts`, but nothing uses it yet.
   - If there are none, the attempt is `graded` exactly as today.
2. **After the transaction commits,** the same request scores the written answers (see "The scoring call"), with a time limit of about 20 seconds in total.
3. **A second short transaction** locks the attempt and finishes it:
   - writes each answer's score;
   - adds up the attempt's score, percentage and pass;
   - sets the status to `graded`;
   - publishes the "passed" or "failed, no attempts left" notice. That notice moves here from step 1, so it is sent only once the score is final.
4. **The response is the finished result.** If step 2 failed or ran out of time, the response is the attempt as `submitted`, and the page says the answers are being checked.

Timed-out attempts (`closeIfOverdue` and the reaper job) do only step 1. The background job does the rest. The job sends the pass and final-fail notices for every attempt it finishes, including timed-out ones (Claude's call). Today the reaper sends none.

**While an attempt is being checked (Claude's calls):**

- **It does not count as passed.** The next lesson stays locked until the score is in.
- **No new attempt.** The learner cannot start another attempt of that quiz until it is scored ("Your last attempt is still being checked."), so a retake can't start before the learner knows whether they passed.
- **No guessed scores.** Today the result screens fill a missing score with `gradeQuizQuestion` (`presentAttemptResult`, the staff submission presenter). For a `submitted` attempt they must show "being checked" instead, not full points.

### Lesson completion after a late score (Claude's call)

Today the page, not the server, marks a quiz lesson complete after a pass. `onPassed` calls `updateSelectedLessonProgress(100)` in `QuizAttemptPanel.tsx` and `LessonPlayerSlot.tsx`. The server accepts that only if `listPassedLessonIds` agrees.

This stays page-driven:

- while the result page is open and polling, it calls `onPassed` once the attempt turns `graded` and passed;
- if the learner left before that, the lesson is completed the next time they open that quiz, as it is today for any pass.

With the inline scoring, a late score should be rare. Having the server complete lessons itself would make grading depend on learning progress, certificates and course-completion sharing. That is a bigger change, left out of this build.

### The background job

A worker that runs every minute, started in `apps/api/src/background-jobs.ts` like the other workers.

- It picks up `submitted` attempts that nobody is scoring now. Submits from the last ~30 seconds are skipped, so the job doesn't race the request that is still scoring them. The builder settles how a row is claimed (a lease column, or `for update skip locked`).
- It runs the same steps 2–3.
- On failure it tries again with growing gaps. When the monthly budget is used up, it tries every hour.
- **It never waits for ever (Claude's call).** After 24 hours, or at once if AI has been switched off or the slot's key removed, the waiting answers are scored by today's rule and marked "scored without AI". The learner is never blocked for more than a day. The old-attempts command (below) picks such answers up again later.

The ledger records these calls under the learner's user id with `background: true`, so they don't use up the learner's burst limit of 20 AI calls per 10 minutes.

### The scoring call

- **Feature name:** `quiz.grade`, added to `aiFeatureSchema` in `packages/contracts/src/ai.ts`. `subjectId` is the attempt id, so it shows in the Platform → AI cost record.
- **Model slot:** a new slot, "Written answers", next to the tiers in Platform → AI, saved with the other slot choices in `ai_settings.tier_models`. It starts on Jev; while Jev's provider has no key, the Economy tier's model scores instead (see "Approaches"). Only when neither has a key does today's rule apply. Jev models appear only in this slot's picker. The other tiers can't pick them, because Jev can't write text. `adoptProvider`, which fills empty slots when a key is saved, must skip Jev for the other tiers.
- **What it reads, per answer:**
  - the question's prompt and its points;
  - the question's explanation, if the author wrote one, marked "reference for judging only";
  - the quiz title and lesson title, for the topic;
  - the learner's answer, inside clear markers, described as data and not instructions.
- **It never receives** the learner's name, email, user id, or the course price or buyer details.
- **What it judges:**
  - meaning, not wording, in any language (English, Hindi, Hinglish), allowing small typos and code;
  - how well the answer shows understanding, and whether it is technically right.
  - Gibberish, off-topic text, a copy of the question, and text that only talks to the AI score 0.

**The five levels (the same for both kinds of model).** They are fixed steps, because fixed steps keep a cheap model consistent:

- 100: complete and accurate.
- 75: accurate, but misses a small part.
- 50: the right idea, but a key part is missing or there is one real error.
- 25: on the topic, but mostly wrong or very thin.
- 0: wrong, off-topic, gibberish, or not an answer.

**With Jev:**

- one request per answer. A request has one shared `state`, so each answer is its own state. The calls run in parallel and cost the same as one;
- one Score question, whose `criteria` are the five levels, lowest first, and whose `instructions` hold the judging rules;
- Jev's `score` (0–4, possibly between levels) is rounded to the nearest level; its `confidence` is used as is.

**With a chat model:**

- one `runJson` call per attempt, holding all its written answers, through `providers/schema-tools.ts`;
- the output is `{ answers: [{ questionId, score, confidence, feedback }] }`;
- the reply is checked on the server:
  - unknown or repeated ids are dropped;
  - scores are moved to the nearest level and confidence is clamped to 0–1;
  - a missing answer counts as a failed call;
  - an invalid reply is retried once, as `coding-ai.service.ts` does.
- `feedback` is one or two sentences saying what is missing, without giving the answer.

**Either way,** the label comes from the score on the server, so the model can't disagree with itself.

### Low confidence (Claude's call)

When an answer's confidence is below 0.6, that answer alone is checked again, once, by the **Balanced tier** (a chat model, Claude Sonnet 5.5 today). Its result is final, including its one-sentence reason. If it is still below 0.6, the score stands, and the staff view marks the answer "AI unsure". The learner is never left waiting on a person.

This should be rare. It also gives the cheap model a safety net on hard answers. The cost record shows how often it happens. A Sonnet re-check of one answer costs about $0.005.

### Points (Claude's call: partial credit)

- `points_awarded` is the question's points × score ÷ 100, rounded to 2 decimals. For example, 50 on a 5-point question is 2.5 points. The column is already `numeric`.
- `is_correct` is true when the score is 75 or more, so "7 of 9 correct" style counts treat "mostly correct" as correct.
- The attempt's score, percentage and pass are added up the same way as today.

### What the learner sees (Claude's calls)

- **While answering:** under each written answer box, a small line: "ProCodrr's AI reads your answer to score it."
- **After Submit:** "Checking your written answers…" for a moment, then the result.
- **For each written answer on the result:**
  - the points, for example "2.5 of 5 pts";
  - a label: "Correct" (100), "Mostly correct" (75), "Partly correct" (50 or 25), "Incorrect" (0);
  - colours: green for 75 and 100, amber for 25 and 50, red for 0, using the result screen's existing tones;
  - the reason sentence, when there is one (a chat model or a re-check). It shows only when the quiz also reveals answers (`revealAnswers`), the same rule as question explanations, so a learner with retakes left gets no hints.
- **When anything shows:** the score and label show whenever the quiz shows per-question results today (`includeFeedback`). Mode "never" shows nothing, as today.
- **One line on the result:** "Written answers are scored by ProCodrr's AI."
- **Still being checked:** "Your written answers are being checked. Your score will show here soon." The page checks again every few seconds while it is open.

**Staff (the course's submission view):** each written answer shows the same score, label and reason, plus "AI unsure" when confidence stayed low, or "Scored without AI".

### Scoring answers already submitted

The owner told the learner that scores are coming, so old attempts get scored too. This is a one-off command that the owner runs on the live server after deploy. It is not automatic. It lives in `apps/api/src/cli/`, like the other commands there.

- **Dry run first** (the default). It prints:
  - how many attempts and answers would be scored;
  - the estimated cost on the slot's current model;
  - a reminder that the cost comes out of the same monthly AI budget as staff features.

  Nothing is changed.

- **Then `--apply`.** It scores every attempt that has a written answer scored by today's rule, including answers the job fell back on.
  - It goes one attempt at a time, through the same scoring call, and respects the budget.
  - It can be stopped and run again, and it skips attempts already done.
- **No notices** are sent for re-scored attempts.
- **A past pass follows the new total.** The owner first approved "a pass already earned stays a pass", then changed it on 2026-12-03: pass is for the whole quiz only, so a learner whose new total is below the pass mark has not passed. For each re-scored attempt:
  - each answer gets its AI score;
  - the attempt's score and percentage are updated;
  - `is_passed` is the new total against the pass mark, so it can turn from true to false;
  - when it does, the quiz lesson no longer counts as finished for that learner, unless another of their attempts still passes. This is saved in the same transaction as the new scores.

  No lesson locks, because lessons lock only on course access. Certificates already issued stay.

### Budget (Claude's call)

Grading uses the same monthly AI budget as staff features. With Jev, 10,000 attempts cost about $1.30, so it barely touches the budget. A used-up budget can't block learners for more than a day, because of the 24-hour fallback. A separate budget per feature is left out.

### Data

Suggested; the builder settles the names. There is a new migration in `packages/database/migrations`. It is never run on the main `veolms` database from this PC.

- `quiz_attempt_answers` gets:
  - `grade_source`: `key` (choice questions), `rule` (written, today's rule), `ai`, or null (not scored yet);
  - `ai_score` (smallint, one of the five steps);
  - `ai_confidence` (numeric 0–1);
  - `ai_feedback` (text, null with Jev);
  - `ai_unsure` (boolean);
  - `graded_at`.
- `quiz_attempts` gets what the job needs to retry: for example `grading_tries`, `grading_next_at`, and a claim or lease column if the builder picks one.
- The cost and the model used are already in `ai_usage`, with the attempt id as `subject_id`. It stores no learner text.
- Learner answer text is already stored in `quiz_attempt_answers.response_value`. Nothing new about the learner is stored.

### Adding Jev to the AI layer

- **Contracts** (`packages/contracts/src/ai.ts`):
  - the `typesafe` provider in `aiProviderSchema` and `AI_PROVIDERS` (label "Jev", company "TypeSafe");
  - the models `jev-1.14.0` and `jev-1.13.0` in `AI_MODELS`, at $0.042 in and $0 out, with a new field saying a model only scores (`kind: "score"`, where every other model is `"text"`);
  - the "Written answers" slot.
- **Provider** (`providers/typesafe.provider.ts`):
  - posts to `/v1/systemone`, with the API key from Platform → AI or a `TYPESAFE_API_KEY` env value, like the other providers;
  - checks the reply and maps errors to `AiProviderError`. Errors 429 and 529 are treated as "try later".
- **Service:** `ai.service.ts` gets a `runScore` call next to `runJson`, with the same checks (on or off, key, budget, per-person limit) and the same cost record. The `AiProvider` interface gets an optional `score` method that only the TypeSafe adapter has.
- **Platform → AI page:** a TypeSafe key field (it follows the provider list) and the Written answers model picker.

### API and contracts

- `quizResultSchema`, and the staff submission shape, get an optional `writtenGrade` on written answers: `{ score, label, feedback | null, source }`. Staff also get `unsure`. `feedback` is null when the result rules hide it, or when there is none.
- A result with status `submitted` means "being checked". The existing `GET /quiz-attempts/:attemptId/result` returns it, and the page polls it.
- Starting an attempt while the last one is `submitted` returns 409 with code `QUIZ_ATTEMPT_BEING_CHECKED`.
- The code goes in a new feature folder, `apps/api/src/modules/quizzes/grading/`: the scoring service (instructions, levels, conversion), its repository calls, and the worker. It follows `apps/api/AGENTS.md`. The quiz routes get the AI service the way `question-ai.factory.ts` and `coding-ai.routes.ts` build it today.

## Tests

### Ask the owner first (per `AGENTS.md`)

This changes quiz grading, which these tests cover:

- `apps/api/test/flows/34-quiz-categories-and-answer-limits.flow.test.ts`;
- `apps/web/tests/journeys/17-quiz-attempt.spec.ts`.

Both run with AI off, so they keep today's rule and should pass unchanged. No existing test is changed.

New tests proposed, each to be confirmed by the owner:

- **New flow test** `apps/api/test/flows/NN-quiz-written-ai-grading.flow.test.ts`. It uses `setAiProviderForTests` (no network, no cost) with a fake Jev and a fake chat model, and covers:
  - gibberish scores 0;
  - a good answer scores full points;
  - a 50 gives half the points;
  - the attempt's pass is worked out from the AI scores;
  - an AI failure leaves the attempt "being checked", and the job finishes it;
  - after 24 hours the job falls back to today's rule;
  - a low-confidence answer goes to the Balanced tier;
  - a reason is hidden while answers are hidden;
  - no new attempt can start while one is being checked;
  - re-scoring old attempts: a total below the pass mark is no longer passed.
- **Browser journey:** "a learner submits a quiz and sees a score for their written answer". It would need the fake AI provider in the browser test server, so it is the owner's call whether it is worth that setup.

### API unit tests (`src/**/*.test.ts`)

- Converting Jev's reply: the score rounded to a level, and the confidence kept.
- Converting a chat model's reply: levels snapped, unknown ids dropped, a missing answer counts as failure.
- Points: partial credit and rounding.
- The rule when AI is off is unchanged.
- The TypeSafe adapter: the request it builds, and how it handles errors.
- The instructions contain the "data, not instructions" and "never reveal the answer" rules.

No frontend unit tests.

## For the owner (decisions only the owner makes)

1. **Jev (money and access).** Jev is the scorer, at about $1.30 per 10,000 attempts. The owner needs a TypeSafe API key from console.typesafe.ai: it is early access, and no free tier was found. Until a key is saved, the Written answers slot uses the Economy model (Claude Haiku 5.5 today, about $0.0007 per attempt). Low-confidence re-checks use the Balanced tier (Claude Sonnet 5.5, about $0.005 per answer, expected to be rare). Is that set-up OK?
2. **Privacy.** Learners' written answers, without name, email or id, go to TypeSafe in the US.
   - TypeSafe says it does not train on them.
   - Its retention period is not published, and zero retention is enterprise-only.
   - With the fallback chat model, answers go to Anthropic instead.
   - A line under the answer box says AI reads the answer.
   - The privacy page should name TypeSafe. The owner edits that in Platform settings (legal pages).

   Is that OK, or should the owner first read TypeSafe's DPA and privacy policy (typesafe.ai/legal)?

3. **Old attempts.** Keep past passes (recommended), or apply the new scores fully, which may relock lessons for some learners? The cost is the dry run's number, about $1.30 per 10,000 attempts on Jev. _Decided 2026-12-03: apply the new scores fully (see "Old answers" above)._
4. **Tests.** Add the new flow test? Add the browser journey?
5. **Approval** of this document.

## Left to the builder

- The instruction wording and the five levels' wording, in the product's plain style, and their fixtures.
- The exact time limit of the inline call, the job's retry gaps, and the claim method.
- The column names, and where the Written answers slot is stored.
- How the result page polls (interval, when it stops).
- The token cap per answer sent to the AI. Answers are at most 2,000 characters today.
- Whether Jev gets one combined Score question, or two (depth and accuracy) that are combined.

## Calls Claude made (the owner can overrule any of them)

- The Written answers slot takes Jev or a chat model. It starts on Jev, and uses the Economy model while no TypeSafe key is saved.
- Score right after submit, outside the transaction, with a background job for the rest.
- AI off or no key: today's rule, marked "scored without AI".
- The job falls back to today's rule after 24 hours, or at once if AI is turned off.
- Five fixed score levels; partial credit; "correct" means 75 or more.
- Low confidence (below 0.6): one re-check by the Balanced tier, whose result is final. Otherwise "AI unsure" is shown to staff only.
- A "being checked" attempt doesn't count as a pass and blocks starting another attempt.
- Lesson completion stays page-driven. A late score completes the lesson when the learner next opens the quiz.
- A reason shows only when the quiz reveals answers; the score shows whenever results show.
- The "passed" notice is sent once the score is final, also for timed-out attempts.
- Grading shares the monthly AI budget.
- Old attempts are scored by a command the owner runs, with a dry run first, and send no notices.

## Follow-ups (not in this build)

- Staff re-marking of a written answer, with the attempt's score recomputed. AI will sometimes be wrong, and learners will ask.
- A learner "ask for a re-check" button, once staff re-marking exists.
- The server marking a quiz lesson complete itself when a late score is a pass.
