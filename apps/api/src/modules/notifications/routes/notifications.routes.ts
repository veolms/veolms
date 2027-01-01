import {
  archiveNotificationResponseSchema,
  markAllNotificationsReadRequestSchema,
  markAllNotificationsReadResponseSchema,
  notificationIdParamsSchema,
  notificationListQuerySchema,
  notificationListResponseSchema,
  emailUnsubscribeParamsSchema,
  emailUnsubscribeResponseSchema,
  notificationPreferencesResponseSchema,
  notificationQuietHoursOverrideSchema,
  notificationQuietHoursStateSchema,
  notificationReadStateSchema,
  notificationSummarySchema,
  updateNotificationPreferencesSchema,
  upsertNotificationQuietHoursSchema,
} from "@veolms/contracts";

import { withPrimary } from "@veolms/database";
import { z } from "zod";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import { perAccount } from "../../../lib/rate-limits.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import {
  createAuthMiddleware,
  editorBearerToken,
} from "../../../middlewares/auth.middleware.ts";
import { createAuthService, createSessionService } from "../../auth/index.ts";
import { createSignInWatch } from "../../auth/shared/sign-in-watch.ts";
import { config } from "../../../config.ts";
import { settledChecksSince } from "../../coding-practice/check/settled-checks.ts";
import { emailEventWriter } from "../../marketing/email-events.ts";
import { createNotificationStreamHub } from "../notification-stream.ts";
import { createNotificationController } from "../notifications.controller.ts";
import { createNotificationService } from "../notifications.service.ts";
import { isPushConfigured } from "../push/push-pipeline.ts";

const notificationRoutes: RoutePlugin = async (app, options) => {
  const sessionService = createSessionService({ database: options.database });
  const authService = createAuthService({ database: options.database });
  const middleware = createAuthMiddleware(sessionService);
  const requireAuthenticated = [
    middleware.authenticate,
    middleware.requireAuthenticated,
    middleware.requireMfaVerified,
  ];
  // The stream is also the VS Code extension's: it opens it with its editor
  // token, which no other route here takes.
  const streamAuth = [middleware.authenticate, middleware.requireUserOrEditor];
  const service = createNotificationService({
    database: options.database,
    // Match the worker's push capability, so a route that finalizes a window
    // handles push digests too instead of leaving them pending.
    pushEnabled: isPushConfigured(config),
    recipients: {
      listRecipientsByIds: (userIds) =>
        authService.listNotificationRecipientsByIds(userIds),
    },
  });
  // One LISTEN connection for this process's open streams, opened when the
  // first stream is (an app built for tests opens none). DATABASE_URL is
  // the writer on every server: LISTEN does not work on a replica.
  const hub = createNotificationStreamHub({
    connectionString: config.DATABASE_URL,
    logger: app.log,
    // The first stream's request opens the hub inside its read-copy context;
    // a lagging copy would miss the rows and the window would be cleared.
    settledCodingChecks: (userIds, since) =>
      withPrimary(() => settledChecksSince(options.database, userIds, since)),
  });
  app.addHook("onClose", async () => {
    await hub.stop();
  });
  const marketingEvents = emailEventWriter(app, options.database);
  const controller = createNotificationController({
    service,
    recordEmailEvent: (event) => marketingEvents.save(event),
    stream: {
      hub,
      enabled: config.NOTIFICATION_STREAM_ENABLED,
      maxStreamsPerUser: config.NOTIFICATION_STREAM_MAX_PER_USER,
      async editorStillSignedIn(request) {
        const raw = editorBearerToken(request);
        if (!raw) return false;
        const found = await sessionService.authenticateEditorBearer(raw);
        return found?.tokenId === request.editorBearer?.tokenId;
      },
      watchSignIn: createSignInWatch(sessionService),
    },
  });

  app.get(
    "/notifications/stream",
    {
      preHandler: streamAuth,
      schema: {
        operationId: "streamMyNotificationChanges",
        tags: ["Notifications"],
        summary: "Server-Sent Events: told when your notifications change",
        description:
          "A text/event-stream that never carries notifications, only " +
          "`event: ready` once open and `event: changed` when the signed-in " +
          "user's notifications change (refetch the summary and list), with " +
          "`event: learning.changed` with `{ courseId }` when the signed-in " +
          "learner finishes a lesson or submits a quiz, and " +
          "a `: ping` comment every 25 seconds. Ends after about 15 minutes; " +
          "EventSource reconnects by itself. The VS Code extension may open " +
          "it with its editor token (`Authorization: Bearer veo_ed_...`); " +
          "the token is checked again every 5 minutes.",
        response: {
          401: errorResponse("Authentication required"),
          429: errorResponse("Too many open notification streams"),
          503: errorResponse("Live notification updates are turned off"),
        },
      },
    },
    controller.streamChanges,
  );

  app.get(
    "/notifications",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "listMyNotifications",
        tags: ["Notifications"],
        summary: "List notifications for the authenticated user",
        querystring: notificationListQuerySchema,
        response: {
          200: jsonResponse(
            "Cursor-paginated notification feed",
            notificationListResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.list,
  );

  app.get(
    "/notifications/summary",
    {
      // A poll: the badge asks again in a minute (load-shedding.ts).
      config: { shedUnderLoad: true },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "getMyNotificationSummary",
        tags: ["Notifications"],
        summary: "Get notification counts for the authenticated user",
        response: {
          200: jsonResponse("Notification summary", notificationSummarySchema),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.getSummary,
  );

  app.patch(
    "/notifications/:id/read",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "markMyNotificationRead",
        tags: ["Notifications"],
        summary: "Mark one notification as read",
        params: notificationIdParamsSchema,
        response: {
          200: jsonResponse(
            "Notification marked read",
            notificationReadStateSchema,
          ),
          401: errorResponse("Authentication required"),
          404: errorResponse("Notification not found"),
        },
      },
    },
    controller.markRead,
  );

  app.patch(
    "/notifications/:id/unread",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "markMyNotificationUnread",
        tags: ["Notifications"],
        summary: "Mark one notification as unread",
        params: notificationIdParamsSchema,
        response: {
          200: jsonResponse(
            "Notification marked unread",
            notificationReadStateSchema,
          ),
          401: errorResponse("Authentication required"),
          404: errorResponse("Notification not found"),
        },
      },
    },
    controller.markUnread,
  );

  app.post(
    "/notifications/read-all",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "markAllMyNotificationsRead",
        tags: ["Notifications"],
        summary: "Mark every notification as read",
        body: markAllNotificationsReadRequestSchema,
        response: {
          200: jsonResponse(
            "Notifications marked read",
            markAllNotificationsReadResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.markAllRead,
  );

  app.patch(
    "/notifications/:id/archive",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "archiveMyNotification",
        tags: ["Notifications"],
        summary: "Archive one notification",
        params: notificationIdParamsSchema,
        response: {
          200: jsonResponse(
            "Notification archived",
            archiveNotificationResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          404: errorResponse("Notification not found"),
        },
      },
    },
    controller.archive,
  );

  app.get(
    "/notification-preferences",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "getMyNotificationPreferences",
        tags: ["Notification Preferences"],
        summary: "Get notification preference overrides",
        response: {
          200: jsonResponse(
            "Notification preference overrides",
            notificationPreferencesResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.getPreferences,
  );

  app.put(
    "/notification-preferences",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "updateMyNotificationPreferences",
        tags: ["Notification Preferences"],
        summary: "Update notification preferences by type and channel",
        body: updateNotificationPreferencesSchema,
        response: {
          200: jsonResponse(
            "Notification preferences updated",
            notificationPreferencesResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.updatePreferences,
  );

  // Recurring daily notification quiet hours: the schedule, temporary
  // overrides ("skip today", "skip for a while") and the current effective
  // state. Mutations are per-account rate-limited so a learner cannot
  // repeatedly flip quiet hours on and off to hold their own mail back.
  app.get(
    "/notification-quiet-hours",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "getMyNotificationQuietHours",
        tags: ["Notification Quiet Hours"],
        summary: "Get quiet hours and the current effective state",
        response: {
          200: jsonResponse(
            "Recurring quiet-hours schedule and effective state",
            notificationQuietHoursStateSchema,
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "The request named a different account than the signed-in session (NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH)",
          ),
        },
      },
    },
    controller.getQuietHoursState,
  );

  app.put(
    "/notification-quiet-hours",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "upsertMyNotificationQuietHours",
        tags: ["Notification Quiet Hours"],
        summary: "Create or update the recurring quiet-hours schedule",
        description:
          "One schedule per student; updating never creates a second. " +
          "Editing while a window is open re-times that window from its " +
          "own local day.",
        body: upsertNotificationQuietHoursSchema,
        response: {
          200: jsonResponse(
            "Quiet-hours schedule and effective state",
            notificationQuietHoursStateSchema,
          ),
          400: errorResponse(
            "Invalid timezone or time, or a window shorter than 10 minutes (INVALID_NOTIFICATION_QUIET_HOURS_TIMEZONE / INVALID_NOTIFICATION_QUIET_HOURS_DURATION)",
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "The request named a different account than the signed-in session (NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH)",
          ),
        },
      },
    },
    controller.upsertQuietHoursSchedule,
  );

  app.delete(
    "/notification-quiet-hours",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "disableMyNotificationQuietHours",
        tags: ["Notification Quiet Hours"],
        summary: "Turn quiet hours off, keeping the saved schedule",
        description:
          "The window in force, if any, is finalized: eligible email items " +
          "queue a pending digest delivery for the worker, and the schedule " +
          "is disabled. No email digest is created when there are no eligible " +
          "email items. Re-enabling restores the saved times and timezone.",
        response: {
          200: jsonResponse(
            "Quiet hours disabled",
            notificationQuietHoursStateSchema,
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "The request named a different account than the signed-in session (NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH)",
          ),
        },
      },
    },
    controller.disableQuietHours,
  );

  app.post(
    "/notification-quiet-hours/override",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "setMyNotificationQuietHoursOverride",
        tags: ["Notification Quiet Hours"],
        summary: "Skip quiet hours today, or for a while",
        description:
          "`today` covers the whole local calendar day (even a window that " +
          "started yesterday); `duration` skips for 30/60/120/240 minutes " +
          "and extends an active timed override without shrinking it.",
        body: notificationQuietHoursOverrideSchema,
        response: {
          200: jsonResponse(
            "Override applied; quiet hours state",
            notificationQuietHoursStateSchema,
          ),
          400: errorResponse("Invalid override"),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "Quiet hours are not set up, or the request named a different account than the signed-in session (NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH)",
          ),
        },
      },
    },
    controller.setQuietHoursOverride,
  );

  app.delete(
    "/notification-quiet-hours/override",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "removeMyNotificationQuietHoursOverride",
        tags: ["Notification Quiet Hours"],
        summary: "Remove the temporary override; quiet hours resume",
        response: {
          200: jsonResponse(
            "Override removed; quiet hours state",
            notificationQuietHoursStateSchema,
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "The request named a different account than the signed-in session (NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH)",
          ),
        },
      },
    },
    controller.removeQuietHoursOverride,
  );

  // One-click unsubscribe (RFC 8058). Mail clients POST to the address in
  // the List-Unsubscribe header without showing a page; the footer link
  // opens the GET page, whose button POSTs the same address. No sign-in:
  // the signed token is the proof (see email-unsubscribe.ts).
  if (!app.hasContentTypeParser("application/x-www-form-urlencoded")) {
    app.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string" },
      (_request, body, done) => {
        done(null, body);
      },
    );
  }

  app.get(
    "/email/unsubscribe/:token",
    {
      schema: {
        operationId: "showEmailUnsubscribePage",
        tags: ["Notification Preferences"],
        summary: "The page behind an email's unsubscribe link",
        description:
          "HTML. Shows which emails the link turns off and a button that " +
          "POSTs to the same address; `?done=1` shows the confirmation.",
        params: emailUnsubscribeParamsSchema,
        querystring: z.object({ done: z.enum(["1"]).optional() }),
      },
    },
    controller.showUnsubscribePage,
  );

  app.post(
    "/email/unsubscribe/:token",
    {
      schema: {
        operationId: "unsubscribeByEmailLink",
        tags: ["Notification Preferences"],
        summary: "Turn off the emails an unsubscribe link names",
        description:
          "One-click unsubscribe: the body, if any, is ignored. A browser " +
          "(Accept: text/html) is sent back to the page's confirmation. " +
          "`?m=` names the marketing email the link came from, and `?r=` the " +
          "exact copy sent to this person, for its report.",
        params: emailUnsubscribeParamsSchema,
        querystring: z.object({
          m: z.uuid().optional(),
          r: z.uuid().optional(),
        }),
        response: {
          200: jsonResponse(
            "Emails of that group are turned off for the person the link names",
            emailUnsubscribeResponseSchema,
          ),
          404: errorResponse("The link is invalid or has expired"),
        },
      },
    },
    controller.unsubscribe,
  );
};

export default notificationRoutes;
