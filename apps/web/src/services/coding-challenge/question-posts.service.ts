import {
  questionThreadsListResponseSchema,
  type CreateQuestionThreadRequest,
  type LearningThread,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

const threadsOf = (assignmentId: string) =>
  `/coding-assignments/${encodeURIComponent(assignmentId)}/threads`;

export const questionPostsService = {
  list: async (assignmentId: string, cursor: string | null) =>
    questionThreadsListResponseSchema.parse(
      await api.get<unknown>(threadsOf(assignmentId), {
        params: cursor ? { cursor } : undefined,
      }),
    ),
  create: (assignmentId: string, payload: CreateQuestionThreadRequest) =>
    api.post<LearningThread>(threadsOf(assignmentId), payload),
};
