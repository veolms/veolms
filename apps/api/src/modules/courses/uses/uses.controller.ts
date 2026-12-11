import type { ThingUsesQuery } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";
import type { ThingUsesService } from "./uses.service.ts";

export function createThingUsesController({
  service,
}: {
  service: ThingUsesService;
}) {
  async function getThingUses(
    request: FastifyRequest<{
      Params: { id: string };
      Querystring: ThingUsesQuery;
    }>,
  ) {
    return await service.getThingUses(
      request.params.id,
      request.query.kind,
      request.query.id,
      request.user!.id,
      request.user?.roles,
    );
  }

  return { getThingUses };
}
