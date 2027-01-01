import { AppError } from "../../../lib/errors.ts";
import { createLessonAccess } from "../learner/lesson-access.ts";
import * as codingRepo from "../shared/coding.repository.ts";
import { CodingErrors, type CodingActor } from "../shared/coding.types.ts";
import {
  createChallengeGates,
  type ChallengeGatesOptions,
} from "./challenge-gates.service.ts";

/** What a learner may see of the posts about one coding question. */
export type QuestionPostsAccess = {
  courseId: string;
  lessonId: string | null;
} & (
  | { state: "open" }
  /** Readable, with the code in them taken out: not solved yet. */
  | { state: "covered" }
  | {
      state: "closed";
      /** Posts could name the pattern; or no help now; or it is not open yet. */
      reason: "hidden_pattern" | "quick_check" | "locked";
    }
);

export interface QuestionPosts {
  /** Throws "not found" (or "get the course") when they may not practise it. */
  access(
    actor: CodingActor,
    assignmentId: string,
  ): Promise<QuestionPostsAccess>;
}

/** The one rule for posts about a coding question; the discussions ask here. */
export function createQuestionPosts(
  options: ChallengeGatesOptions,
): QuestionPosts {
  const { database } = options;
  const { requireLessonAccess } = createLessonAccess(options);
  const gates = createChallengeGates(options);

  return {
    async access(actor, assignmentId) {
      const assignment = await codingRepo.findAssignment(
        database,
        assignmentId,
      );
      if (!assignment) throw CodingErrors.assignmentNotFound();
      const place = {
        courseId: assignment.course_id,
        lessonId: assignment.lesson_id,
      };
      const { isManager } = await requireLessonAccess(actor, assignment);
      if (isManager) return { ...place, state: "open" };
      let gate;
      try {
        gate = await gates.openLab(actor, assignmentId, {
          isManager,
          starts: false,
        });
      } catch (error) {
        if (!(error instanceof AppError) || error.statusCode !== 409)
          throw error;
        const hidden = await gates.hiddenTopics(actor, [assignmentId]);
        return {
          ...place,
          state: "closed",
          reason: hidden.has(assignmentId) ? "hidden_pattern" : "locked",
        };
      }
      if (gate.quickCheck)
        return { ...place, state: "closed", reason: "quick_check" };
      if (gate.hideTopics)
        return { ...place, state: "closed", reason: "hidden_pattern" };
      const state = await codingRepo.findLearnerState(
        database,
        actor.id,
        assignmentId,
      );
      return { ...place, state: state?.first_passed_at ? "open" : "covered" };
    },
  };
}
