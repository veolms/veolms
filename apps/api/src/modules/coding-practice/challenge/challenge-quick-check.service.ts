import crypto from "node:crypto";
import type {
  ChallengeQuickCheckResponse,
  CodingDifficulty,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { systemClock } from "../../../lib/clock.ts";
import { createLessonAccess } from "../learner/lesson-access.ts";
import type { CodingActor } from "../shared/coding.types.ts";
import type {
  ChallengeGates,
  ChallengeGatesOptions,
} from "./challenge-gates.service.ts";
import {
  checkResults,
  isServerGraded,
  loadLearnerProgress,
  loadPrerequisite,
  type Prerequisite,
} from "./challenge.progress.ts";
import * as repo from "./challenge.repository.ts";
import {
  addDays,
  dayStart,
  drawQuickCheck,
  localDate,
} from "./challenge.rules.ts";

const refusal = (message: string) =>
  new AppError(409, "CHALLENGE_QUICK_CHECK_CLOSED", message);

/** The least time between two tries, whatever the date is where they are. */
const MIN_WAIT_MS = 8 * 60 * 60_000;

const NONE: ChallengeQuickCheckResponse = {
  status: "unavailable",
  nextTryAt: null,
  topics: [],
  minutes: 0,
  running: null,
  missed: null,
};

/**
 * The way past the course before Day 1 for a learner who knows it already: one
 * question of each group, all to be passed on our server after the start.
 */
export function createQuickCheck({
  gates,
  ...options
}: ChallengeGatesOptions & { gates: ChallengeGates }) {
  const {
    database,
    courseService,
    activityCredit,
    clock = systemClock,
  } = options;
  const { practisableLessons } = createLessonAccess(options);

  async function loadAsStored(actor: CodingActor, slug: string) {
    const { challenge, definition } = await gates.requireChallenge(actor, slug);
    const wanted = definition.prerequisite;
    const before =
      wanted &&
      (await loadPrerequisite(
        database,
        courseService,
        actor.id,
        { id: challenge.id, definition },
        await loadLearnerProgress(database, challenge.id, actor.id),
      ));
    if (!wanted || !before) return null;
    const groupOf = new Map(
      wanted.dayPlan.map((entry) => [entry.lessonId, entry.groupKey]),
    );
    return { challenge, wanted, before, groupOf };
  }
  type Loaded = NonNullable<Awaited<ReturnType<typeof loadAsStored>>> & {
    /** Reading it just changed what it asks. */
    swapped?: boolean;
  };

  /** The questions this learner can open now and our server can check. */
  async function openQuestions(actor: CodingActor, { before }: Loaded) {
    if (before.course?.status !== "published") return [];
    let open: Set<string> | null;
    try {
      open = await practisableLessons(actor, before.course.id);
    } catch (error) {
      if (error instanceof AppError) return [];
      throw error;
    }
    return before.questions.filter(
      (row) => isServerGraded(row) && (open?.has(row.lesson_id) ?? true),
    );
  }

  /** What may be drawn for this learner now. */
  async function poolOf(actor: CodingActor, loaded: Loaded) {
    const { wanted, before, groupOf } = loaded;
    const marked = new Set(
      wanted.questions
        .filter((question) => question.quickCheck)
        .map((question) => question.assignmentId),
    );
    const drawn = new Set(
      before.checks.flatMap((check) =>
        check.questions.map((question) => question.assignmentId),
      ),
    );
    return (await openQuestions(actor, loaded))
      .filter((row) => marked.has(row.assignment_id))
      .map((row) => ({
        groupKey: groupOf.get(row.lesson_id)!,
        assignmentId: row.assignment_id,
        drawn: drawn.has(row.assignment_id),
        passed: row.first_passed_at !== null,
        minutes: row.estimated_minutes,
      }));
  }

  const runningOf = (before: Prerequisite) =>
    before.checks.find((check) => check.finished_at === null);

  /**
   * Staff may take a question away while a check asks it. Another of its group
   * takes its place; a group with none left is no longer asked. A check with
   * nothing left to ask is taken back, so the learner keeps their day.
   */
  async function load(
    actor: CodingActor,
    slug: string,
  ): Promise<Loaded | null> {
    const loaded = await loadAsStored(actor, slug);
    const running = loaded && runningOf(loaded.before);
    if (!running) return loaded;
    // What staff offer, not what this learner can open: losing access must
    // not drop the questions they could not pass.
    const { course } = loaded.before;
    const open =
      course?.status === "published"
        ? loaded.before.questions.filter(isServerGraded)
        : [];
    const { byLab } = await checkResults(database, actor.id, running);
    const gone = running.questions.filter(
      ({ assignmentId }) =>
        !byLab.get(assignmentId)?.passed &&
        !open.some((row) => row.assignment_id === assignmentId),
    );
    if (gone.length === 0) return loaded;

    const asked = new Set(running.questions.map((row) => row.assignmentId));
    const pool = (await poolOf(actor, loaded)).filter(
      (row) => !asked.has(row.assignmentId),
    );
    const questions = running.questions.flatMap((question) =>
      gone.includes(question)
        ? (drawQuickCheck([question.groupKey], pool, (n) =>
            crypto.randomInt(n),
          ) ?? [])
        : [question],
    );
    // Without the course nothing can be passed any more, whatever was.
    const asks = questions.some(({ assignmentId }) =>
      open.some((row) => row.assignment_id === assignmentId),
    );
    if (!asks) await repo.deleteRunningCheck(database, running.id);
    else if (
      questions.every(({ assignmentId }) => byLab.get(assignmentId)?.passed)
    )
      await database.transaction().execute(async (trx) => {
        // Another request may have changed the check first: that one counts.
        if (await repo.replaceCheckQuestions(trx, running, questions))
          await repo.finishQuickCheck(trx, running.id, {
            passed: true,
            finishedAt: clock.now(),
          });
      });
    else await repo.replaceCheckQuestions(database, running, questions);
    const after = await loadAsStored(actor, slug);
    return after && { ...after, swapped: true };
  }

  async function present(
    actor: CodingActor,
    loaded: Loaded,
  ): Promise<ChallengeQuickCheckResponse> {
    const { wanted, before } = loaded;
    const topics = wanted.groups.map(({ key, name, icon }) => ({
      key,
      name,
      icon: icon ?? null,
    }));
    const pool = await poolOf(actor, loaded);
    // The usual length of a draw: each group's own average.
    const minutes = Math.round(
      topics.reduce((sum, { key }) => {
        const own = pool.filter((row) => row.groupKey === key);
        return (
          sum +
          own.reduce((total, row) => total + row.minutes, 0) /
            Math.max(1, own.length)
        );
      }, 0),
    );
    const base = { ...NONE, topics, minutes };

    const running = runningOf(before);
    if (running) {
      const { byLab } = await checkResults(database, actor.id, running);
      return {
        ...base,
        status: "running",
        running: {
          startedAt: running.started_at.toISOString(),
          questions: running.questions.flatMap(({ groupKey, assignmentId }) => {
            const row = before.questions.find(
              (question) => question.assignment_id === assignmentId,
            );
            const result = byLab.get(assignmentId);
            return row
              ? [
                  {
                    assignmentId,
                    groupKey,
                    title: row.title,
                    difficulty: row.difficulty as CodingDifficulty,
                    estimatedMinutes: row.estimated_minutes,
                    state: result?.passed
                      ? ("passed" as const)
                      : result?.pending
                        ? ("pending_check" as const)
                        : ("not_yet" as const),
                    tries: result?.tries ?? 0,
                  },
                ]
              : [];
          }),
        },
      };
    }
    if (before.checks.some((check) => check.passed))
      return { ...base, status: "passed" };
    if (before.state.met) return { ...base, status: "not_needed" };

    const last = before.checks[0];
    const missed = last ? await missedTopics(actor.id, last, loaded) : null;
    if (topics.some(({ key }) => !pool.some((row) => row.groupKey === key)))
      return { ...base, missed };
    if (last) {
      const zone =
        last.finished_zone ??
        (await activityCredit.timeZone(database, actor.id));
      const nextDay = addDays(localDate(last.finished_at!, zone), 1);
      // The gap is for a zone chosen just before the end, minutes to midnight.
      const opens = Math.max(
        dayStart(nextDay, zone).getTime(),
        last.finished_at!.getTime() + MIN_WAIT_MS,
      );
      if (clock.now().getTime() < opens)
        return {
          ...base,
          status: "tomorrow",
          nextTryAt: new Date(opens).toISOString(),
          missed,
        };
    }
    return { ...base, status: "ready", missed };
  }

  async function missedTopics(
    userId: string,
    check: repo.QuickCheckRow,
    { wanted }: Loaded,
  ) {
    const { byLab } = await checkResults(database, userId, check);
    return check.questions
      .filter(({ assignmentId }) => !byLab.get(assignmentId)?.passed)
      .map(({ groupKey }) => ({
        groupKey,
        name:
          wanted.groups.find((group) => group.key === groupKey)?.name ??
          groupKey,
        days: [
          ...new Set(
            wanted.dayPlan
              .filter((entry) => entry.groupKey === groupKey)
              .map((entry) => entry.day),
          ),
        ],
      }));
  }

  async function read(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengeQuickCheckResponse> {
    const loaded = await load(actor, slug);
    return loaded ? await present(actor, loaded) : NONE;
  }

  async function start(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengeQuickCheckResponse> {
    const loaded = await load(actor, slug);
    const now = loaded ? await present(actor, loaded) : NONE;
    if (now.status === "running") return now;
    if (!loaded || now.status !== "ready")
      throw refusal(
        now.status === "tomorrow"
          ? "The next try is not open yet."
          : now.status === "unavailable"
            ? "There is no quick check right now."
            : "You do not need the quick check: the next days are open.",
      );
    const questions = drawQuickCheck(
      loaded.wanted.groups.map((group) => group.key),
      await poolOf(actor, loaded),
      (n) => crypto.randomInt(n),
    );
    if (!questions) throw refusal("There is no quick check right now.");
    // False when another window started one just now: that one runs.
    await repo.insertQuickCheck(database, {
      id: crypto.randomUUID(),
      userId: actor.id,
      challengeId: loaded.challenge.id,
      questions,
      startedAt: clock.now(),
    });
    return await read(actor, slug);
  }

  /** Ends the check. With every question passed it has ended by itself. */
  async function finish(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengeQuickCheckResponse> {
    const loaded = await load(actor, slug);
    const running = loaded && runningOf(loaded.before);
    if (!running) return await read(actor, slug);
    // Never failed on a question they have not seen.
    if (loaded.swapped) return await present(actor, loaded);
    const { byLab, allPassed } = await checkResults(
      database,
      actor.id,
      running,
    );
    if ([...byLab.values()].some((row) => row.pending && !row.passed))
      throw refusal(
        "Our server is still checking one of your answers. Finish in a moment.",
      );
    await repo.finishQuickCheck(database, running.id, {
      passed: allPassed,
      finishedAt: clock.now(),
      zone: await activityCredit.timeZone(database, actor.id),
    });
    return await read(actor, slug);
  }

  return { read, start, finish };
}

export type QuickCheck = ReturnType<typeof createQuickCheck>;
