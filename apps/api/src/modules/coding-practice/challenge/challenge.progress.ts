import type {
  ChallengeDefinition,
  ChallengePrerequisiteState,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import type { CourseService } from "../../courses/course/course.service.ts";
import * as repo from "./challenge.repository.ts";
import {
  daysDone,
  phaseComplete,
  prerequisiteNeeded,
} from "./challenge.rules.ts";

type ItemWithLab = Awaited<ReturnType<typeof repo.listItemsWithLabs>>[number];

/** The stored file; it was checked by `challengeDefinitionSchema` on import. */
export const readDefinition = (row: { definition: unknown }) =>
  row.definition as ChallengeDefinition;

/** Whether our server checks a lab, by running its passes again. */
export const isServerGraded = (lab: Pick<ItemWithLab, "kind" | "has_tests">) =>
  (lab.kind === "function" || lab.kind === "node") && lab.has_tests;

/** The shape the rules take. */
export const ruleItem = (item: ItemWithLab) => ({
  assignmentId: item.assignment_id,
  phaseKey: item.phase_key,
  isCheck: item.is_check,
  day: item.day,
  position: item.position,
  partOneAssignmentId: item.part_one_assignment_id,
});

/**
 * How far one learner is in a challenge. The gates, the solves and the pages
 * all read it here, so they cannot disagree on what "passed" means:
 *
 * - `passed` opens the next problem: a pass, or one our server is still
 *   checking, so a slow checker never holds a learner back.
 * - `confirmed` counts for finishing a day or a phase: our server ran it, or
 *   it is a lab our server never grades.
 */
export async function loadLearnerProgress(
  db: DatabaseExecutor,
  challengeId: string,
  userId: string,
) {
  const [items, stateRows, enrolments, picks] = [
    await repo.listItemsWithLabs(db, challengeId),
    await repo.listItemStates(db, userId, challengeId),
    await repo.listEnrolments(db, userId, challengeId),
    await repo.listPicks(db, userId, challengeId),
  ];
  const states = new Map(stateRows.map((row) => [row.assignmentId, row]));
  const passed = new Set<string>();
  const confirmed = new Set<string>();
  for (const item of items) {
    const id = item.assignment_id;
    const state = states.get(id);
    if (state?.firstPassedAt || state?.pendingPass) passed.add(id);
    if (state?.serverPassed || (state?.firstPassedAt && !isServerGraded(item)))
      confirmed.add(id);
  }
  return {
    items,
    states,
    enrolments,
    startedPhases: new Set(enrolments.map((row) => row.phase_key)),
    picks,
    finds: picks
      .filter((pick) => pick.found_at !== null)
      .map((pick) => ({ rightKey: pick.right_key })),
    passed,
    confirmed,
    unavailable: unavailableItems(items),
  };
}

export type LearnerProgress = Awaited<ReturnType<typeof loadLearnerProgress>>;

/** Labs a learner cannot open now: not published, deleted, or their lesson is not. */
export const unavailableItems = (items: readonly ItemWithLab[]) =>
  new Set(
    items
      .filter(
        (item) =>
          item.version_id === null || item.deleted || !item.lesson_published,
      )
      .map((item) => item.assignment_id),
  );

/*
 * What never blocks is never required: a lab the learner cannot open is left
 * out of finishing a phase or a day.
 */

/** A phase with nothing left to open is not complete. */
export function phaseDone(progress: LearnerProgress, phaseKey: string) {
  const needed = progress.items.filter(
    (item) =>
      item.phase_key === phaseKey &&
      !item.is_check &&
      !progress.unavailable.has(item.assignment_id),
  );
  return (
    needed.length > 0 && phaseComplete(needed.map(ruleItem), progress.confirmed)
  );
}

/** The path days whose labs all have a confirmed pass. */
export function doneDays(progress: LearnerProgress, phaseKey?: string) {
  return daysDone(
    progress.items.flatMap((item) =>
      item.day === null ||
      (phaseKey !== undefined && item.phase_key !== phaseKey) ||
      progress.unavailable.has(item.assignment_id)
        ? []
        : [{ ...ruleItem(item), day: item.day }],
    ),
    progress.confirmed,
  );
}

/*
 * A Part 2 is the same problem as its Part 1: what hides the one hides the
 * other, and a pass on either tells the learner the pattern.
 */

/** Whether the item is one whose pattern the learner has to work out. */
export const hidesPattern = (
  progress: Pick<LearnerProgress, "items">,
  item: ItemWithLab,
) =>
  item.hide_pattern ||
  progress.items.some(
    (other) =>
      other.assignment_id === item.part_one_assignment_id && other.hide_pattern,
  );

/** Whether this learner may not be told the item's pattern yet. */
export const patternSecret = (
  progress: Pick<LearnerProgress, "items" | "states">,
  item: ItemWithLab,
) =>
  hidesPattern(progress, item) &&
  ![item.assignment_id, item.part_one_assignment_id].some(
    (id) => id !== null && progress.states.get(id)?.firstPassedAt,
  );

/**
 * The course before Day 1, for one learner; null when there is none or it is
 * gone. It guards Day 1 only: someone already solving the challenge stays in
 * when staff add labs to that course.
 */
export async function loadPrerequisite(
  db: DatabaseExecutor,
  courseService: Pick<CourseService, "findCourseById" | "getCourseContent">,
  userId: string,
  definition: ChallengeDefinition,
  progress: Pick<LearnerProgress, "startedPhases" | "passed">,
): Promise<ChallengePrerequisiteState | null> {
  const wanted = definition.prerequisite;
  const course =
    wanted && (await courseService.findCourseById(wanted.courseId));
  if (!course || course.deleted_at) return null;
  const { lessons } = await courseService.getCourseContent(course);
  const { passed, total } = await repo.countCoursePasses(
    db,
    userId,
    course.id,
    lessons.filter((lesson) => lesson.is_published).map((lesson) => lesson.id),
  );
  const needed = prerequisiteNeeded(total, wanted.minPassedPercent);
  return {
    courseId: course.id,
    courseTitle: course.title,
    courseSlug: course.slug,
    passed,
    total,
    needed,
    met:
      passed >= needed ||
      (progress.startedPhases.size > 0 && progress.passed.size > 0),
  };
}
