import type { ChallengeProblemType, CodingDifficulty } from "@veolms/contracts";
import type {
  CodingChallengeSolveTable,
  Database,
  DatabaseExecutor,
} from "@veolms/database";
import type { Transaction } from "kysely";
import {
  createOutboxService,
  type OutboxService,
} from "../../../events/outbox.service.ts";
import {
  checkResults,
  isServerGraded,
  loadLearnerProgress,
  phaseDone,
  readDefinition,
  type LearnerProgress,
} from "./challenge.progress.ts";
import * as repo from "./challenge.repository.ts";
import { withinMock } from "./challenge.rules.ts";

type Graded = { difficulty: CodingDifficulty; type: ChallengeProblemType };

/**
 * What one passing attempt gives: the row to note, if any, and whether it is
 * a find. Everything here comes from our database, never from the browser.
 */
export function decideSolve({
  submission,
  enrolledAt,
  labGraded,
  item,
  optimised,
  partOne,
  mock,
  solutionViewedAt,
  pick,
}: {
  submission: {
    status: string;
    passed: boolean;
    serverRerun: boolean;
    receivedAt: Date;
  };
  /** When the learner started the challenge's first phase. */
  enrolledAt: Date;
  /** Whether our server grades this lab's passes. */
  labGraded: boolean;
  item: Graded;
  optimised: boolean;
  /** Null when not a Part 2, or its Part 1 left the challenge. */
  partOne: Graded | null;
  /** Null when not a mock day; `endsAt` null when no clock was started. */
  mock: { endsAt: Date | null } | null;
  solutionViewedAt: Date | null;
  pick: { correct: boolean; lockedAt: Date; foundAt: Date | null } | null;
}) {
  const { serverRerun, receivedAt } = submission;
  const nothing = { solve: null, find: false };
  if (
    submission.status !== "checked" ||
    !submission.passed ||
    receivedAt < enrolledAt ||
    // A lab we grade counts only on our own re-run.
    (labGraded && !serverRerun)
  )
    return nothing;

  const find =
    serverRerun &&
    pick !== null &&
    pick.correct &&
    pick.foundAt === null &&
    pick.lockedAt <= receivedAt;

  const zeroReason: CodingChallengeSolveTable["zero_reason"] = !serverRerun
    ? "not_server_graded"
    : solutionViewedAt && solutionViewedAt < receivedAt
      ? "solution_opened"
      : mock?.endsAt && !withinMock(receivedAt, mock.endsAt)
        ? "over_time"
        : null;
  // A mock day with no clock: note nothing. A row is for good, and whether the
  // pass was in time is not known; the next pass with a clock decides.
  if (mock && !mock.endsAt && zeroReason === null) return { solve: null, find };

  const base = partOne ?? item;
  return {
    solve: {
      difficulty: base.difficulty,
      problem_type: base.type,
      optimised,
      zero_reason: zeroReason,
      earned_at: receivedAt,
    },
    find,
  };
}

export function createChallengeSolves({
  outbox = createOutboxService(),
}: { outbox?: OutboxService } = {}) {
  async function complete(
    trx: DatabaseExecutor,
    userId: string,
    challengeId: string,
    phaseKey: string,
    progress: LearnerProgress,
  ) {
    if (!progress.startedPhases.has(phaseKey)) return;
    if (!phaseDone(progress, phaseKey)) return;
    const completedAt = new Date();
    const inserted = await repo.insertCompletion(trx, {
      userId,
      challengeId,
      phaseKey,
      completedAt,
    });
    if (!inserted) return;
    await outbox.publish(trx as Transaction<Database>, {
      type: "coding_challenge.phase_completed",
      version: 1,
      dedupeKey: `coding_challenge.phase_completed:${userId}:${challengeId}:${phaseKey}`,
      occurredAt: completedAt,
      payload: {
        userId,
        challengeId,
        phaseKey,
        completedAt: completedAt.toISOString(),
      },
    });
  }

  /** The last pass of a quick check ends it: the next days are open for good. */
  async function finishCheckIfPassed(
    trx: DatabaseExecutor,
    userId: string,
    assignmentId: string,
  ) {
    const check = await repo.lockRunningCheck(trx, userId, assignmentId);
    if (!check || !(await checkResults(trx, userId, check)).allPassed) return;
    await repo.finishQuickCheck(trx, check.id, {
      passed: true,
      finishedAt: new Date(),
    });
  }

  return {
    /** For settle(), in its transaction, after a pass was recorded. */
    async onPass(
      trx: DatabaseExecutor,
      { submissionId }: { submissionId: string },
    ): Promise<void> {
      const submission = await repo.findSubmissionForSolve(trx, submissionId);
      if (!submission || submission.status !== "checked" || !submission.passed)
        return;
      const { user_id: userId, assignment_id: assignmentId } = submission;
      if (submission.server_rerun)
        await finishCheckIfPassed(trx, userId, assignmentId);
      const challenge = await repo.findChallengeOfAssignment(trx, assignmentId);
      if (!challenge || challenge.status !== "published") return;
      const definition = readDefinition(challenge);
      // The lock serialises two verdicts settling at once.
      const enrolment = await repo.lockEnrolment(
        trx,
        userId,
        challenge.id,
        definition.phases[0]!.key,
      );
      if (!enrolment) return;

      const progress = await loadLearnerProgress(trx, challenge.id, userId);
      const item = progress.items.find(
        (row) => row.assignment_id === assignmentId,
      );
      // Gone when an import landed between the two reads.
      if (!item) return;
      const graded = (row: typeof item) => ({
        difficulty: row.difficulty,
        type: row.problem_type,
      });
      const partOne = progress.items.find(
        (row) => row.assignment_id === item.part_one_assignment_id,
      );
      const isMock = definition.dayPlan.some(
        (day) => day.day === item.day && day.kind === "mock",
      );
      const clock = isMock
        ? (await repo.listMockStarts(trx, userId, challenge.id)).find(
            (start) => start.day === item.day,
          )
        : undefined;
      const pick = progress.picks.find(
        (row) => row.assignment_id === assignmentId,
      );

      const { solve, find } = decideSolve({
        submission: {
          status: submission.status,
          passed: submission.passed,
          serverRerun: submission.server_rerun,
          receivedAt: submission.received_at,
        },
        enrolledAt: enrolment.created_at,
        labGraded: isServerGraded(item),
        item: graded(item),
        optimised: item.part_one_assignment_id !== null,
        partOne: partOne ? graded(partOne) : null,
        mock: isMock ? { endsAt: clock?.ends_at ?? null } : null,
        solutionViewedAt:
          progress.states.get(assignmentId)?.solutionViewedAt ?? null,
        // A Part 2 is never a find: its Part 1 already asked for the pattern.
        pick:
          pick && item.part_one_assignment_id === null
            ? {
                correct: pick.correct,
                lockedAt: pick.locked_at,
                foundAt: pick.found_at,
              }
            : null,
      });
      if (solve)
        await repo.insertSolve(trx, {
          ...solve,
          user_id: userId,
          assignment_id: assignmentId,
          challenge_id: challenge.id,
          submission_id: submissionId,
        });
      if (find)
        await repo.markFound(trx, userId, assignmentId, submission.received_at);
      // Not tied to this attempt's time: a verdict on a pass sent before the
      // start may be the last thing missing, and no other event would follow.
      await complete(trx, userId, challenge.id, item.phase_key, progress);
    },

    /** For the code that starts a phase: old passes may already finish it. */
    async completeIfDone(
      trx: DatabaseExecutor,
      userId: string,
      challengeId: string,
      phaseKey: string,
    ): Promise<void> {
      const progress = await loadLearnerProgress(trx, challengeId, userId);
      await complete(trx, userId, challengeId, phaseKey, progress);
    },
  };
}

export type ChallengeSolves = ReturnType<typeof createChallengeSolves>;
