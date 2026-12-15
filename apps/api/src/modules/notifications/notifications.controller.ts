import type {
  EmailUnsubscribeParams,
  NotificationListQuery,
  UpdateNotificationPreferences,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import {
  createNotificationStreamHandler,
  type NotificationStreamHub,
} from "./notification-stream.ts";
import { siteSettings } from "@veolms/config";

import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import {
  readUnsubscribeToken,
  renderUnsubscribePage,
  unsubscribeGroupLabel,
} from "./email-unsubscribe.ts";
import type { NotificationService } from "./notifications.service.ts";
import type { DatabaseExecutor } from "@veolms/database";
import {
  recordUnsubscribe as recordMarketingUnsubscribeRow,
  type RecipientRef,
} from "../marketing/marketing.repository.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function createNotificationController({
  service,
  stream,
  database,
}: {
  service: NotificationService;
  /** For counting a marketing email's unsubscribes; absent, they are not counted. */
  database?: DatabaseExecutor;
  stream: {
    hub: NotificationStreamHub;
    enabled: boolean;
    maxStreamsPerUser: number;
  };
}) {
  const streamHandler = createNotificationStreamHandler(stream);

  async function recordMarketingUnsubscribe(
    executor: DatabaseExecutor | undefined,
    ref: RecipientRef,
    userId: string,
  ) {
    if (executor) await recordMarketingUnsubscribeRow(executor, ref, userId);
  }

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

  async function markAllRead(request: FastifyRequest) {
    return await service.markAllRead(request.user!.id);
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

  function settingsUrl(): string {
    return new URL(
      "/settings/notifications",
      siteSettings(config).webUrl,
    ).toString();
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
      academyName: siteSettings(config).name,
      state: claims ? (request.query.done === "1" ? "done" : "ask") : "invalid",
      ...(claims ? { groupLabel: unsubscribeGroupLabel(claims.group) } : {}),
      settingsUrl: settingsUrl(),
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
    const { m, r } = request.query;
    const ref: RecipientRef | null =
      r && UUID.test(r)
        ? { recipientId: r }
        : m
          ? { emailId: m, userId: claims?.userId ?? "" }
          : null;
    if (claims && result?.group === "marketing" && ref) {
      await recordMarketingUnsubscribe(database, ref, claims.userId).catch(
        (error: unknown) =>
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
    showUnsubscribePage,
    unsubscribe,
  };
}

export type NotificationController = ReturnType<
  typeof createNotificationController
>;
