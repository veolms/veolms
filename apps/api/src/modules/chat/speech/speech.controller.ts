import type { ChatSpeechOutput } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import type { SpeechService } from "./speech.service.ts";

export function createSpeechController({
  service,
}: {
  service: SpeechService;
}) {
  return {
    async status(request: FastifyRequest) {
      return service.status(request.user!.id);
    },

    async convert(
      request: FastifyRequest<{ Querystring: { output: ChatSpeechOutput } }>,
    ) {
      const body = Buffer.isBuffer(request.body)
        ? new Uint8Array(request.body)
        : new Uint8Array();
      return service.convert(request.user!.id, request.query.output, body);
    },
  };
}
