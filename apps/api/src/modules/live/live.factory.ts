import type { FastifyInstance } from "fastify";

import { config } from "../../config.ts";
import type { RoutePluginOptions } from "../../lib/route-plugin.ts";
import { createAuthorizationService } from "../authorization/authorization.service.ts";
import { createMediaService } from "../media/media.service.ts";
import { createWorkshopsService } from "../workshops/workshops.service.ts";
import { createLiveNodes } from "./live-nodes.ts";
import { createLiveService } from "./live.service.ts";

/**
 * The live service as the routes use it; meetings and the
 * reminder worker close rooms with it too.
 */
export function liveServiceFor(
  app: Pick<FastifyInstance, "log">,
  options: Pick<RoutePluginOptions, "database" | "services">,
) {
  const authorization = createAuthorizationService(options.database);
  const workshops = createWorkshopsService({
    database: options.database,
    mediaService: createMediaService({
      database: options.database,
      services: options.services,
    }),
    authorization,
    paymentGateways: options.services.paymentGateways,
  });
  return createLiveService({
    database: options.database,
    nodes: createLiveNodes(config.LIVE_NODES),
    workshops,
    authorization,
    storage: options.services.storage,
    logger: app.log,
    config: {
      defaultSeatCap: config.LIVE_DEFAULT_SEAT_CAP,
      streamFolder: config.LIVE_STREAM_FOLDER,
      segmentSeconds: config.LIVE_STREAM_SEGMENT_SECONDS,
      tokenTtlSeconds: config.LIVE_TOKEN_TTL_SECONDS,
      streamStorage: {
        endpoint: config.STORAGE_ENDPOINT,
        region: config.STORAGE_REGION,
        bucket: config.STORAGE_BUCKET,
        accessKey: config.STORAGE_ACCESS_KEY_ID,
        secret: config.STORAGE_SECRET_ACCESS_KEY,
        forcePathStyle: true,
      },
    },
  });
}
