import type { Generated } from "kysely";
export type QuizStatus = "draft" | "published" | "archived";
export type QuizAttemptStatus =
  "in_progress" | "submitted" | "graded" | "expired";
export type QuizQuestionType =
  "single_choice" | "multiple_choice" | "true_false" | "short_answer";
export type QuizQuestionCategory = "core" | "important" | "optional";
export interface QuizTable {
  id: string;
  academy_id: string;
  creator_id: string;
  title: string;
  description: string | null;
  status: QuizStatus;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}
export interface QuizVersionTable {
  id: string;
  quiz_id: string;
  version_number: number;
  instructions: string | null;
  created_at: Generated<Date>;
  published_at: Date | null;
}
export interface QuizQuestionTable {
  id: string;
  quiz_version_id: string;
  question_type: QuizQuestionType;
  prompt: string;
  points: number;
  position: number;
  configuration: unknown;
  explanation: string | null;
  /** 1 to 5 stars, or null when not rated. */
  importance: number | null;
  /** "core", "important" or "optional"; null when not set. */
  category: QuizQuestionCategory | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}
export interface QuizQuestionOptionTable {
  id: string;
  question_id: string;
  option_text: string;
  is_correct: boolean;
  /** A one-line reason shown on a graded result; null when none. */
  feedback: string | null;
  weight: number;
  position: number;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export type QuizPricingType = "free" | "paid";
export type QuizAccessGrantStatus =
  "active" | "revoked" | "expired" | "suspended";
export type QuizAccessGrantSource = "purchase" | "admin_grant";

export interface QuizAssignmentTable {
  id: string;
  quiz_id: string;
  quiz_version_id: string;
  course_id: string;
  lesson_id: string;
  required: boolean;
  pass_percentage: number;
  max_attempts: number;
  time_limit_seconds: number | null;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  feedback_mode: "after_submit" | "after_attempt" | "never";
  available_from: Date | null;
  available_until: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Set when the quiz was taken off the lesson; attempts are kept. */
  deleted_at: Date | null;
}

/**
 * One quiz price per course, shared by every quiz attached to it. No row
 * means the course's quizzes are free.
 */
export interface CourseQuizPricingTable {
  id: string;
  course_id: string;
  pricing_type: Generated<QuizPricingType>;
  price: Generated<number>;
  currency: Generated<string>;
  sale_price: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One grant per (user, course); unlocks every quiz in that course. */
export interface CourseQuizAccessGrantTable {
  id: string;
  user_id: string;
  course_id: string;
  order_id: string | null;
  status: Generated<QuizAccessGrantStatus>;
  source: Generated<QuizAccessGrantSource>;
  valid_from: Generated<Date>;
  valid_until: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface QuizAttemptTable {
  id: string;
  assignment_id: string;
  quiz_version_id: string;
  user_id: string;
  attempt_number: number;
  status: QuizAttemptStatus;
  started_at: Generated<Date>;
  expires_at: Date | null;
  submitted_at: Date | null;
  score_obtained: number | null;
  max_score: number | null;
  score_percentage: number | null;
  is_passed: boolean | null;
  /** The pass mark `is_passed` was judged by; null before it is graded. */
  pass_percentage: number | null;
  /** Written-answer scoring: tries so far, when to try next, who holds it. */
  grading_tries: Generated<number>;
  grading_next_at: Date | null;
  grading_lease_until: Date | null;
  /** When it started waiting for the AI (not the deadline it closed at). */
  grading_since: Date | null;
  /** The earlier try whose answers this one opened filled in, if any. */
  prefilled_from_attempt_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
/** How an answer got its score: answer key, the old written rule, or AI. */
export type QuizGradeSource = "key" | "rule" | "ai";
export interface QuizAttemptAnswerTable {
  id: string;
  attempt_id: string;
  question_id: string;
  response_value: unknown;
  is_correct: boolean | null;
  points_awarded: number | null;
  grade_source: QuizGradeSource | null;
  /** A written answer's AI score: 0, 25, 50, 75 or 100. */
  ai_score: number | null;
  ai_confidence: number | null;
  ai_feedback: string | null;
  /** The AI stayed unsure after its re-check. */
  ai_unsure: Generated<boolean>;
  graded_at: Date | null;
  time_spent_seconds: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
