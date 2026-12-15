import { z } from "zod";
import {
  createTranscodingProfileRequestSchema,
  mediaProcessingSettingsResponseSchema,
  mediaWorkerListResponseSchema,
  transcodingPreviewRequestSchema,
  transcodingPreviewResponseSchema,
  transcodingProfileListResponseSchema,
  transcodingProfileSchema,
  updateMediaProcessingSettingsRequestSchema,
  updateTranscodingProfileRequestSchema,
} from "@veolms/contracts";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import { createMediaProcessingController } from "./media-processing.controller.ts";
import { createMediaProcessingService } from "./media-processing.service.ts";

/**
 * The built-in media worker's settings, transcoding profiles and worker list
 * (docs/media-worker-prd.md). Signed in with MFA throughout. Site settings
 * are the administrators' (platform settings permissions); profiles and the
 * worker list can be read by staff who manage course videos, and profiles
 * are changed by administrators. Extra FFmpeg
 * arguments are admin-only (checked by the service).
 */
const mediaProcessingRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const manageVideos = requires([
    "lesson.video.update",
    "course.curriculum.update",
  ]);
  // Writes to profiles are the administrators'.
  const manageProfiles = requires("platform.settings.update");
  // The "Video processing" tab (platform.settings.read) loads the lists too.
  const viewProfiles = requires([
    "lesson.video.update",
    "course.curriculum.update",
    "platform.settings.read",
  ]);
  const viewWorkers = viewProfiles;
  const service = createMediaProcessingService({
    database: options.database,
    dispatchStrategy: options.services.config.VIDEO_DISPATCH_STRATEGY,
    logger: app.log,
  });
  const controller = createMediaProcessingController({ service });
  const profileParams = z.object({ id: z.uuid() });

  app.get(
    "/admin/media-processing/settings",
    {
      preHandler: requires("platform.settings.read"),
      schema: {
        operationId: "getMediaProcessingSettings",
        tags: ["Media processing"],
        summary: "Get the site's video, audio and image processing settings",
        response: {
          200: jsonResponse(
            "The settings in force, saved or default.",
            mediaProcessingSettingsResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
        },
      },
    },
    controller.getSettings,
  );

  app.put(
    "/admin/media-processing/settings",
    {
      preHandler: requires("platform.settings.update"),
      schema: {
        operationId: "updateMediaProcessingSettings",
        tags: ["Media processing"],
        summary: "Change the site's media processing settings",
        description:
          "Saves the settings named in the body; the others keep their values. The site profile must exist and not be hidden. Affects new uploads only.",
        body: updateMediaProcessingSettingsRequestSchema,
        response: {
          200: jsonResponse(
            "The settings in force after the change.",
            mediaProcessingSettingsResponseSchema,
          ),
          400: errorResponse("Invalid settings or profile"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
        },
      },
    },
    controller.updateSettings,
  );

  app.get(
    "/admin/transcoding-profiles",
    {
      preHandler: viewProfiles,
      schema: {
        operationId: "listTranscodingProfiles",
        tags: ["Media processing"],
        summary: "List transcoding profiles and the site profile",
        response: {
          200: jsonResponse(
            "Built-in and Advanced profiles.",
            transcodingProfileListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
        },
      },
    },
    controller.listProfiles,
  );

  app.post(
    "/admin/transcoding-profiles",
    {
      preHandler: manageProfiles,
      schema: {
        operationId: "createTranscodingProfile",
        tags: ["Media processing"],
        summary: "Create an Advanced profile from an existing one",
        body: createTranscodingProfileRequestSchema,
        response: {
          201: jsonResponse("The new profile.", transcodingProfileSchema),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Source profile not found"),
        },
      },
    },
    controller.createProfile,
  );

  // Declared before "/:id" routes so "preview" is never read as an id.
  app.post(
    "/admin/transcoding-profiles/preview",
    {
      preHandler: manageVideos,
      schema: {
        operationId: "previewTranscodingProfile",
        tags: ["Media processing"],
        summary: "Preview the renditions and FFmpeg arguments for a source",
        body: transcodingPreviewRequestSchema,
        response: {
          200: jsonResponse(
            "What the worker would make, with placeholder paths.",
            transcodingPreviewResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Profile not found"),
        },
      },
    },
    controller.previewProfile,
  );

  app.patch(
    "/admin/transcoding-profiles/:id",
    {
      preHandler: manageProfiles,
      schema: {
        operationId: "updateTranscodingProfile",
        tags: ["Media processing"],
        summary: "Edit a transcoding profile",
        description:
          "Built-in profiles accept only isHidden and the enabled flag of each quality. Advanced profiles accept everything; extra FFmpeg arguments only from an administrator.",
        params: profileParams,
        body: updateTranscodingProfileRequestSchema,
        response: {
          200: jsonResponse(
            "The profile after the change.",
            transcodingProfileSchema,
          ),
          400: errorResponse("Change not allowed for this profile"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Profile not found"),
        },
      },
    },
    controller.updateProfile,
  );

  app.delete(
    "/admin/transcoding-profiles/:id",
    {
      preHandler: manageProfiles,
      schema: {
        operationId: "deleteTranscodingProfile",
        tags: ["Media processing"],
        summary: "Delete an Advanced profile",
        description:
          "Built-in profiles cannot be deleted (hide them instead), nor can the site profile.",
        params: profileParams,
        response: {
          200: jsonResponse("Deleted.", z.object({ deleted: z.literal(true) })),
          400: errorResponse("Built-in profile"),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
          404: errorResponse("Profile not found"),
          409: errorResponse("The profile is the site profile"),
        },
      },
    },
    controller.deleteProfile,
  );

  app.get(
    "/admin/media-workers",
    {
      preHandler: viewWorkers,
      schema: {
        operationId: "listMediaWorkers",
        tags: ["Media processing"],
        summary: "List media workers and the processing queue",
        response: {
          200: jsonResponse(
            "Workers seen recently and the queue counts.",
            mediaWorkerListResponseSchema,
          ),
          401: errorResponse("Unauthorized"),
          403: errorResponse("Forbidden"),
        },
      },
    },
    controller.listWorkers,
  );
};

export default mediaProcessingRoutes;
