import { createDatabase } from "@veolms/database";
import { config } from "../config.ts";
import { createAiService } from "../modules/ai/index.ts";
import { createAttemptCloser } from "../modules/quizzes/attempts/attempt.closing.ts";

const database = createDatabase(config.DATABASE_URL);
// Only asks whether AI scores written answers; it names nobody.
const ai = createAiService({
  database,
  authService: { listUserDisplayNamesByIds: () => Promise.resolve([]) },
});

try {
  // Saved answers are graded; only attempts with nothing saved end as
  // "expired". No result notification is sent from here. With AI set up,
  // written answers are left for the API's worker to score.
  const { closed, failed } = await createAttemptCloser({
    database,
    aiScoring: async () => (await ai.gradingPlan()) !== null,
  }).closeOverdueAttempts();
  process.stdout.write(
    `${JSON.stringify({
      job: "quiz-attempt-reaper",
      expiredCount: closed.length,
      failedCount: failed,
      timestamp: new Date().toISOString(),
    })}\n`,
  );
  if (failed > 0) process.exitCode = 2;
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({
      job: "quiz-attempt-reaper",
      error: error instanceof Error ? error.message : "Unknown worker error",
    })}\n`,
  );
  process.exitCode = 1;
} finally {
  await database.destroy();
}
