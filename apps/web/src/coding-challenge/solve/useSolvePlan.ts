import { useState } from "react";
import type {
  ChallengeBasicsResponse,
  ChallengeItemView,
  ChallengeMeResponse,
  ChallengeQuickCheckResponse,
} from "@veolms/contracts";
import {
  useChallengeBasics,
  useChallengeMe,
  useQuickCheck,
} from "../../services/coding-challenge";
import {
  basicsLessons,
  dayProblems,
  lessonDay,
  type BasicsLesson,
  type RowState,
} from "../home/challengeModel";
import {
  canOpen,
  challengePath,
  isPassed,
  solvePath,
  viewPath,
} from "../shared/challenge";

export type BasicsQuestion = BasicsLesson["questions"][number];

export interface SolveStep {
  title: string;
  to: string;
}
/** Where a question stands among those solved with it. */
export interface SolvePlan {
  kind: "day" | "basics" | "check";
  /** "Day 11, problem 2 of 4": a phone leaves the middle word out. */
  label: { place: string; noun: string; count: string };
  states: RowState[];
  previous: SolveStep | null;
  following: SolveStep | null;
  /** What is still to solve; null once this was the last one. */
  next: SolveStep | null;
  /** "Day 11 is done." once everything in it is. */
  done: string | null;
  back: { to: string; words: string };
  /** Its row in the list of problems. */
  rowId: string;
}

interface Row {
  id: string;
  title: string;
  state: RowState;
  open: boolean;
}

/** The first one left after this one, then from the start. */
function leftOver(rows: Row[], id: string) {
  const at = rows.findIndex((row) => row.id === id);
  return (
    [...rows.slice(at + 1), ...rows.slice(0, Math.max(0, at))].find(
      (row) => row.open && row.state !== "done" && row.state !== "checking",
    ) ?? null
  );
}

function around(
  rows: Row[],
  id: string,
  solved: boolean,
  step: (row: Row) => SolveStep,
) {
  const at = rows.findIndex((row) => row.id === id);
  const next = leftOver(rows, id);
  const other = (row: Row | undefined) => (row?.open ? step(row) : null);
  return {
    states: rows.map((row): RowState =>
      row.id !== id ? row.state : solved ? "done" : "now",
    ),
    previous: other(rows[at - 1]),
    following: other(rows[at + 1]),
    next: next && step(next),
  };
}

function dayPlan(
  me: ChallengeMeResponse,
  item: ChallengeItemView,
  solved: boolean,
): SolvePlan {
  const problems = dayProblems(me, item.day);
  // "Make it fast" is worked on in its first part's place.
  const id = item.partOneAssignmentId ?? item.assignmentId;
  const at = problems.findIndex((one) => one.assignmentId === id);
  const rows = problems.map((one): Row => ({
    id: one.assignmentId,
    title: one.title,
    state: isPassed(one)
      ? one.state === "passed"
        ? "done"
        : "checking"
      : canOpen(one)
        ? "open"
        : "locked",
    // This pass opens what waited for it; the answer is on its way.
    open:
      canOpen(one) ||
      (solved && one.waitingFor?.assignmentId === item.assignmentId),
  }));
  const steps = around(rows, id, solved, (row) => ({
    title: row.title,
    to: solvePath(me.courseSlug, row.id),
  }));
  const done = rows.every(
    (row) => row.state === "done" || (solved && row.id === id),
  );
  return {
    kind: "day",
    label: item.partOneAssignmentId
      ? { place: `Day ${item.day},`, noun: "", count: "part 2" }
      : {
          place: `Day ${item.day},`,
          noun: "problem",
          count: `${at + 1} of ${rows.length}`,
        },
    ...steps,
    done: done ? `Day ${item.day} is done.` : null,
    back: { to: challengePath(me.slug), words: "Back to home" },
    rowId: item.assignmentId,
  };
}

function basicsPlan(
  slug: string,
  basics: ChallengeBasicsResponse,
  lesson: BasicsLesson,
  question: BasicsQuestion,
  solved: boolean,
): SolvePlan | null {
  if (!basics.course) return null;
  const courseSlug = basics.course.slug;
  const day = lessonDay(lesson, basicsLessons(basics));
  const id = question.assignmentId;
  const rowsOf = (questions: BasicsQuestion[]) =>
    questions.map((one): Row => ({
      id: one.assignmentId,
      title: one.title,
      state: one.passed ? "done" : "open",
      open: true,
    }));
  const step = (row: Row) => ({
    title: row.title,
    to: solvePath(courseSlug, row.id, slug),
  });
  const all = rowsOf(lesson.questions);
  const own = rowsOf(
    lesson.questions.filter((one) => one.homework === question.homework),
  );
  const next = leftOver(all, id);
  const left = all.some((row) => row.state !== "done" && row.id !== id);
  return {
    kind: "basics",
    label: {
      place: `${day},`,
      noun: question.homework ? "homework" : "class question",
      count: `${own.findIndex((row) => row.id === id) + 1} of ${own.length}`,
    },
    ...around(all, id, solved, step),
    states: around(own, id, solved, step).states,
    next: next && step(next),
    done: solved && !left ? `${day} is done.` : null,
    back: {
      to: viewPath(slug, "video", lesson.lessonId),
      words: `Back to ${day}`,
    },
    rowId: lesson.lessonId,
  };
}

function checkPlan(
  slug: string,
  courseSlug: string,
  running: NonNullable<ChallengeQuickCheckResponse["running"]>,
  id: string,
  solved: boolean,
  rowId: string,
): SolvePlan {
  const rows = running.questions.map((one): Row => ({
    id: one.assignmentId,
    title: one.title,
    state:
      one.state === "passed"
        ? "done"
        : one.state === "pending_check"
          ? "checking"
          : "open",
    open: true,
  }));
  return {
    kind: "check",
    label: {
      place: "Quick check,",
      noun: "question",
      count: `${rows.findIndex((row) => row.id === id) + 1} of ${rows.length}`,
    },
    ...around(rows, id, solved, (row) => ({
      title: row.title,
      to: solvePath(courseSlug, row.id, slug),
    })),
    done: null,
    back: {
      to: viewPath(slug, "quick-check"),
      words: "Back to the quick check",
    },
    rowId,
  };
}

/** A question of the course before Day 1, with its video's day. */
export function findQuestion(
  basics: ChallengeBasicsResponse | undefined,
  assignmentId: string,
) {
  for (const lesson of basicsLessons(basics)) {
    const question = lesson.questions.find(
      (one) => one.assignmentId === assignmentId,
    );
    if (question) return { lesson, question };
  }
  return null;
}

/** What the solving screen knows of the challenge around one question. */
export function useSolvePlan({
  slug,
  assignmentId,
  item,
  inCheck,
  solved,
}: {
  slug: string;
  assignmentId: string;
  /** Set for a problem of the challenge itself. */
  item: ChallengeItemView | null;
  inCheck: boolean;
  solved: boolean;
}) {
  const me = useChallengeMe(slug).data;
  const basics = useChallengeBasics(slug, {
    enabled: Boolean(me?.prerequisite) || !item,
  }).data;
  const check = useQuickCheck(slug, { enabled: inCheck }).data;
  const found = item ? null : findQuestion(basics, assignmentId);
  // The last pass ends the check: it stays the way on from this question.
  const [lastCheck, setLastCheck] =
    useState<ChallengeQuickCheckResponse["running"]>(null);
  const now = (inCheck && check?.running) || null;
  if (now && now !== lastCheck) setLastCheck(now);

  let plan: SolvePlan | null = null;
  if (item) plan = me ? dayPlan(me, item, solved) : null;
  else if (basics?.course && found) {
    const running = now ?? lastCheck;
    plan = running?.questions.some((one) => one.assignmentId === assignmentId)
      ? checkPlan(
          slug,
          basics.course.slug,
          running,
          assignmentId,
          solved,
          found.lesson.lessonId,
        )
      : basicsPlan(slug, basics, found.lesson, found.question, solved);
  }
  return { me, basics, found, plan };
}
