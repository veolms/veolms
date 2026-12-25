import {
  CHALLENGE_ERROR_CODES as CODES,
  type ChallengeDefinition,
  type ChallengeEnrolment,
  type ChallengeItemLockedDetails,
  type ChallengeMockStart,
  type ChallengeMockStartDetails,
  type ChallengePhaseLockedDetails,
  type ChallengePickRequiredDetails,
  type ChallengePrerequisiteDetails,
  type CodingFile,
  type PatternPickRequest,
  type PatternPickResponse,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { systemClock, type Clock } from "../../../lib/clock.ts";
import { AppError } from "../../../lib/errors.ts";
import type { LearningActivityCredit } from "../../learning-progress/index.ts";
import {
  createLessonAccess,
  type LessonAccessOptions,
} from "../learner/lesson-access.ts";
import { readContent, readFiles } from "../shared/coding.presenters.ts";
import * as codingRepo from "../shared/coding.repository.ts";
import { CodingErrors, type CodingActor } from "../shared/coding.types.ts";
import {
  doneDays,
  loadLearnerProgress,
  loadPrerequisite,
  patternSecret,
  phaseDone,
  readDefinition,
  ruleItem,
  unavailableItems,
  type LearnerProgress,
} from "./challenge.progress.ts";
import * as repo from "./challenge.repository.ts";
import {
  localDate,
  openStates,
  patternProgress,
  phaseUnlock,
} from "./challenge.rules.ts";
import { createChallengeSolves } from "./challenge-solves.service.ts";

export type ChallengeGatesOptions = LessonAccessOptions & {
  activityCredit: Pick<LearningActivityCredit, "timeZone">;
  clock?: Clock;
};

/** What an open lab must still hold back, and what it may start from. */
export interface LabGate {
  hideTopics: boolean;
  /** For a "make it fast" lab: the learner's passing Part 1 code. */
  partOneFiles: CodingFile[] | null;
  /** Set while the lab is in the learner's running quick check: no help. */
  quickCheck: { slug: string; title: string } | null;
  /** Mock and final days: the answer opens once passed, whatever the lab says. */
  answerAfterPass: boolean;
}

export type PlanStartResult =
  { ok: true } | { ok: false; reason: "already_counting" | "phase_locked" };

interface Challenge {
  id: string;
  slug: string;
  course_id: string;
  definition: unknown;
}

type Item = LearnerProgress["items"][number];

const NOTHING_HELD: LabGate = {
  hideTopics: false,
  partOneFiles: null,
  quickCheck: null,
  answerAfterPass: false,
};

const notFound = () =>
  new AppError(404, "CHALLENGE_NOT_FOUND", "Challenge not found.");
const phaseNotFound = () =>
  new AppError(
    404,
    "CHALLENGE_PHASE_NOT_FOUND",
    "This challenge has no later part with that name.",
  );
const pickLocked = () =>
  new AppError(
    409,
    CODES.pickLocked,
    "Your pick for this problem cannot be changed.",
  );
const refusal = (
  code: string,
  message: string,
  details: Record<string, unknown>,
) => new AppError(409, code, message, undefined, details);

/**
 * Who may open which lab of a challenge, and when. The order of the doors:
 * prerequisite, phase (the first one starts by itself), order, mock clock,
 * pattern pick. A lab already passed is past all of them.
 */
export function createChallengeGates(options: ChallengeGatesOptions) {
  const {
    database,
    courseService,
    activityCredit,
    clock = systemClock,
  } = options;
  const { managesCourse, requireLessonAccess } = createLessonAccess(options);
  const challengeSolves = createChallengeSolves();

  async function today(userId: string, db: DatabaseExecutor = database) {
    return localDate(clock.now(), await activityCredit.timeZone(db, userId));
  }

  async function findEnrolment(
    userId: string,
    challengeId: string,
    phaseKey: string,
  ): Promise<ChallengeEnrolment | null> {
    const rows = await repo.listEnrolments(database, userId, challengeId);
    const row = rows.find((entry) => entry.phase_key === phaseKey);
    return row ? { phaseKey, startedOn: row.started_on } : null;
  }

  /**
   * The one place a phase's start is written. Old passes may already finish
   * it, or an earlier phase that an import left complete: no pass event would
   * come for those, so they are recorded here.
   */
  async function insertStart(
    trx: DatabaseExecutor,
    userId: string,
    challengeId: string,
    definition: ChallengeDefinition,
    index: number,
    startedOn: string,
  ) {
    const row = await repo.insertEnrolment(trx, {
      userId,
      challengeId,
      phaseKey: definition.phases[index]!.key,
      startedOn,
      now: clock.now(),
    });
    for (const { key } of definition.phases.slice(0, index + 1))
      await challengeSolves.completeIfDone(trx, userId, challengeId, key);
    return row;
  }

  /** Starts a phase today; a second caller gets the first one's date. */
  async function enrol(
    userId: string,
    challengeId: string,
    definition: ChallengeDefinition,
    index = 0,
  ): Promise<ChallengeEnrolment> {
    const startedOn = await today(userId);
    const row = await database
      .transaction()
      .execute((trx) =>
        insertStart(trx, userId, challengeId, definition, index, startedOn),
      );
    return { phaseKey: row.phase_key, startedOn: row.started_on };
  }

  /* --------------------------------------------------------------- the doors */

  async function prerequisite(
    userId: string,
    { id }: Challenge,
    definition: ChallengeDefinition,
    progress: LearnerProgress,
  ) {
    const loaded = await loadPrerequisite(
      database,
      courseService,
      userId,
      { id, definition },
      progress,
    );
    return loaded?.state;
  }

  async function requirePrerequisite(
    userId: string,
    challenge: Challenge,
    definition: ChallengeDefinition,
    progress: LearnerProgress,
  ) {
    const state = await prerequisite(userId, challenge, definition, progress);
    if (!state || state.met) return;
    throw refusal(
      CODES.prerequisite,
      state.courseTitle && state.total > 0
        ? // The words the pages have for it too.
          `This opens after the ${state.days} Days or the quick check.`
        : "The course that comes first is not open right now, so this cannot open yet.",
      {
        ...state,
        slug: challenge.slug,
        challengeTitle: definition.title,
      } satisfies ChallengePrerequisiteDetails,
    );
  }

  /** Where the learner stands on the way into the phase at `index`. */
  async function unlockState(
    db: DatabaseExecutor,
    userId: string,
    challengeId: string,
    definition: ChallengeDefinition,
    index: number,
    progress: LearnerProgress,
  ) {
    const earlier = definition.phases.slice(0, index).map((phase) => phase.key);
    // A phase finished once stays finished when a later import adds labs to it.
    const finished = new Set(
      (await repo.listCompletions(db, userId, challengeId)).map(
        (row) => row.phase_key,
      ),
    );
    const earlierComplete = earlier.every(
      (key) => finished.has(key) || phaseDone(progress, key),
    );
    const found = [
      ...patternProgress(
        progress.finds,
        definition.patterns
          .filter((pattern) => earlier.includes(pattern.phaseKey))
          .map((pattern) => pattern.key),
        definition.settings.solvesToFind,
      ).values(),
    ].filter((pattern) => pattern.found).length;
    const needed = definition.phases[index]!.unlock?.minPatternsFound ?? 0;
    return {
      ...phaseUnlock({
        earlierComplete,
        foundInEarlier: found,
        minPatternsFound: needed,
      }),
      found,
      needed,
    };
  }

  async function phaseLocked(
    userId: string,
    challenge: Challenge,
    definition: ChallengeDefinition,
    index: number,
    progress: LearnerProgress,
  ) {
    const { missing, found, needed } = await unlockState(
      database,
      userId,
      challenge.id,
      definition,
      index,
      progress,
    );
    const { title } = definition.phases[index]!;
    const before = definition.phases[index - 1];
    return refusal(
      CODES.phaseLocked,
      missing.length > 0
        ? `This opens after Day ${before?.toDay}${needed > 0 ? ` and ${needed} ${needed === 1 ? "pattern" : "patterns"}` : ""}.`
        : `Start ${title} to open this problem.`,
      {
        slug: challenge.slug,
        challengeTitle: definition.title,
        phaseTitle: title,
        missing,
        found,
        needed,
      } satisfies ChallengePhaseLockedDetails,
    );
  }

  /**
   * The doors before the mock clock. Starts the first phase when the lab may
   * open, unless `starts` is false; a lab refused for its order starts nothing.
   */
  async function reach(
    userId: string,
    challenge: Challenge,
    definition: ChallengeDefinition,
    progress: LearnerProgress,
    item: Item,
    starts = true,
  ) {
    const first = definition.phases[0]!.key;
    const passed = progress.passed.has(item.assignment_id);
    if (passed) {
      // What was passed stays open; it only starts a challenge nobody started.
      if (
        starts &&
        progress.enrolments.length === 0 &&
        (await prerequisite(userId, challenge, definition, progress))?.met !==
          false
      )
        await enrol(userId, challenge.id, definition);
      return { passed };
    }
    await requirePrerequisite(userId, challenge, definition, progress);
    const started = progress.startedPhases.has(item.phase_key);
    if (!started && item.phase_key !== first) {
      throw await phaseLocked(
        userId,
        challenge,
        definition,
        definition.phases.findIndex((phase) => phase.key === item.phase_key),
        progress,
      );
    }
    const { waitingFor } = openStates(progress.items.map(ruleItem), {
      passed: progress.passed,
      unavailable: progress.unavailable,
      startedPhases: new Set([...progress.startedPhases, item.phase_key]),
    }).get(item.assignment_id)!;
    if (waitingFor !== null) {
      const { title } = progress.items.find(
        (other) => other.assignment_id === waitingFor,
      )!;
      throw refusal(CODES.itemLocked, `This opens when "${title}" passes.`, {
        slug: challenge.slug,
        challengeTitle: definition.title,
        waitingFor: { assignmentId: waitingFor, title },
      } satisfies ChallengeItemLockedDetails);
    }
    if (starts && !started) await enrol(userId, challenge.id, definition);
    return { passed };
  }

  async function requireClock(
    userId: string,
    challenge: Challenge,
    definition: ChallengeDefinition,
    progress: LearnerProgress,
    item: Item,
  ) {
    const entry = definition.dayPlan.find((day) => day.day === item.day);
    if (entry?.kind !== "mock") return;
    const clocks = await repo.listMockStarts(database, userId, challenge.id);
    if (clocks.some((row) => row.day === entry.day)) return;
    const minutes = entry.minutes!;
    throw refusal(
      CODES.mockStart,
      `Start the ${minutes}-minute mock to open this day's problems.`,
      {
        slug: challenge.slug,
        challengeTitle: definition.title,
        day: entry.day,
        minutes,
        // A Part 2 is the same problem, made fast.
        problems: progress.items.filter(
          (other) =>
            other.day === entry.day &&
            other.part_one_assignment_id === null &&
            !progress.unavailable.has(other.assignment_id),
        ).length,
      } satisfies ChallengeMockStartDetails,
    );
  }

  async function pickRequired(
    challenge: Challenge,
    definition: ChallengeDefinition,
    item: Item,
  ) {
    const version = await codingRepo.findVersion(database, item.version_id!);
    if (!version) throw CodingErrors.assignmentNotFound();
    const offered = item.pick_options as string[];
    return refusal(
      CODES.pickRequired,
      "Name the pattern and say why before this problem opens.",
      {
        slug: challenge.slug,
        challengeTitle: definition.title,
        day: item.day,
        title: item.title,
        statement: version.statement,
        // The file's order: the place of the right one gives nothing away.
        options: definition.patterns
          .filter((pattern) => offered.includes(pattern.key))
          .map(({ key, name }) => ({ key, name })),
      } satisfies ChallengePickRequiredDetails,
    );
  }

  /** The newest passing Part 1 code, cut to what this lab lets them edit. */
  async function partOneFiles(
    userId: string,
    partOneId: string,
    versionId: string,
  ) {
    const code = await codingRepo.findPassingCode(database, userId, partOneId);
    const version = code && (await codingRepo.findVersion(database, versionId));
    if (!code || !version) return null;
    const editable = new Set(
      readContent(version)
        .starterFiles.filter((file) => !file.hidden && !file.readOnly)
        .map((file) => file.path),
    );
    const files = readFiles(code.files)
      .filter((file) => editable.has(file.path))
      .map(({ path, content }) => ({ path, content }));
    return files.length > 0 ? files : null;
  }

  /**
   * Call after lesson access, before anything about the lab is given or kept.
   * Throws the door that is shut. `starts: false` is for reads the learner did
   * not ask for: they start no challenge.
   *
   * shortcut: reads the whole challenge and the learner's state on it each
   * time, draft saves too; narrow it if challenge autosaves show up as load.
   */
  async function openLab(
    actor: CodingActor,
    assignmentId: string,
    { isManager, starts = true }: { isManager: boolean; starts?: boolean },
  ): Promise<LabGate> {
    if (isManager) return NOTHING_HELD;
    const row = await repo.findChallengeOfAssignment(database, assignmentId);
    if (!row) {
      // A lab of the course before the challenge may be in a quick check.
      const check = await repo.findRunningCheck(
        database,
        actor.id,
        assignmentId,
      );
      return {
        ...NOTHING_HELD,
        // Without the course in the file there is no page to finish it on.
        quickCheck:
          check && readDefinition(check).prerequisite
            ? { slug: check.slug, title: readDefinition(check).title }
            : null,
      };
    }
    if (row.status !== "published") return NOTHING_HELD;
    const definition = readDefinition(row);
    const progress = await loadLearnerProgress(database, row.id, actor.id);
    const item = progress.items.find(
      (entry) => entry.assignment_id === assignmentId,
    );
    // Gone when an import landed between the two reads.
    if (!item) throw CodingErrors.assignmentNotFound();
    const { passed } = await reach(
      actor.id,
      row,
      definition,
      progress,
      item,
      starts,
    );
    if (!passed) {
      await requireClock(actor.id, row, definition, progress, item);
      // A Part 2 never asks: its Part 1 already did.
      if (
        item.hide_pattern &&
        item.part_one_assignment_id === null &&
        !progress.picks.some((pick) => pick.assignment_id === assignmentId)
      )
        throw await pickRequired(row, definition, item);
    }
    const kind = definition.dayPlan.find((day) => day.day === item.day)?.kind;
    return {
      quickCheck: null,
      answerAfterPass: kind === "mock" || kind === "final",
      hideTopics: patternSecret(progress, item),
      partOneFiles: item.part_one_assignment_id
        ? await partOneFiles(
            actor.id,
            item.part_one_assignment_id,
            item.version_id!,
          )
        : null,
    };
  }

  /** For lists: which of these labs may not show their topics to this learner. */
  async function hiddenTopics(
    actor: CodingActor,
    assignmentIds: readonly string[],
  ): Promise<Set<string>> {
    const rows = await codingRepo.listHiddenTopicAssignments(
      database,
      actor.id,
      assignmentIds,
    );
    return new Set(rows.map((row) => row.assignment_id));
  }

  /* ------------------------------------------------------- learner's actions */

  /** Drafts are the staff's own: not found for anyone else. */
  async function requireChallenge(actor: CodingActor, slug: string) {
    const challenge = await repo.findChallengeBySlug(database, slug);
    const course =
      challenge && (await courseService.findCourseById(challenge.course_id));
    if (!challenge || !course || course.deleted_at) throw notFound();
    const isManager = await managesCourse(actor, course);
    if (challenge.status !== "published" && !isManager) throw notFound();
    return { challenge, definition: readDefinition(challenge), isManager };
  }

  /** Who may start a phase: whoever may open the lesson of its first lab. */
  async function requirePhaseAccess(
    actor: CodingActor,
    challenge: Challenge,
    phaseKey: string,
  ) {
    const items = await repo.listItemsWithLabs(database, challenge.id);
    const gone = unavailableItems(items);
    const first = items.find(
      (item) =>
        item.phase_key === phaseKey &&
        !item.is_check &&
        !gone.has(item.assignment_id),
    );
    if (!first) throw notFound();
    await requireLessonAccess(actor, {
      course_id: challenge.course_id,
      lesson_id: first.lesson_id,
    });
  }

  async function start(
    actor: CodingActor,
    slug: string,
  ): Promise<ChallengeEnrolment> {
    const { challenge, definition, isManager } = await requireChallenge(
      actor,
      slug,
    );
    const phaseKey = definition.phases[0]!.key;
    await requirePhaseAccess(actor, challenge, phaseKey);
    const existing = await findEnrolment(actor.id, challenge.id, phaseKey);
    if (existing) return existing;
    if (!isManager)
      await requirePrerequisite(
        actor.id,
        challenge,
        definition,
        await loadLearnerProgress(database, challenge.id, actor.id),
      );
    return await enrol(actor.id, challenge.id, definition);
  }

  /** Committing to a later phase. */
  async function startPhase(
    actor: CodingActor,
    slug: string,
    phaseKey: string,
  ): Promise<ChallengeEnrolment> {
    const { challenge, definition, isManager } = await requireChallenge(
      actor,
      slug,
    );
    const index = definition.phases.findIndex(
      (phase) => phase.key === phaseKey,
    );
    if (index < 1) throw phaseNotFound();
    await requirePhaseAccess(actor, challenge, phaseKey);
    const existing = await findEnrolment(actor.id, challenge.id, phaseKey);
    if (existing) return existing;
    if (!isManager) {
      const progress = await loadLearnerProgress(
        database,
        challenge.id,
        actor.id,
      );
      const { canStart } = await unlockState(
        database,
        actor.id,
        challenge.id,
        definition,
        index,
        progress,
      );
      if (!canStart)
        throw await phaseLocked(
          actor.id,
          challenge,
          definition,
          index,
          progress,
        );
    }
    return await enrol(actor.id, challenge.id, definition, index);
  }

  /** Starts a mock day's clock. It starts once. */
  async function startMock(
    actor: CodingActor,
    slug: string,
    day: number,
  ): Promise<ChallengeMockStart> {
    const { challenge, definition, isManager } = await requireChallenge(
      actor,
      slug,
    );
    const entry = definition.dayPlan.find((planned) => planned.day === day);
    if (entry?.kind !== "mock")
      throw new AppError(
        404,
        "CHALLENGE_MOCK_NOT_FOUND",
        "This day is not a mock day.",
      );
    await requireLessonAccess(actor, {
      course_id: challenge.course_id,
      lesson_id: entry.lessonId,
    });
    const present = (row: { started_at: Date; ends_at: Date }) => ({
      startedAt: row.started_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
    });
    const running = (
      await repo.listMockStarts(database, actor.id, challenge.id)
    ).find((row) => row.day === day);
    if (running) return present(running);
    if (!isManager) {
      const progress = await loadLearnerProgress(
        database,
        challenge.id,
        actor.id,
      );
      // Also for a problem passed before, which skips the doors.
      await requirePrerequisite(actor.id, challenge, definition, progress);
      // The clock needs the day's first problem open or passed.
      const first = progress.items.find(
        (item) =>
          item.day === day && !progress.unavailable.has(item.assignment_id),
      );
      if (!first) throw notFound();
      await reach(actor.id, challenge, definition, progress, first);
      // A passed problem skips the doors, but its later phase must be started.
      const index = definition.phases.findIndex(
        (phase) => phase.key === first.phase_key,
      );
      if (index > 0 && !progress.startedPhases.has(first.phase_key))
        throw await phaseLocked(
          actor.id,
          challenge,
          definition,
          index,
          progress,
        );
    }
    const startedAt = clock.now();
    return present(
      await repo.insertMockStart(database, {
        userId: actor.id,
        challengeId: challenge.id,
        day,
        startedAt,
        endsAt: new Date(startedAt.getTime() + entry.minutes! * 60_000),
      }),
    );
  }

  /** The pattern the learner names; whether it is right stays unsaid. */
  async function lockPick(
    actor: CodingActor,
    assignmentId: string,
    body: PatternPickRequest,
  ): Promise<PatternPickResponse> {
    const assignment = await codingRepo.findAssignment(database, assignmentId);
    const row =
      assignment &&
      (await repo.findChallengeOfAssignment(database, assignmentId));
    if (!assignment || !row) throw notFound();
    const { isManager } = await requireLessonAccess(actor, assignment);
    if (row.status !== "published" && !isManager) throw notFound();
    if (!row.hide_pattern || row.part_one_assignment_id !== null)
      throw new AppError(
        400,
        "CHALLENGE_PICK_NOT_NEEDED",
        "This problem shows its pattern.",
      );
    const progress = await loadLearnerProgress(database, row.id, actor.id);
    if (
      progress.passed.has(assignmentId) ||
      progress.picks.some((pick) => pick.assignment_id === assignmentId)
    )
      throw pickLocked();
    if (!isManager) {
      const definition = readDefinition(row);
      const item = progress.items.find(
        (entry) => entry.assignment_id === assignmentId,
      );
      if (!item) throw CodingErrors.assignmentNotFound();
      await reach(actor.id, row, definition, progress, item);
      await requireClock(actor.id, row, definition, progress, item);
    }
    // After the doors: a locked lab must not tell which keys it offers.
    if (!(row.pick_options as string[]).includes(body.patternKey))
      throw new AppError(
        400,
        "CHALLENGE_PICK_UNKNOWN",
        "Choose one of the patterns offered.",
      );
    const lockedAt = clock.now();
    const first = await repo.insertPick(database, {
      user_id: actor.id,
      assignment_id: assignmentId,
      challenge_id: row.id,
      picked_key: body.patternKey,
      right_key: row.pattern_key,
      correct: body.patternKey === row.pattern_key,
      reason: body.reason,
      locked_at: lockedAt,
      found_at: null,
    });
    if (!first) throw pickLocked();
    return { lockedAt: lockedAt.toISOString(), correct: null };
  }

  /* --------------------------------------------------- coding buddies' hooks */

  async function phaseOf(
    db: DatabaseExecutor,
    challengeId: string,
    phaseKey: string | undefined,
  ) {
    const challenge = await repo.findChallengeById(db, challengeId);
    if (!challenge) throw notFound();
    const definition = readDefinition(challenge);
    const index =
      phaseKey === undefined
        ? 0
        : definition.phases.findIndex((phase) => phase.key === phaseKey);
    const phase = definition.phases[index];
    if (!phase) throw phaseNotFound();
    return { definition, phase, index };
  }

  /**
   * A start on a chosen date (a buddies run), in the caller's transaction.
   * A learner already counting days keeps their own start. The prerequisite
   * is not asked: they have until the start to finish it.
   */
  async function planStart(
    trx: DatabaseExecutor,
    userId: string,
    challengeId: string,
    startsOn: string,
    phaseKey?: string,
  ): Promise<PlanStartResult> {
    const { definition, phase, index } = await phaseOf(
      trx,
      challengeId,
      phaseKey,
    );
    const existing = await repo.lockEnrolment(
      trx,
      userId,
      challengeId,
      phase.key,
    );
    const progress = await loadLearnerProgress(trx, challengeId, userId);
    if (!existing) {
      if (
        index > 0 &&
        !(
          await unlockState(
            trx,
            userId,
            challengeId,
            definition,
            index,
            progress,
          )
        ).canStart
      )
        return { ok: false, reason: "phase_locked" };
      await insertStart(trx, userId, challengeId, definition, index, startsOn);
    } else if (existing.started_on <= (await today(userId, trx))) {
      if (doneDays(progress, phase.key).size > 0)
        return { ok: false, reason: "already_counting" };
    }
    // Also after an insert: a first open may have made the row just now.
    await repo.moveStart(trx, userId, challengeId, phase.key, startsOn);
    return { ok: true };
  }

  /** Leaving a run before it starts: nothing solved is lost. */
  async function cancelPlannedStart(
    trx: DatabaseExecutor,
    userId: string,
    challengeId: string,
    phaseKey?: string,
  ): Promise<void> {
    const { phase } = await phaseOf(trx, challengeId, phaseKey);
    if (!(await repo.lockEnrolment(trx, userId, challengeId, phase.key)))
      return;
    const items = await repo.listItemsWithLabs(trx, challengeId);
    const inPhase = new Set(
      items
        .filter((item) => item.phase_key === phase.key)
        .map((item) => item.assignment_id),
    );
    const solves = await repo.listSolves(trx, userId, challengeId);
    if (solves.some((solve) => inPhase.has(solve.assignment_id)))
      await repo.moveStart(
        trx,
        userId,
        challengeId,
        phase.key,
        await today(userId, trx),
      );
    else await repo.deleteEnrolment(trx, userId, challengeId, phase.key);
  }

  return {
    requireChallenge,
    openLab,
    hiddenTopics,
    start,
    startPhase,
    startMock,
    lockPick,
    planStart,
    cancelPlannedStart,
  };
}

export type ChallengeGates = ReturnType<typeof createChallengeGates>;
