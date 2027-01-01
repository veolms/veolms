import type {
  MarkAllNotificationsReadRequest,
  EmailUnsubscribeParams,
  NotificationListQuery,
  NotificationQuietHoursOverride,
  UpdateNotificationPreferences,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";
import { SETTINGS_ACCOUNT_HEADER } from "@veolms/contracts";
import { withPrimary } from "@veolms/database";
import type { WatchSignIn } from "../auth/shared/sign-in-watch.ts";
import type { FastifyReply, FastifyRequest } from "fastify";

import {
  createNotificationStreamHandler,
  type NotificationStreamHub,
} from "./notification-stream.ts";
import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import {
  readUnsubscribeToken,
  renderUnsubscribePage,
  unsubscribeGroupLabel,
} from "./email-unsubscribe.ts";
import type { NotificationService } from "./notifications.service.ts";
import type { EmailEvent } from "../marketing/email-events.ts";
import type { RecipientRef } from "../marketing/marketing.repository.ts";

/**
 * The quiet-hours state belongs to one account. The web sends the account
 * that started a request, and a request that names a different account than
 * the signed-in session is refused: a write started by one account must
 * never be applied to another's schedule if the tab switches accounts while
 * the request is in flight (the same rule as settings.json).
 */
function assertQuietHoursAccount(request: FastifyRequest): void {
  const header = request.headers[SETTINGS_ACCOUNT_HEADER];
  const expected = Array.isArray(header) ? header[0] : header;
  if (
    typeof expected === "string" &&
    expected.length > 0 &&
    expected !== request.user!.id
  ) {
    throw new AppError(
      409,
      "NOTIFICATION_QUIET_HOURS_ACCOUNT_MISMATCH",
      "The signed-in account changed before quiet hours could be read or saved. Reload and try again.",
    );
  }
}

export function createNotificationController({
  service,
  stream,
  recordEmailEvent,
}: {
  service: NotificationService;
  /** For counting a marketing email's unsubscribes; absent, they are not counted. */
  recordEmailEvent?: (event: EmailEvent) => Promise<void>;
  stream: {
    hub: NotificationStreamHub;
    enabled: boolean;
    maxStreamsPerUser: number;
    editorStillSignedIn?: (request: FastifyRequest) => Promise<boolean>;
    watchSignIn?: WatchSignIn;
  };
}) {
  const streamHandler = createNotificationStreamHandler(stream);

  async function streamChanges(request: FastifyRequest, reply: FastifyReply) {
    await streamHandler(request, reply);
  }

  async function list(
    request: FastifyRequest<{ Querystring: NotificationListQuery }>,
  ) {
    return await service.list(request.user!.id, request.query);
  }

  async function getSummary(request: FastifyRequest) {
    return await service.getSummary(request.user!.id);
  }

  async function markRead(request: FastifyRequest<{ Params: { id: string } }>) {
    return await service.markRead(request.user!.id, request.params.id);
  }

  async function markUnread(
    request: FastifyRequest<{ Params: { id: string } }>,
  ) {
    return await service.markUnread(request.user!.id, request.params.id);
  }

  async function markAllRead(
    request: FastifyRequest<{ Body: MarkAllNotificationsReadRequest }>,
  ) {
    return await service.markAllRead(request.user!.id, request.body?.ageMs);
  }

  async function archive(request: FastifyRequest<{ Params: { id: string } }>) {
    return await service.archive(request.user!.id, request.params.id);
  }

  async function getPreferences(request: FastifyRequest) {
    return await service.getPreferences(request.user!.id);
  }

  async function updatePreferences(
    request: FastifyRequest<{ Body: UpdateNotificationPreferences }>,
  ) {
    return await service.updatePreferences(request.user!.id, request.body);
  }

  async function getQuietHoursState(request: FastifyRequest) {
    assertQuietHoursAccount(request);
    // Read-after-write: a settings save must be visible immediately even if
    // a healthy read replica has not replayed it yet.
    return await withPrimary(() =>
      service.getQuietHoursState(request.user!.id),
    );
  }

  async function upsertQuietHoursSchedule(
    request: FastifyRequest<{ Body: UpsertNotificationQuietHours }>,
  ) {
    assertQuietHoursAccount(request);
    return await service.upsertQuietHoursSchedule(
      request.user!.id,
      request.body,
    );
  }

  async function disableQuietHours(request: FastifyRequest) {
    assertQuietHoursAccount(request);
    return await service.disableQuietHours(request.user!.id);
  }

  async function setQuietHoursOverride(
    request: FastifyRequest<{ Body: NotificationQuietHoursOverride }>,
  ) {
    assertQuietHoursAccount(request);
    return await service.setQuietHoursOverride(request.user!.id, request.body);
  }

  async function removeQuietHoursOverride(request: FastifyRequest) {
    assertQuietHoursAccount(request);
    return await service.removeQuietHoursOverride(request.user!.id);
  }

  function settingsUrl(): string {
    return new URL("/settings/notifications", config.WEB_URL).toString();
  }

  async function showUnsubscribePage(
    request: FastifyRequest<{
      Params: EmailUnsubscribeParams;
      Querystring: { done?: string | undefined };
    }>,
    reply: FastifyReply,
  ) {
    const claims = readUnsubscribeToken(request.params.token);
    void reply
      .type("text/html; charset=utf-8")
      .header("Cache-Control", "no-store")
      .header("X-Robots-Tag", "noindex");
    return renderUnsubscribePage({
      academyName: config.ACADEMY_NAME,
      state: claims ? (request.query.done === "1" ? "done" : "ask") : "invalid",
      ...(claims ? { groupLabel: unsubscribeGroupLabel(claims.group) } : {}),
      settingsUrl: claims && "address" in claims ? null : settingsUrl(),
    });
  }

  async function unsubscribe(
    request: FastifyRequest<{
      Params: EmailUnsubscribeParams;
      Querystring: { m?: string | undefined; r?: string | undefined };
    }>,
    reply: FastifyReply,
  ) {
    const result = await service.unsubscribeByToken(request.params.token);
    // From a marketing email: its report counts the unsubscribe.
    const claims = result ? readUnsubscribeToken(request.params.token) : null;
    const by = claims && ("address" in claims ? claims.address : claims.userId);
    const { m, r } = request.query;
    const ref: RecipientRef | null = r
      ? { recipientId: r }
      : m && claims && "userId" in claims
        ? { emailId: m, userId: claims.userId }
        : null;
    if (by && result?.group === "marketing" && ref) {
      await recordEmailEvent?.({
        kind: "unsubscribe",
        ref,
        at: new Date(),
        by,
      }).catch((error: unknown) =>
        request.log.warn({ err: error }, "Marketing unsubscribe not counted"),
      );
    }
    if ((request.headers.accept ?? "").includes("text/html")) {
      // The page's own button: back to the page, which now confirms (or,
      // for a bad link, says so).
      const path = request.url.split("?")[0] ?? request.url;
      return reply.redirect(`${path}?done=1`, 303);
    }
    if (!result) {
      throw new AppError(
        404,
        "UNSUBSCRIBE_LINK_INVALID",
        "This unsubscribe link is invalid or has expired.",
      );
    }
    return { unsubscribed: true as const, group: result.group };
  }

  return {
    streamChanges,
    list,
    getSummary,
    markRead,
    markUnread,
    markAllRead,
    archive,
    getPreferences,
    updatePreferences,
    getQuietHoursState,
    upsertQuietHoursSchedule,
    disableQuietHours,
    setQuietHoursOverride,
    removeQuietHoursOverride,
    showUnsubscribePage,
    unsubscribe,
  };
}

export type NotificationController = ReturnType<
  typeof createNotificationController
>;
