import { createDatabase } from "@veolms/database";
import Fastify from "fastify";

import { config } from "../config.ts";
import { logger } from "../lib/logger.ts";
import {
  createAuthService,
  createSessionService,
} from "../modules/auth/index.ts";
import {
  followSavedStorage,
  loadSavedStorage,
} from "../modules/auth/setup/setup-storage.ts";
import { createChatPushSource } from "../modules/chat/index.ts";
import { createEnrollmentAudienceService } from "../modules/commerce/index.ts";
import {
  createInvoiceService,
  invoiceStorage,
} from "../modules/commerce/invoices/invoice.service.ts";
import { createInvoiceAttachmentResolver } from "../modules/commerce/invoices/invoice-email-attachment.ts";
import { createCertificateNotificationHooks } from "../modules/certificates/certificate-notification-hooks.ts";
import {
  createNotificationProcessor,
  createPushPipeline,
} from "../modules/notifications/index.ts";
import { createWorkshopInviteBuilder } from "../modules/workshops/workshop-invites.ts";
import {
  forgetWorkshopReminder,
  isCancelledMeeting,
  listAllLearnerUserIds,
  isWorkshopReminderCurrent,
  listWorkshopAudienceUserIds,
} from "../modules/workshops/workshop-audience.ts";
import { listPlatformPermissionHolderIds } from "../modules/authorization/authorization.repository.ts";
import { createMarketingSender } from "../modules/marketing/marketing-sender.ts";
import { createServices } from "../services/index.ts";
import { createEmailService } from "@veolms/services/email";
import { isChatUnread } from "../modules/whatsapp-chats/chats.repository.ts";
import { noteCourseCompletion } from "../modules/learning-progress/course-completions.ts";

const database = createDatabase(config.DATABASE_URL, {
  applicationName: "veolms-notification-worker",
});
const app = Fastify({ logger });
const email = createEmailService({
  logger: app.log,
  config: {
    transport: config.EMAIL_TRANSPORT,
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    user: config.SMTP_USER,
    pass: config.SMTP_PASS,
    from: config.EMAIL_FROM,
    replyTo: config.EMAIL_REPLY_TO,
    ratePerSecond: config.EMAIL_RATE_PER_SECOND,
  },
});

try {
  const auth = createAuthService({ database });
  const audience = createEnrollmentAudienceService({ database });
  // The purchase email carries the order's invoice, read from (or stored
  // to) the bucket the API keeps invoices in.
  await loadSavedStorage(database, app.log);
  const services = createServices({ config, logger: app.log });
  const { storage } = services;
  const certificateHooks = createCertificateNotificationHooks({
    database,
    services,
    logger: app.log,
    invoices: createInvoiceAttachmentResolver(
      createInvoiceService({
        database,
        get storage() {
          return invoiceStorage(storage);
        },
      }),
    ),
  });
  const processor = createNotificationProcessor({
    database,
    email,
    logger: app.log,
    config,
    marketing: createMarketingSender({
      database,
      email,
      logger: app.log,
      config,
    }),
    push: createPushPipeline({
      database,
      logger: app.log,
      config,
      sessions: createSessionService({ database }),
    }),
    chat: createChatPushSource({
      database,
      groupMaxMembers: config.CHAT_PUSH_GROUP_MAX_MEMBERS,
      storage: storage,
    }),
    calendarInvites: createWorkshopInviteBuilder({
      database,
      from: config.EMAIL_FROM,
    }),
    attachments: certificateHooks.attachments,
    handlers: {
      listActiveCourseRecipientUserIds: (courseId) =>
        audience.listActiveUserIdsForCourse(courseId),
      // A finished lesson may complete a course's certificate share.
      autoIssueCertificate: certificateHooks.autoIssueCertificate,
      noteCourseCompletion: (userId, courseId) =>
        noteCourseCompletion(database, userId, courseId),
      quizNotificationsEnabled: async (courseId) =>
        (
          await database
            .selectFrom("course_settings")
            .select("quiz_notifications_enabled")
            .where("course_id", "=", courseId)
            .executeTakeFirst()
        )?.quiz_notifications_enabled === true,
      listWorkshopRegistrantUserIds: (workshopId, before) =>
        listWorkshopAudienceUserIds(
          database,
          workshopId,
          (courseId) => audience.listActiveUserIdsForCourse(courseId),
          before,
        ),
      isWorkshopReminderCurrent: (reminder) =>
        isWorkshopReminderCurrent(database, reminder),
      forgetWorkshopReminder: (claim) =>
        forgetWorkshopReminder(database, claim),
      isCancelledMeeting: (workshopId) =>
        isCancelledMeeting(database, workshopId),
      listAllLearnerUserIds: () => listAllLearnerUserIds(database),
      listPermissionHolderUserIds: (permissionKey) =>
        listPlatformPermissionHolderIds(database, permissionKey),
      isWhatsAppChatUnread: (chatId) => isChatUnread(database, chatId),
    },
    recipients: {
      findRecipient: async (userId) => {
        const user = await auth.findUserByIdForNotification(userId);
        return user
          ? {
              id: user.id,
              email: user.email,
              isDeleted: user.is_deleted,
              calendarInvites: user.calendar_invites,
            }
          : undefined;
      },
      findRecipients: (userIds) =>
        auth.listNotificationRecipientsByIds(userIds),
    },
  });
  const isWatch = process.argv.includes("--watch");
  if (isWatch) {
    process.stdout.write(
      `${JSON.stringify({ job: "notification-worker", status: "watching", intervalSeconds: 3 })}\n`,
    );
    let running = true;
    const onSignal = () => {
      running = false;
    };
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
    // Its timer is unref'd, so it ends with the loop.
    followSavedStorage({ database, storage, logger: app.log });

    while (running) {
      const result = await processor.process();
      if (
        result.outbox.processed > 0 ||
        result.email.sent > 0 ||
        (result.push?.sent ?? 0) > 0 ||
        result.outbox.failed > 0
      ) {
        process.stdout.write(
          `${JSON.stringify({
            job: "notification-worker",
            ...result,
            timestamp: new Date().toISOString(),
          })}\n`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  } else {
    const result = await processor.process();
    process.stdout.write(
      `${JSON.stringify({ job: "notification-worker", ...result })}\n`,
    );
    if (
      result.outbox.failed > 0 ||
      result.email.failed > 0 ||
      (result.push?.failed ?? 0) > 0
    ) {
      process.exitCode = 2;
    }
  }
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({
      job: "notification-worker",
      error: error instanceof Error ? error.message : "Unknown worker error",
    })}\n`,
  );
  process.exitCode = 1;
} finally {
  await email.close();
  await app.close();
  await database.destroy();
}
