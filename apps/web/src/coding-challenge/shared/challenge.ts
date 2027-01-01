import type { ChallengeItemView, ChallengeMeResponse } from "@veolms/contracts";
import {
  practicePath,
  type PracticeReturn,
} from "../../coding-practice/lab/practicePaths";

export type ChallengePart = ChallengeMeResponse["parts"][number];

export const challengePath = (slug: string, page?: "about" | "patterns") =>
  `/challenge/${encodeURIComponent(slug)}${page ? `/${page}` : ""}`;

/** Names the challenge a question of the first course was opened from. */
export const CHALLENGE_PARAM = "challenge";

/** A question's lab. `slug`: for one of the course before Day 1. */
export const solvePath = (
  courseSlug: string,
  assignmentId: string,
  slug?: string,
) =>
  `${practicePath(courseSlug, assignmentId)}${slug ? `?${CHALLENGE_PARAM}=${encodeURIComponent(slug)}` : ""}`;

/** The same, with the way back to the page it was opened from. */
export const problemLink = (
  courseSlug: string,
  assignmentId: string,
  from: string,
  slug?: string,
) => ({
  to: solvePath(courseSlug, assignmentId, slug),
  state: { practiceFrom: from } satisfies PracticeReturn,
});

export const canOpen = ({ state }: Pick<ChallengeItemView, "state">) =>
  state !== "locked" && state !== "unavailable";

/** Passed as the learner sees it, whether or not our server has confirmed. */
export const isPassed = ({ state }: ChallengeItemView) =>
  state === "passed" || state === "pending_check" || state === "needs_check";

/** The phases the learner is in; the first before any is started. */
export function shownPhases({ phases }: ChallengeMeResponse) {
  const started = phases.filter((phase) => phase.started);
  return started.length > 0 ? started : phases.slice(0, 1);
}

/** Every problem of the phases the learner is in. */
export function shownItems(me: ChallengeMeResponse) {
  const keys = new Set(shownPhases(me).map((phase) => phase.key));
  return [
    ...me.parts
      .filter((part) => keys.has(part.phaseKey))
      .flatMap((part) => part.stages.flatMap((stage) => stage.items)),
    ...me.dayPlan
      .filter((day) => keys.has(day.phaseKey))
      .flatMap((day) => day.otherItems),
  ];
}

export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

export const tries = (count: number) =>
  count === 1 ? "1 try" : `${count} tries`;

/** "2 tries", then "1 more try": what is still missing. */
export const triesLeft = (needed: number, made: number) => {
  const left = needed - made;
  return made > 0
    ? `${left} more ${left === 1 ? "try" : "tries"}`
    : tries(left);
};

/** What the middle of the home shows instead of the Climb, by address. */
export type ChallengeView = "problem" | "video" | "pattern" | "quick-check";
export const viewPath = (slug: string, view: ChallengeView, id?: string) =>
  `${challengePath(slug)}/${view}${id ? `/${encodeURIComponent(id)}` : ""}`;
