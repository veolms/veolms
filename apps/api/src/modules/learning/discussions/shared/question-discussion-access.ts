import type { RoutePluginOptions } from "../../../../lib/route-plugin.ts";
import { createAccessService } from "../../../access/index.ts";
import { createQuestionPosts } from "../../../coding-practice/challenge/question-posts.service.ts";
import { createCourseService } from "../../../courses/course/course.service.ts";
import { createLearningActivityCredit } from "../../../learning-progress/index.ts";
import {
  createDiscussionAccess,
  type DiscussionAccess,
} from "./discussion.access.ts";

/** The discussions' read rules for a route, coding questions' included. */
export function createRouteDiscussionAccess({
  services,
  clock,
}: RoutePluginOptions): DiscussionAccess {
  return createDiscussionAccess((db) => {
    // Only reads happen here, so a transaction serves as well as the pool.
    const database = db as RoutePluginOptions["database"];
    return createQuestionPosts({
      database,
      clock,
      courseService: createCourseService({ database, services }),
      accessService: createAccessService(),
      activityCredit: createLearningActivityCredit({ database, clock }),
    });
  });
}
