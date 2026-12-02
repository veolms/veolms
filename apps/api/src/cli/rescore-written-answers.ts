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
 * worked out again. A pass already earned stays a pass (no learner loses
 * a lesson they unlocked), and no notice is sent. Uses the model set in
 * Platform → AI → Written quiz answers. Prints counts only, never answers
 * or names.
 */
import { createDatabase } from "@veolms/database";
import { config } from "../config.ts";
import { createAiService, estimateCostUsd } from "../modules/ai/index.ts";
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
    for (;;) {
      const ids = await repo.listRuleScoredAttemptIds(database, after, BATCH);
      if (ids.length === 0) break;
      for (const id of ids) {
        try {
          await grading.scoreAttempt(id, {
            notify: false,
            rescore: true,
            keepPass: true,
          });
          done += 1;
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
    if (failed > 0) process.exitCode = 2;
  }
} finally {
  await database.destroy();
}
