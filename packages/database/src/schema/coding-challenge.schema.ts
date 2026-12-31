import type { Generated } from "kysely";
import type { CodingDifficulty } from "./coding-practice.schema.ts";
import type { Json } from "./json.schema.ts";

export type ChallengeProblemType = "core" | "real_world" | "interview";

export interface CodingChallengeTable {
  id: string;
  course_id: string;
  slug: string;
  status: Generated<"draft" | "published">;
  /** The imported file, checked by `challengeDefinitionSchema`. */
  definition: Json;
  published_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Which lab is which item of the challenge; rebuilt on every import. */
export interface CodingChallengeItemTable {
  assignment_id: string;
  challenge_id: string;
  phase_key: string;
  /** A pattern check: extra, in no day, holds nothing back. */
  is_check: Generated<boolean>;
  day: number | null;
  position: number;
  pattern_key: string;
  part_key: string | null;
  stage: number | null;
  problem_type: ChallengeProblemType;
  hide_pattern: boolean;
  pick_options: Json;
  part_one_assignment_id: string | null;
}

export interface CodingChallengeEnrolmentTable {
  user_id: string;
  challenge_id: string;
  phase_key: string;
  /** The learner's own date for the phase's first day (YYYY-MM-DD). */
  started_on: string;
  created_at: Generated<Date>;
}

export interface CodingChallengeCompletionTable {
  user_id: string;
  challenge_id: string;
  phase_key: string;
  completed_at: Date;
}

export interface CodingChallengeMockStartTable {
  user_id: string;
  challenge_id: string;
  day: number;
  started_at: Date;
  ends_at: Date;
}

/**
 * A learner's first pass of a problem that our server confirmed after they
 * started. Facts only: the ranking reads these and pays by its own rules.
 */
export interface CodingChallengeSolveTable {
  user_id: string;
  assignment_id: string;
  challenge_id: string;
  submission_id: string;
  /** Of the problem, or of its Part 1 when `optimised`. */
  difficulty: CodingDifficulty;
  problem_type: ChallengeProblemType;
  /** A "make it fast" part. */
  optimised: boolean;
  zero_reason: "solution_opened" | "not_server_graded" | "over_time" | null;
  /** When our server received the passing submission. */
  earned_at: Date;
  created_at: Generated<Date>;
}

/** The pattern a learner named before a hidden problem opened. */
export interface CodingChallengePickTable {
  user_id: string;
  assignment_id: string;
  challenge_id: string;
  picked_key: string;
  /** The pattern it was judged against, whatever a later import says. */
  right_key: string;
  correct: boolean;
  reason: string;
  locked_at: Date;
  found_at: Date | null;
}

/** One question of a quick check, as it was drawn. */
export interface CodingQuickCheckQuestion {
  groupKey: string;
  assignmentId: string;
}

/** A learner's try at the check that opens Day 1. One runs at a time. */
export interface CodingQuickCheckTable {
  id: string;
  user_id: string;
  challenge_id: string;
  questions: Json;
  started_at: Date;
  finished_at: Date | null;
  /** Their time zone when they ended it; null when the last pass did. */
  finished_zone: string | null;
  passed: Generated<boolean>;
}
