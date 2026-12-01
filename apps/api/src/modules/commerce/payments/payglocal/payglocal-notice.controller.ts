import type { FastifyReply, FastifyRequest } from "fastify";
import type { PayGlocalNoticeService } from "./payglocal-notice.service.ts";

export function createPayGlocalNoticeController({
  service,
}: {
  service: PayGlocalNoticeService;
}) {
  return {
    async receiveNotice(
      request: FastifyRequest<{ Params: { secret: string } }>,
    ) {
      await service.receiveNotice(request.params.secret, request.body);
      return { received: true };
    },

    async returnBuyer(request: FastifyRequest, reply: FastifyReply) {
      const { orderId } = request.params as { orderId?: string };
      reply.header("Cache-Control", "no-store");
      await reply.redirect(service.returnAddress(orderId), 303);
    },
  };
}
