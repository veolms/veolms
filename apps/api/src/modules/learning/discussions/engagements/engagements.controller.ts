import type { FastifyReply, FastifyRequest } from "fastify";
import type { DatabaseExecutor } from "@veolms/database";
import type {
  ListReactionsQuery,
  LockThreadRequest,
  ToggleLikeRequest,
  UserAutocompleteQuery,
  WantedStateRequest,
} from "@veolms/contracts";
import type { EngagementsService } from "./engagements.service.ts";
import { discussionActor } from "../shared/discussion.access.ts";

export interface EngagementsController {
  toggleLike(
    request: FastifyRequest<{ Body: ToggleLikeRequest }>,
    reply: FastifyReply,
  ): Promise<void>;

  listReactions(
    request: FastifyRequest<{ Querystring: ListReactionsQuery }>,
    reply: FastifyReply,
  ): Promise<void>;

  toggleBookmark(
    request: FastifyRequest<{
      Params: { threadId: string };
      Body: WantedStateRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  toggleNoteBookmark(
    request: FastifyRequest<{
      Params: { noteId: string };
      Body: WantedStateRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  toggleFollow(
    request: FastifyRequest<{
      Params: { threadId: string };
      Body: WantedStateRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  lockThread(
    request: FastifyRequest<{
      Params: { threadId: string };
      Body: LockThreadRequest;
    }>,
    reply: FastifyReply,
  ): Promise<void>;

  searchMentions(
    request: FastifyRequest<{ Querystring: UserAutocompleteQuery }>,
    reply: FastifyReply,
  ): Promise<void>;
}

export function createEngagementsController({
  database,
  service,
}: {
  database: DatabaseExecutor;
  service: EngagementsService;
}): EngagementsController {
  return {
    async toggleLike(request, reply) {
      const user = request.user!;
      const { targetType, targetId, reaction, desiredLiked } = request.body;

      const result = await service.toggleLike(
        database,
        discussionActor(user),
        targetType,
        targetId,
        reaction,
        desiredLiked,
      );
      await reply.status(200).send(result);
    },

    async listReactions(request, reply) {
      const user = request.user;
      const { targetType, targetId, reaction, limit, cursor } = request.query;

      const result = await service.listReactions(
        database,
        user ? discussionActor(user) : null,
        targetType,
        targetId,
        reaction,
        limit,
        cursor,
      );
      await reply.status(200).send(result);
    },

    async toggleBookmark(request, reply) {
      const user = request.user!;
      const { threadId } = request.params;

      const result = await service.toggleBookmark(
        database,
        discussionActor(user),
        threadId,
        request.body?.wanted,
      );
      await reply.status(200).send(result);
    },

    async toggleNoteBookmark(request, reply) {
      const user = request.user!;
      const { noteId } = request.params;

      const result = await service.toggleNoteBookmark(
        database,
        discussionActor(user),
        noteId,
        request.body?.wanted,
      );
      await reply.status(200).send(result);
    },

    async toggleFollow(request, reply) {
      const user = request.user!;
      const { threadId } = request.params;

      const result = await service.toggleFollow(
        database,
        discussionActor(user),
        threadId,
        request.body?.wanted,
      );
      await reply.status(200).send(result);
    },

    async lockThread(request, reply) {
      const user = request.user!;
      const { threadId } = request.params;
      const { isLocked } = request.body;

      const result = await service.lockThread(
        database,
        threadId,
        isLocked,
        discussionActor(user),
      );
      await reply.status(200).send(result);
    },

    async searchMentions(request, reply) {
      const user = request.user!;
      const users = await service.searchMentions(
        database,
        discussionActor(user),
        request.query,
      );
      await reply.status(200).send({ users });
    },
  };
}
