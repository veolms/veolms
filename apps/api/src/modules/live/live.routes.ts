import {
  liveClientEventsRequestSchema,
  liveJoinResponseSchema,
  liveLocksSchema,
  liveModerateRequestSchema,
  liveModerateResponseSchema,
  liveParticipantParamsSchema,
  liveRoomStatusSchema,
  liveSeatCapRequestSchema,
  liveStreamSettingsRequestSchema,
  liveStreamTokenResponseSchema,
  workshopSessionParamsSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { config } from "../../config.ts";
import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthorizationService } from "../authorization/authorization.service.ts";
import { createPermissionPreHandlers } from "../authorization/permission-prehandlers.ts";
import { createMediaService } from "../media/media.service.ts";
import { createWorkshopsService } from "../workshops/workshops.service.ts";
import { createLiveNodes } from "./live-nodes.ts";
import { createLiveService } from "./live.service.ts";

/** The live service as the routes use it; meetings close rooms with it too. */
export function liveServiceFor(
  app: Parameters<RoutePlugin>[0],
  options: Parameters<RoutePlugin>[1],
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

/**
 * Live classes in our own room (live-classes/prd-v2/15). Paths sit under
 * the workshop session they belong to; the LiveKit webhook has its own.
 */
const liveRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const service = liveServiceFor(app, options);

  const tags = ["Live classes"];
  const base = "/workshops/:workshopId/sessions/:sessionId/live";
  const common = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed"),
    404: errorResponse("Workshop or session not found"),
    409: errorResponse("Not a live session, not open yet, or not running"),
    503: errorResponse("Live classes not set up, or every live server is full"),
  };

  app.post(
    `${base}/join`,
    {
      preHandler: signedIn,
      // Join retries back off on the page; this stops a stuck loop or a
      // script from hammering LiveKit (10 a minute is plenty for rejoins).
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "joinLiveSession",
        tags,
        summary:
          "Join a live class: a live seat (camera/mic) while there is room, else a viewer seat (watch the stream)",
        params: workshopSessionParamsSchema,
        response: {
          200: jsonResponse(
            "Room access or the waiting state.",
            liveJoinResponseSchema,
          ),
          ...common,
        },
      },
    },
    async (request) =>
      await service.join(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
      ),
  );

  app.get(
    base,
    {
      preHandler: signedIn,
      schema: {
        operationId: "peekLiveSession",
        tags,
        summary:
          "The class page before joining: state, and the seat joining would give (nothing recorded)",
        params: workshopSessionParamsSchema,
        response: {
          200: jsonResponse("The room's state.", liveJoinResponseSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.join(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        { peek: true },
      ),
  );

  app.get(
    `${base}/stream-token`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "getLiveStreamToken",
        tags,
        summary: "A fresh token for the class stream (viewers) or the replay",
        params: workshopSessionParamsSchema,
        response: {
          200: jsonResponse("The stream.", liveStreamTokenResponseSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.streamToken(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
      ),
  );

  app.get(
    `${base}/status`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "getLiveRoomStatus",
        tags,
        summary: "Host: seats used, viewers, stream running",
        params: workshopSessionParamsSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.status(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
      ),
  );

  app.post(
    `${base}/start`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "startLiveSession",
        tags,
        summary: "Host: open the room and start the class stream",
        params: workshopSessionParamsSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.start(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
      ),
  );

  app.post(
    `${base}/end`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "endLiveSession",
        tags,
        summary: "Host: end the class for everyone",
        params: workshopSessionParamsSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.end(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
      ),
  );

  app.put(
    `${base}/seat-cap`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "setLiveSeatCap",
        tags,
        summary:
          "Host: how many may be on the live call (others watch); takes effect at once, nobody is removed",
        params: workshopSessionParamsSchema,
        body: liveSeatCapRequestSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.setSeatCap(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        request.body.seatCap,
      ),
  );

  app.put(
    `${base}/stream`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "setLiveStreamSettings",
        tags,
        summary:
          "Host: how watchers get the class (low delay or standard) and whether a replay is kept; changes a running stream at once",
        params: workshopSessionParamsSchema,
        body: liveStreamSettingsRequestSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.setStreamSettings(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        request.body,
      ),
  );

  app.put(
    `${base}/participants/:userId/seat`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "setLiveParticipantSeat",
        tags,
        summary:
          "Host: let a viewer onto the call, or send someone back to watching",
        params: liveParticipantParamsSchema,
        body: z.strictObject({ seat: z.enum(["live", "viewer"]) }),
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.setSeat(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        request.params.userId,
        request.body.seat,
      ),
  );

  app.delete(
    `${base}/participants/:userId`,
    {
      preHandler: signedIn,
      schema: {
        operationId: "removeLiveParticipant",
        tags,
        summary: "Host: remove someone from the class",
        params: liveParticipantParamsSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.remove(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        request.params.userId,
      ),
  );

  app.post(
    `${base}/moderate`,
    {
      preHandler: signedIn,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "moderateLiveParticipants",
        tags,
        summary:
          "Host: turn off one person's mic or camera, or every learner's",
        params: workshopSessionParamsSchema,
        body: liveModerateRequestSchema,
        response: {
          200: jsonResponse(
            "How many were turned off.",
            liveModerateResponseSchema,
          ),
          ...common,
        },
      },
    },
    async (request) =>
      await service.moderate(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        request.body,
      ),
  );

  app.put(
    `${base}/locks`,
    {
      preHandler: signedIn,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "setLiveLocks",
        tags,
        summary:
          "Host: whether learners on the call may use their mic, camera and chat",
        params: workshopSessionParamsSchema,
        body: liveLocksSchema,
        response: {
          200: jsonResponse("Room status.", liveRoomStatusSchema),
          ...common,
        },
      },
    },
    async (request) =>
      await service.setLocks(
        request.params.workshopId,
        request.params.sessionId,
        request.user!.id,
        request.body,
      ),
  );

  app.post(
    `${base}/events`,
    {
      preHandler: signedIn,
      // A page sends a batch at most every few seconds; this caps a broken
      // page or a script from filling the log.
      config: { rateLimit: perAccount(20, "1 minute") },
      schema: {
        operationId: "reportLiveClientEvents",
        tags,
        summary:
          "What went wrong on a class page (devices, dropped lines), for the server log",
        params: workshopSessionParamsSchema,
        body: liveClientEventsRequestSchema,
        response: {
          200: jsonResponse("Logged.", z.strictObject({ ok: z.literal(true) })),
          401: errorResponse("Authentication required"),
        },
      },
    },
    async (request) =>
      service.report(
        request.params.sessionId,
        request.user!.id,
        request.body.events,
        request.headers["user-agent"],
      ),
  );

  // LiveKit webhooks: signed with the live server's API key (a JWT in
  // Authorization carrying the body's hash), so the raw body is kept.
  await app.register(async (hooks) => {
    hooks.addContentTypeParser(
      "application/webhook+json",
      { parseAs: "string" },
      (_request, body, done) => done(null, body),
    );
    hooks.post(
      "/live/webhook",
      {
        schema: {
          operationId: "liveWebhook",
          tags,
          summary: "LiveKit room events (signed by the live server)",
          hide: true,
        },
      },
      async (request) =>
        await service.webhook(
          typeof request.body === "string"
            ? request.body
            : JSON.stringify(request.body ?? {}),
          request.headers.authorization,
        ),
    );
  });
};

export default liveRoutes;
