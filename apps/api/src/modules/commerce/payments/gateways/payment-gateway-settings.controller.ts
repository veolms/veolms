import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  ConnectPayGlocalRequest,
  PaymentGatewayRouting,
} from "@veolms/contracts";
import type { PaymentGatewaySettingsService } from "./payment-gateway-settings.service.ts";

export function createPaymentGatewaySettingsController({
  service,
}: {
  service: PaymentGatewaySettingsService;
}) {
  return {
    async getSettings(_request: FastifyRequest, reply: FastifyReply) {
      reply.header("Cache-Control", "private, no-store");
      return await service.getSettings();
    },
    async connectPayGlocal(
      request: FastifyRequest<{ Body: ConnectPayGlocalRequest }>,
    ) {
      return await service.connectPayGlocal(
        request.user!.id,
        request.body,
        request.host,
      );
    },
    async checkPayGlocal() {
      return await service.checkPayGlocal();
    },
    async disconnectPayGlocal(request: FastifyRequest) {
      return await service.disconnectPayGlocal(request.user!.id);
    },
    async saveRouting(
      request: FastifyRequest<{ Body: PaymentGatewayRouting }>,
    ) {
      return await service.saveRouting(request.user!.id, request.body);
    },
  };
}
