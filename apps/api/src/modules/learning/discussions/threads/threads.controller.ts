import type { FastifyReply, FastifyRequest } from "fastify";
import type { DatabaseExecutor } from "@veolms/database";
import type {
  CreateLearningThreadRequest,
  ListLearningThreadsQuery,
  UpdateLearningThreadRequest,
} from "@veolms/contracts";
import type { ThreadsService } from "./threads.service.ts";
import { createStaffAudit } from "../../../ta-accounts/index.ts";
import { discussionActor } from "../shared/discussion.access.ts";
import { isEditorRequest } from "../shared/editor-lab-posts.ts";
import { httpError } from "../../../../lib/errors.ts";

export interface ThreadsController {
  createLessonThread(
    request: FastifyRequest<{
      Params: { courseId: string; lessonId: string };
      Body: CreateLearningThreadRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  listLessonThreads(
    request: FastifyRequest<{
      Params: { courseId: string; lessonId: string };
      Querystring: ListLearningThreadsQuery;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  listHubThreads(
    request: FastifyRequest<{
      Querystring: ListLearningThreadsQuery;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  getThread(
    request: FastifyRequest<{
      Params: { threadId: string };
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  updateThread(
    request: FastifyRequest<{
      Params: { threadId: string };
      Body: UpdateLearningThreadRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  deleteThread(
    request: FastifyRequest<{
      Params: { threadId: string };
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  getDiscussionsWorkspace(
    request: FastifyRequest<{
      Querystring: ListLearningThreadsQuery;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  listPublicPopularDiscussions(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void>;
}

export function createThreadsController({
  database,
  service,
}: {
  database: DatabaseExecutor;
  service: ThreadsService;
}): ThreadsController {
  const audit = createStaffAudit(database);
  return {
    async createLessonThread(request, reply) {
      const user = request.user!;
      const { courseId, lessonId } = request.params;
      const body = request.body;

      // The extension's token asks questions, and comments on a lab; the rest
      // needs the website.
      if (
        isEditorRequest(request) &&
        body.kind !== "question" &&
        body.kind !== "qna" &&
        !(body.kind === "comment" && body.assignmentId)
      )
        throw httpError(
          400,
          "INVALID_THREAD_KIND",
          "Only a question can be posted from the editor.",
        );

      const thread = await service.createThread(database, {
        id: body.id,
        userId: user.id,
        roles: user.roles,
        courseId,
        lessonId,
        assignmentId: body.assignmentId,
        kind: body.kind,
        title: body.title,
        content: body.content,
        timestampSeconds: body.timestampSeconds,
        visibility: body.visibility,
        attachmentIds: body.attachmentIds,
      });

      await audit.recordIfTa(user, "discussion.thread_created", {
        type: "thread",
        id: thread.id,
        details: { courseId, lessonId, kind: body.kind ?? null },
      });
      return reply.status(201).send(thread);
    },

    async listLessonThreads(request, reply) {
      const user = request.user!;
      const { courseId, lessonId } = request.params;
      const query = request.query;

      const result = await service.listThreads(database, {
        ...query,
        courseId,
        lessonId,
        currentUserId: user.id,
        roles: user.roles,
      });

      return reply.status(200).send(result);
    },

    async listHubThreads(request, reply) {
      const user = request.user!;
      const query = request.query;

      const result = await service.listThreads(database, {
        ...query,
        currentUserId: user.id,
        roles: user.roles,
      });

      return reply.status(200).send(result);
    },

    async listPublicPopularDiscussions(_request, reply) {
      const result = await service.listPublicPopularDiscussions(database);
      return reply.status(200).send(result);
    },

    async getThread(request, reply) {
      const user = request.user;
      const { threadId } = request.params;

      const thread = await service.getThread(
        database,
        threadId,
        user ? discussionActor(user) : null,
      );
      return reply.status(200).send(thread);
    },

    async updateThread(request, reply) {
      const user = request.user!;
      const { threadId } = request.params;
      const body = request.body;

      const thread = await service.updateThread(
        database,
        threadId,
        discussionActor(user),
        body,
      );
      await audit.recordIfTa(user, "discussion.thread_updated", {
        type: "thread",
        id: threadId,
      });
      return reply.status(200).send(thread);
    },

    async deleteThread(request, reply) {
      const user = request.user!;
      const { threadId } = request.params;

      await service.deleteThread(database, threadId, discussionActor(user));
      await audit.recordIfTa(user, "discussion.thread_deleted", {
        type: "thread",
        id: threadId,
      });
      return reply
        .status(200)
        .send({ message: "Discussion thread deleted successfully." });
    },

    async getDiscussionsWorkspace(request, reply) {
      const user = request.user!;
      const query = request.query;

      const result = await service.getDiscussionsWorkspace(database, {
        ...query,
        currentUserId: user.id,
        roles: user.roles,
      });

      return reply.status(200).send(result);
    },
  };
}
