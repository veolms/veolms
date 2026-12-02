/**
 * Runs "score old written answers again" against the hand-check app's
 * database (never the real one), with the keys that app saved.
 *
 *   node apps/api/test/manual/quiz-ai-grading.rescore.ts           (only counts)
 *   node apps/api/test/manual/quiz-ai-grading.rescore.ts --apply   (scores)
 *
 * Add --fake-jev when the app was started with it, so Jev is answered by
 * the same stand-in on this computer.
 */
import "./manual-env.ts";
import "../journeys/journeys-env.ts";
import { installFakeJev } from "./fake-jev.ts";

if (process.argv.includes("--fake-jev")) installFakeJev();

await import("../../src/cli/rescore-written-answers.ts");
