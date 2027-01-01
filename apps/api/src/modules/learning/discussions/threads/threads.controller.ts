import type { FastifyReply, FastifyRequest } from "fastify";
import type { DatabaseExecutor } from "@veolms/database";
import type {
  CreateLearningThreadRequest,
  CreateQuestionThreadRequest,
  ListLearningThreadsQuery,
  ListQuestionThreadsQuery,
  UpdateLearningThreadRequest,
} from "@veolms/contracts";
import type { ThreadsService } from "./threads.service.ts";
import { createStaffAudit } from "../../../ta-accounts/index.ts";
import { discussionActor } from "../shared/discussion.access.ts";
import { DiscussionErrors } from "../shared/discussion.errors.ts";
import { isCourseOfChallenge } from "../../../coding-practice/challenge/challenge.repository.ts";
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

  createQuestionThread(
    request: FastifyRequest<{
      Params: { assignmentId: string };
      Body: CreateQuestionThreadRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  listQuestionThreads(
    request: FastifyRequest<{
      Params: { assignmentId: string };
      Querystring: ListQuestionThreadsQuery;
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

function assertEditorAsks(kind: string | undefined) {
  if (kind !== "question" && kind !== "qna")
    throw httpError(
      400,
      "INVALID_THREAD_KIND",
      "Only a question can be posted from the editor.",
    );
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

      if (isEditorRequest(request)) {
        // The extension's token asks questions, and comments on a lab; the rest
        // needs the website.
        if (!(body.kind === "comment" && body.assignmentId))
          assertEditorAsks(body.kind);
        // It sends the learner's code, which a lesson's post shows to everyone.
        if (await isCourseOfChallenge(database, courseId))
          throw DiscussionErrors.askAboutQuestionInstead();
      }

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

    async createQuestionThread(request, reply) {
      const user = request.user!;
      const { assignmentId } = request.params;
      if (isEditorRequest(request)) assertEditorAsks(request.body.kind);
      const thread = await service.createQuestionThread(
        database,
        discussionActor(user),
        assignmentId,
        request.body,
      );

      await audit.recordIfTa(user, "discussion.thread_created", {
        type: "thread",
        id: thread.id,
        details: {
          courseId: thread.courseId,
          assignmentId,
          kind: thread.kind,
        },
      });
      return reply.status(201).send(thread);
    },

    async listQuestionThreads(request, reply) {
      const result = await service.listQuestionThreads(
        database,
        discussionActor(request.user!),
        request.params.assignmentId,
        request.query,
      );
      return reply.status(200).send(result);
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
