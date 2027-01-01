import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  MediaDeliveryResponse,
  MediaUploadCompleteResponse,
  MultipartUploadAbortResponse,
  MultipartUploadPartUrlsRequest,
  MultipartUploadPartUrlsResponse,
  MultipartUploadStartResponse,
  MultipartUploadStatusResponse,
  PresignMediaRequest,
  VideoTranscodeCancelResponse,
  VideoTranscodeRetryResponse,
} from "@veolms/contracts";
import { AppError } from "../../lib/errors.ts";
import { isLearnerViewRequest } from "../../lib/learner-view.ts";
import type { WatchSignIn } from "../auth/shared/sign-in-watch.ts";
import type { MediaService } from "./media.service.ts";
import type { MediaConvertWebhookPayload } from "./webhooks/mediaconvert-webhook.schema.ts";
import type { VeoMediaWebhookPayload } from "./webhooks/veo-media-webhook.schema.ts";

export function createMediaController({
  service,
  watchSignIn,
}: {
  service: MediaService;
  /** Ends the progress stream when its sign-in ends. */
  watchSignIn?: WatchSignIn;
}) {
  async function presignMediaUpload(
    request: FastifyRequest<{ Body: PresignMediaRequest }>,
    reply: FastifyReply,
  ) {
    const ownerId = request.user!.id;
    const result = await service.presignMediaUpload(ownerId, request.body);
    reply.code(200);
    return result;
  }

  async function startMultipartUpload(
    request: FastifyRequest<{ Body: PresignMediaRequest }>,
  ): Promise<MultipartUploadStartResponse> {
    const ownerId = request.user!.id;
    return await service.startMultipartUpload(
      ownerId,
      request.body,
      request.log,
    );
  }

  async function getMultipartUploadStatus(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<MultipartUploadStatusResponse> {
    return await service.getMultipartUploadStatus(
      request.params.mediaId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function presignMultipartUploadParts(
    request: FastifyRequest<{
      Params: { mediaId: string };
      Body: MultipartUploadPartUrlsRequest;
    }>,
  ): Promise<MultipartUploadPartUrlsResponse> {
    return await service.presignMultipartUploadParts(
      request.params.mediaId,
      request.body,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function completeMultipartUpload(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<MediaUploadCompleteResponse> {
    return await service.completeMultipartUpload(
      request.params.mediaId,
      request.user!.id,
      request.log,
      request.user?.roles,
    );
  }

  async function abortMultipartUpload(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<MultipartUploadAbortResponse> {
    return await service.abortMultipartUpload(
      request.params.mediaId,
      request.user!.id,
      request.user?.roles,
      request.log,
    );
  }

  async function confirmMediaUpload(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<MediaUploadCompleteResponse> {
    const { mediaId } = request.params;
    const ownerId = request.user!.id;
    const result = await service.confirmUpload(
      mediaId,
      ownerId,
      request.log,
      request.user?.roles,
    );
    return { status: result.status };
  }

  async function getMediaSource(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ) {
    return await service.getMediaSource(
      request.params.mediaId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function getVideoJobProgress(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ) {
    const { mediaId } = request.params;
    const ownerId = request.user!.id;
    return await service.getVideoJobProgress(
      mediaId,
      ownerId,
      request.user?.roles,
    );
  }

  async function getPlaybackBootstrap(
    request: FastifyRequest<{
      Params: { idOrSlug: string; lessonNumber: number };
      Querystring: {
        inlineManifest?: "0" | "1";
        storyboard?: "0" | "1";
        resume?: "0" | "1";
        subtitles?: "0" | "1";
        pathToken?: "0" | "1";
        playerSwitches?: "0" | "1";
      };
    }>,
  ) {
    const user = request.user
      ? {
          id: request.user.id,
          roles: request.user.roles,
          learnerView: isLearnerViewRequest(request),
        }
      : undefined;
    return await service.getPlaybackBootstrap(
      request.params.idOrSlug,
      request.params.lessonNumber,
      user,
      {
        inlineManifest: request.query?.inlineManifest === "1",
        storyboard: request.query?.storyboard === "1",
        resume: request.query?.resume === "1",
        subtitles: request.query?.subtitles === "1",
        pathToken: request.query?.pathToken === "1",
        playerSwitches: request.query?.playerSwitches === "1",
        logger: request.log,
      },
    );
  }

  async function getLessonResourceDownload(
    request: FastifyRequest<{
      Params: { idOrSlug: string; lessonNumber: number; resourceId: string };
    }>,
    reply: FastifyReply,
  ) {
    const user = request.user
      ? {
          id: request.user.id,
          roles: request.user.roles,
          learnerView: isLearnerViewRequest(request),
        }
      : undefined;
    // The link is signed for this request and expires within minutes.
    reply.header("Cache-Control", "private, no-store");
    return await service.getLessonResourceDownload(
      request.params.idOrSlug,
      request.params.lessonNumber,
      request.params.resourceId,
      user,
    );
  }

  async function getPlaybackToken(
    request: FastifyRequest<{
      Params: { idOrSlug: string; lessonNumber: number };
      Querystring: { lessonId?: string };
    }>,
    reply: FastifyReply,
  ) {
    const user = request.user
      ? {
          id: request.user.id,
          roles: request.user.roles,
          learnerView: isLearnerViewRequest(request),
        }
      : undefined;
    reply.header("Cache-Control", "private, no-store");
    return await service.getPlaybackToken(
      request.params.idOrSlug,
      request.params.lessonNumber,
      user,
      request.log,
      request.query.lessonId,
    );
  }

  async function getMediaDelivery(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<MediaDeliveryResponse> {
    const delivery = await service.getMediaDelivery(
      request.params.mediaId,
      request.user?.id,
      request.user?.roles,
    );
    return {
      url: delivery.url,
      ...(delivery.expiresAt ? { expiresAt: delivery.expiresAt } : {}),
    };
  }

  // The service's results carry the internal job id and a dispatch hint for
  // its other callers; neither is a client concern.
  async function retryVideoJob(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<VideoTranscodeRetryResponse> {
    const result = await service.retryTranscodeJob(
      request.params.mediaId,
      request.user!.id,
      request.log,
      request.user?.roles,
    );
    return { queued: result.should202 };
  }

  async function cancelVideoJob(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
  ): Promise<VideoTranscodeCancelResponse> {
    await service.cancelTranscodeJob(
      request.params.mediaId,
      request.user!.id,
      request.log,
      request.user?.roles,
    );
    return { cancelled: true };
  }

  async function streamVideoJobProgress(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
    reply: FastifyReply,
  ) {
    // Fastify's CORS hook sets these headers on the reply object. Because this
    // endpoint takes ownership of the raw response, copy the resolved values
    // explicitly before writeHead; otherwise EventSource requests from the
    // separately hosted web app can be rejected by the browser as CORS errors.
    const corsHeaders = {
      "Access-Control-Allow-Origin": reply.getHeader(
        "Access-Control-Allow-Origin",
      ),
      "Access-Control-Allow-Credentials": reply.getHeader(
        "Access-Control-Allow-Credentials",
      ),
      Vary: reply.getHeader("Vary"),
    };
    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...(typeof corsHeaders["Access-Control-Allow-Origin"] === "string" && {
        "Access-Control-Allow-Origin":
          corsHeaders["Access-Control-Allow-Origin"],
      }),
      ...(typeof corsHeaders["Access-Control-Allow-Credentials"] ===
        "string" && {
        "Access-Control-Allow-Credentials":
          corsHeaders["Access-Control-Allow-Credentials"],
      }),
      ...(typeof corsHeaders.Vary === "string" && {
        Vary: corsHeaders.Vary,
      }),
    });
    let closed = false;
    request.raw.on("close", () => {
      closed = true;
    });
    // Signed out: the loop below ends at its next turn, 1.5 s at most.
    const stopWatching = watchSignIn?.(request, () => {
      closed = true;
    });
    // Hard upper bound: each open stream polls the database every 1.5s and
    // previously ran until a terminal status or client disconnect — a
    // browser tab left open on a stuck job held a connection and its DB
    // polling forever. The client's EventSource auto-reconnects, so a
    // deliberate cutoff is transparent to the UI.
    const MAX_STREAM_MS = 15 * 60 * 1000;
    const startedAt = Date.now();
    while (!closed) {
      if (Date.now() - startedAt >= MAX_STREAM_MS) {
        response.write(
          `event: timeout\ndata: ${JSON.stringify({ message: "Progress stream expired; reconnect to continue." })}\n\n`,
        );
        break;
      }
      try {
        const progress = await service.getVideoJobProgress(
          request.params.mediaId,
          request.user!.id,
          request.user?.roles,
        );
        if (closed) break;
        response.write(
          `event: progress\ndata: ${JSON.stringify(progress)}\n\n`,
        );
        if (["completed", "failed", "cancelled"].includes(progress.status))
          break;
      } catch (error) {
        // Only an AppError's message is written for clients. Anything else
        // (a database or driver failure) is logged and answered generically.
        const isAppError = error instanceof AppError;
        if (!isAppError) {
          request.log.error(
            { err: error, mediaId: request.params.mediaId },
            "Failed to read video job progress for the progress stream",
          );
        }
        response.write(
          `event: error\ndata: ${JSON.stringify({ message: isAppError ? error.message : "Unable to read progress" })}\n\n`,
        );
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    stopWatching?.();
    response.end();
  }
  async function streamHlsResource(
    request: FastifyRequest<{
      Params: { mediaId: string; "*": string };
    }>,
    reply: FastifyReply,
  ) {
    const user = request.user
      ? { id: request.user.id, roles: request.user.roles }
      : undefined;
    const result = await service.getHlsStream(
      request.params.mediaId,
      request.params["*"],
      user,
    );
    reply.header("Content-Type", result.contentType);
    if (result.contentLength !== undefined) {
      reply.header("Content-Length", result.contentLength);
    }
    reply.header(
      "Cache-Control",
      result.isChangingManifest
        ? "no-store"
        : result.isPublic
          ? "public, max-age=60, s-maxage=60, stale-while-revalidate=300"
          : result.isManifest
            ? "private, no-store"
            : "private, max-age=86400",
    );
    reply.header("X-Content-Type-Options", "nosniff");
    return reply.send(result.stream);
  }

  async function getImageVariantManifest(
    request: FastifyRequest<{ Params: { mediaId: string } }>,
    reply: FastifyReply,
  ) {
    const result = await service.getImageVariantManifest(
      request.params.mediaId,
      request.user?.id,
      request.user?.roles,
    );
    reply.header("Cache-Control", "private, no-store");
    return result;
  }

  async function getImageVariantStream(
    request: FastifyRequest<{ Params: { mediaId: string; width: number } }>,
    reply: FastifyReply,
  ) {
    const result = await service.getImageVariantStream(
      request.params.mediaId,
      Number(request.params.width),
      request.user?.id,
      request.user?.roles,
    );
    reply
      .header("Content-Type", result.contentType)
      // A variant of a published course's thumbnail is immutable and public.
      // One served only because the requester owns it (a draft image) must
      // not be kept by a shared cache, which would hand it to anyone.
      .header(
        "Cache-Control",
        result.isPublic
          ? "public, max-age=31536000, immutable"
          : "private, no-store",
      )
      .header("X-Content-Type-Options", "nosniff");
    if (result.contentLength !== undefined)
      reply.header("Content-Length", result.contentLength);
    return reply.send(result.stream);
  }

  async function handleMediaConvertWebhook(
    request: FastifyRequest<{ Body: MediaConvertWebhookPayload }>,
    reply: FastifyReply,
  ) {
    const result = await service.handleMediaConvertWebhook({
      headers: request.headers as Record<string, string | undefined>,
      rawBody: request.rawBody,
      body: request.body,
      logger: request.log,
    });
    return reply.status(200).send(result);
  }

  async function handleVeoMediaWebhook(
    request: FastifyRequest<{ Body: VeoMediaWebhookPayload }>,
    reply: FastifyReply,
  ) {
    const result = await service.handleVeoMediaWebhook({
      headers: request.headers as Record<string, string | undefined>,
      rawBody: request.rawBody,
      body: request.body,
      logger: request.log,
    });
    return reply.status(200).send(result);
  }

  return {
    presignMediaUpload,
    startMultipartUpload,
    getMultipartUploadStatus,
    presignMultipartUploadParts,
    completeMultipartUpload,
    abortMultipartUpload,
    confirmMediaUpload,
    getMediaSource,
    getVideoJobProgress,
    getPlaybackBootstrap,
    getPlaybackToken,
    getLessonResourceDownload,
    getMediaDelivery,
    retryVideoJob,
    cancelVideoJob,
    streamVideoJobProgress,
    getImageVariantManifest,
    getImageVariantStream,
    streamHlsResource,
    handleMediaConvertWebhook,
    handleVeoMediaWebhook,
  };
}

export type MediaController = ReturnType<typeof createMediaController>;
