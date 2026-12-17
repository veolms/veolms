/* eslint-disable no-console -- an operator CLI: the terminal is its output */
/**
 * Scores again, with AI, the written quiz answers that were scored before
 * AI grading existed (any answer within its length limits got full
 * points). Gibberish then scores 0, and a half-right answer gets half.
 *
 *   pnpm --filter @veolms/api quiz:rescore-written            (dry run)
 *   pnpm --filter @veolms/api quiz:rescore-written --apply
 *
 * The dry run only counts: how many answers and attempts, and roughly what
 * the AI will cost. With --apply each attempt is scored and its total
 * worked out again. Pass or not follows the new total: an attempt that
 * falls below the pass mark is no longer passed, and unless another of the
 * learner's attempts passes, their quiz lesson no longer counts as
 * finished (its progress is cleared). Certificates already issued stay.
 * No notice is sent. Uses the model set in
 * Platform → AI → Written quiz answers. Prints counts only, never answers
 * or names.
 */
import { createDatabase } from "@veolms/database";
import { config } from "../config.ts";
import { createAiService, estimateCostUsd } from "../modules/ai/index.ts";
import { createLessonProgressResetService } from "../modules/learning-progress/index.ts";
import { createWrittenGradingService } from "../modules/quizzes/grading/written-grading.service.ts";
import * as repo from "../modules/quizzes/shared/quiz.repository.ts";

const apply = process.argv.includes("--apply");
const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;
/** The question, rules and reference sent with each answer, in tokens. */
const TOKENS_PER_ANSWER_OVERHEAD = 450;
const BATCH = 50;

const database = createDatabase(config.DATABASE_URL);
// Asks the AI layer for the model and keys only; it names nobody.
const ai = createAiService({
  database,
  authService: { listUserDisplayNamesByIds: () => Promise.resolve([]) },
});
const grading = createWrittenGradingService({ database, ai });
const progressReset = createLessonProgressResetService({ database });

try {
  const plan = await ai.gradingPlan();
  const counts = await repo.countRuleScoredAnswers(database);
  const answers = Number(counts.answers);
  const inputTokens =
    Math.ceil(Number(counts.characters) / 4) +
    answers * TOKENS_PER_ANSWER_OVERHEAD;
  console.log(
    `Scored without AI: ${plural(answers, "written answer")} in ${plural(Number(counts.attempts), "attempt")}.`,
  );
  if (!plan) {
    console.log("AI is off or has no key (Platform → AI): nothing to do.");
    process.exit(answers === 0 ? 0 : 1);
  }
  const cost = estimateCostUsd(plan.model, {
    inputTokens,
    outputTokens: plan.kind === "score" ? 0 : answers * 120,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  console.log(
    `Model: ${plan.model}. About ${inputTokens} input tokens, about $${cost.toFixed(4)}.`,
  );
  if (!apply) {
    console.log("Dry run: nothing changed. Run again with --apply.");
  } else {
    let after: string | null = null;
    let done = 0;
    let failed = 0;
    let passLost = 0;
    for (;;) {
      const ids = await repo.listRuleScoredAttemptIds(database, after, BATCH);
      if (ids.length === 0) break;
      for (const id of ids) {
        try {
          let lostPass = false;
          await grading.scoreAttempt(id, {
            notify: false,
            rescore: true,
            // In the scores' own transaction: a failed reset undoes the
            // new scores too, so the next run finds the attempt again.
            afterClose: async (trx, { before, after, assignment }) => {
              if (before.is_passed !== true || after.is_passed) return;
              lostPass = true;
              // A removed quiz no longer decides the lesson: never unfinish it.
              // Locked live first: a removal in flight waits for this commit.
              if (
                assignment.lesson_id &&
                (await repo.lockLiveAssignment(trx, assignment.id))
              )
                await progressReset.clearQuizLessonForLearner(
                  trx,
                  before.user_id,
                  assignment.lesson_id,
                );
            },
          });
          done += 1;
          if (lostPass) passLost += 1;
        } catch (error) {
          failed += 1;
          console.error(
            `Attempt ${id}: ${error instanceof Error ? error.message : "failed"}`,
          );
        }
      }
      after = ids[ids.length - 1]!;
    }
    console.log(`Scored again: ${plural(done, "attempt")}. Failed: ${failed}.`);
    console.log(`No longer passed: ${plural(passLost, "attempt")}.`);
    if (failed > 0) process.exitCode = 2;
  }
} finally {
  await database.destroy();
}
