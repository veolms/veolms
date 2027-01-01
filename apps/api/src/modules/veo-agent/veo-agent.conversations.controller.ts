import type {
  VeoConversationReply,
  VeoConversationsQuery,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { VeoConversations } from "./veo-agent.conversations.ts";

export type Room = { Params: { roomId: string } };
export type RoomPage = Room & { Querystring: { before?: number } };
export type RoomReply = Room & { Body: VeoConversationReply };
export type RoomFile = { Params: { roomId: string; uploadId: string } };
export type RoomList = { Querystring: VeoConversationsQuery };

export function createVeoConversationsController(service: VeoConversations) {
  return {
    list: async (request: FastifyRequest<RoomList>) =>
      await service.list(request.user!.id, request.query),

    get: async (request: FastifyRequest<RoomPage>) =>
      await service.get(
        request.user!.id,
        request.params.roomId,
        request.query.before,
      ),

    takeOver: async (request: FastifyRequest<Room>) =>
      await service.takeOver(request.user!.id, request.params.roomId),

    handBack: async (request: FastifyRequest<Room>) =>
      await service.handBack(request.user!.id, request.params.roomId),

    reply: async (request: FastifyRequest<RoomReply>) =>
      await service.reply(
        request.user!.id,
        request.params.roomId,
        request.body,
      ),

    async file(request: FastifyRequest<RoomFile>, reply: FastifyReply) {
      const file = await service.file(
        request.user!.id,
        request.params.roomId,
        request.params.uploadId,
      );
      const name = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
      return await reply
        .header(
          "Content-Type",
          file.shown ? file.mimeType : "application/octet-stream",
        )
        .header("Content-Length", String(file.size))
        .header(
          "Content-Disposition",
          `${file.shown ? "inline" : "attachment"}; filename="${name}"`,
        )
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("Cache-Control", "private, no-store")
        .send(file.stream);
    },
  };
}

export type VeoConversationsController = ReturnType<
  typeof createVeoConversationsController
>;
