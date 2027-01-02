import type { LessonSearchParams, LessonSearchQuery } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { isLearnerViewRequest } from "../../../lib/learner-view.ts";
import type { LessonSearchService } from "./lesson-search.service.ts";

export function createLessonSearchController(service: LessonSearchService) {
  async function search(
    request: FastifyRequest<{
      Params: LessonSearchParams;
      Querystring: LessonSearchQuery;
    }>,
  ) {
    return await service.search(
      request.params.idOrSlug,
      request.query.q,
      request.user
        ? {
            id: request.user.id,
            roles: request.user.roles,
            learnerView: isLearnerViewRequest(request),
          }
        : undefined,
    );
  }

  return { search };
}
