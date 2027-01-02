import type { FastifyInstance } from "fastify";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { runBackgroundScopes } from "@veolms/api-core";
import { config } from "./config.ts";
import type { AppServices } from "./services/index.ts";
import { systemClock, type Clock } from "./lib/clock.ts";
import { removeFilesOfDeletedAccounts } from "./modules/account-closing/account-deletion-files.ts";
import { followSavedStorage } from "./modules/auth/setup/setup-storage.ts";
import {
  createAuthService,
  createSessionService,
} from "./modules/auth/index.ts";
import { createEnrollmentAudienceService } from "./modules/commerce/index.ts";
import { createPaymentWorker } from "./modules/commerce/fulfillment/payment.worker.ts";
import {
  BackgroundPaymentEventQueue,
  type PaymentEventQueue,
} from "./modules/commerce/webhooks/payment-event.queue.ts";
import { CommerceFulfillmentScheduler } from "./modules/commerce/fulfillment/fulfillment.scheduler.ts";
import { LearningReminderWorker } from "./modules/learning-progress/learning-reminder.worker.ts";
import { liveServiceFor } from "./modules/live/live.factory.ts";
import { WorkshopReminderWorker } from "./modules/workshops/workshop-reminder.worker.ts";
import { createWorkshopsService } from "./modules/workshops/workshops.service.ts";
import { createMarketingSender } from "./modules/marketing/marketing-sender.ts";
import {
  createMediaService,
  type MediaService,
} from "./modules/media/media.service.ts";
import { createAuthorizationService } from "./modules/authorization/authorization.service.ts";
import { createWorkshopInviteBuilder } from "./modules/workshops/workshop-invites.ts";
import {
  forgetWorkshopReminder,
  isCancelledMeeting,
  listAllLearnerUserIds,
  isWorkshopReminderCurrent,
  listWorkshopAudienceUserIds,
} from "./modules/workshops/workshop-audience.ts";
import { listPlatformPermissionHolderIds } from "./modules/authorization/authorization.repository.ts";
import { findIdsMentionedInCourseContent } from "./modules/courses/curriculum/course-content-reference.service.ts";
import { createDiscussionUploadStore } from "./modules/discussion-uploads/index.ts";
import { createAttachmentsRepository } from "./modules/learning/discussions/attachments/attachments.repository.ts";
import { createAttachmentsService } from "./modules/learning/discussions/attachments/attachments.service.ts";
import {
  createNotificationProcessor,
  createPushPipeline,
  getPushDeliveryBacklog,
} from "./modules/notifications/index.ts";
import {
  createChatPushSource,
  createChatRetention,
  createScheduledMessages,
} from "./modules/chat/index.ts";
import { createTaskReminders } from "./modules/tasks/tasks.reminder.ts";
import { createStorageService } from "./modules/storage/index.ts";
import {
  purgeOldVisits,
  VISITS_PAST_KEEPING,
} from "./modules/campaign-tracking/index.ts";
import { createWhatsAppService } from "./modules/whatsapp/index.ts";
import {
  createWhatsAppCampaignSender,
  createWhatsAppMarketingContext,
  createWhatsAppMarketingWebhookListener,
} from "./modules/whatsapp-marketing/index.ts";
import { startYoutubeImportWorker } from "./modules/media/youtube-import/youtube-import.worker.ts";
import { startQuestionJobsWorker } from "./modules/question-ai/question-jobs.worker.ts";
import { startLessonSearchWorker } from "./modules/courses/lesson-search/lesson-search.worker.ts";
import { startWrittenGradingWorker } from "./modules/quizzes/grading/written-grading.worker.ts";
import { startCodeCheckWorker } from "./modules/coding-practice/check/check.worker.ts";
import { learnerCheckOptions } from "./modules/coding-practice/check/check-options.ts";
import { createLearnerService } from "./modules/coding-practice/learner/learner.service.ts";
import { createAuthContext } from "./modules/auth/shared/auth.context.ts";
import { createAccessService } from "./modules/access/access.service.ts";
import { createCourseService } from "./modules/courses/course/course.service.ts";
import { createLearningActivityCredit } from "./modules/learning-progress/index.ts";
import {
  noteCourseCompletion,
  startCourseCompletionFill,
} from "./modules/learning-progress/course-completions.ts";
import { webhookAddressCheck } from "./modules/outgoing-webhooks/webhook-address.ts";
import { getOutgoingWebhookGauge } from "./modules/outgoing-webhooks/webhook-upkeep.repository.ts";
import { createWebhookWorker } from "./modules/outgoing-webhooks/webhook-worker.ts";
import type { RoutePluginOptions } from "./lib/route-plugin.ts";
import { getYoutubeImportTools } from "./modules/media/youtube-import/youtube-import.tools.ts";
import { getHeroVideoReadyWatch } from "./modules/home/home-hero-video-ready.ts";
import {
  createInvoiceService,
  invoiceStorage,
} from "./modules/commerce/invoices/invoice.service.ts";
import { createInvoiceAttachmentResolver } from "./modules/commerce/invoices/invoice-email-attachment.ts";
import { createCertificateNotificationHooks } from "./modules/certificates/certificate-notification-hooks.ts";
import { getCacheStats } from "@veolms/api-core";
import { getDatabasePoolMetrics } from "@veolms/database";
import * as webhookRepo from "./modules/commerce/webhooks/webhook.repository.ts";
import * as outboxRepo from "./events/outbox.repository.ts";
import * as notificationRepo from "./modules/notifications/notifications.repository.ts";
import { isChatUnread } from "./modules/whatsapp-chats/chats.repository.ts";

export interface BackgroundJobsOptions {
  database: Kysely<Database>;
  services: AppServices;
  clock?: Clock;
}

/**
 * Centralized bootstrap for every commerce background poller.
 *
 * Both of these used to be started as a side effect of registering an
 * unrelated route plugin (payment.routes.ts for the fulfillment scheduler,
 * webhooks/webhook.routes.ts for the payment event queue) — `onClose` hooks
 * were present so nothing leaked on shutdown, but neither filename suggests
 * "this is where a background poller starts," making it easy to lose track
 * of during a future route refactor. Starting and owning shutdown for both
 * here, called once from app.ts, makes this the one obvious place to look.
 *
 * Returns the payment event queue so webhook.routes.ts can enqueue directly
 * into this already-running instance instead of constructing a second one —
 * the queue isn't purely a background job, its `enqueue()` is also called
 * synchronously from the webhook HTTP handler's request path.
 */
export function registerBackgroundJobs(
  app: FastifyInstance,
  { database, services, clock = systemClock }: BackgroundJobsOptions,
): PaymentEventQueue {
  const paymentWorker = createPaymentWorker({
    database,
    logger: app.log,
    // With the gateway, an extra payment is refunded as soon as its event
    // is processed rather than on the scheduler's next pass.
    paymentGateways: services.paymentGateways,
  });

  const paymentEventQueue = new BackgroundPaymentEventQueue({
    database,
    paymentGateways: services.paymentGateways,
    logger: app.log,
    handler: async (event) => {
      await paymentWorker.processPaymentJob(event);
    },
  });
  paymentEventQueue.start();

  const fulfillmentScheduler = new CommerceFulfillmentScheduler({
    database,
    paymentGateways: services.paymentGateways,
    logger: app.log,
  });
  fulfillmentScheduler.start();

  const learningReminderWorker = new LearningReminderWorker({
    database,
    logger: app.log,
    clock,
  });
  learningReminderWorker.start();

  const mediaService = createMediaService({ database, services });
  const stopVideoCheck = startVideoCheck(app, mediaService);

  const workshopsService = createWorkshopsService({
    database,
    mediaService,
    authorization: createAuthorizationService(database),
    paymentGateways: services.paymentGateways,
  });
  const live = liveServiceFor(app, { database, services });
  const workshopReminderWorker = new WorkshopReminderWorker({
    database,
    logger: app.log,
    markReadyRecordings: (now) => workshopsService.markReadyRecordings(now),
    closeCancelledRooms: () => live.closeCancelledRooms(),
  });
  workshopReminderWorker.start();

  const stopNotificationLoop = config.NOTIFICATION_INLINE_WORKER
    ? startInlineNotificationLoop(app, database, services)
    : null;

  const stopHeartbeat =
    config.OPS_HEARTBEAT_SECONDS > 0 ? startOpsHeartbeat(app, database) : null;

  const stopDiscussionUploadPurge =
    config.DISCUSSION_UPLOAD_PURGE_INTERVAL_HOURS > 0
      ? startDiscussionUploadPurge(app, database, services)
      : null;

  const stopInvoicePdfJob = startInvoicePdfJob(app, database, services);

  const stopChatRetention =
    config.CHAT_ENABLED && config.CHAT_RETENTION_INTERVAL_HOURS > 0
      ? startChatRetention(app, database, services)
      : null;

  const stopChatTaskReminders =
    config.CHAT_ENABLED && config.CHAT_TASK_REMINDERS
      ? startTaskReminders(app, database)
      : null;

  const stopScheduledMessages = config.CHAT_ENABLED
    ? startScheduledMessages(app, database)
    : null;

  // WhatsApp webhook deliveries the request path did not finish, and the
  // 30-day clean-up. Only where Meta can reach us (an app secret is set).
  const stopWhatsAppSweep = config.WHATSAPP_APP_SECRET
    ? startWhatsAppSweep(app, database, services)
    : null;

  // WhatsApp offers: off unless an operator turns it on.
  const stopWhatsAppCampaigns = config.WHATSAPP_MARKETING_ENABLED
    ? startWhatsAppCampaigns(app, database, services)
    : null;

  const stopStorageRecount =
    config.STORAGE_RECOUNT_INTERVAL_MINUTES > 0
      ? startStorageRecount(app, database)
      : null;

  const stopVisitCleanup = startVisitCleanup(app, database);

  const stopDeletedAccountFiles = startDeletedAccountFiles(
    app,
    database,
    services,
  );

  // "Import from YouTube": off unless an operator turns it on, because it
  // downloads and packages video on this host.
  let stopYoutubeImportWorker: (() => Promise<void>) | null = null;
  if (config.YOUTUBE_IMPORT_ENABLED) {
    const youtubeImportTools = getYoutubeImportTools(services.config, app.log);
    // yt-dlp is found and updated now, not while the first video is checked.
    void youtubeImportTools.getYtDlp().catch((error: unknown) => {
      app.log.warn(
        { err: error, feature: "youtube-import" },
        "yt-dlp is not ready yet",
      );
    });
    stopYoutubeImportWorker = startYoutubeImportWorker({
      database,
      services,
      tools: youtubeImportTools,
      logger: app.log,
    });
  }

  // AI writing draft questions for a whole course, a lecture at a time.
  const stopQuestionJobsWorker = startQuestionJobsWorker({
    database,
    services,
    logger: app.log,
  });

  // The words of new subtitle files, for the search in the lesson list.
  const stopLessonSearchWorker = startLessonSearchWorker({
    database,
    services,
    logger: app.log,
  });

  // Written quiz answers whose AI scoring did not finish with the submit.
  const stopWrittenGradingWorker = startWrittenGradingWorker({
    database,
    services,
    logger: app.log,
  });

  // Lab attempts left "checking" by a restart or an outage.
  const auth = createAuthContext({
    database,
    services,
  } as unknown as RoutePluginOptions);
  const codingLearner = createLearnerService({
    database,
    getAcademyId: async () =>
      (await auth.setupService.getAcademy())?.id ?? null,
    authService: auth.authService,
    courseService: createCourseService({ database, services }),
    accessService: createAccessService(),
    activityCredit: createLearningActivityCredit({ database, clock }),
    ...learnerCheckOptions(app.log),
  });
  const codeCheckWorker = startCodeCheckWorker({
    database,
    logger: app.log,
    finish: codingLearner.finishPendingCheck,
  });

  // The static home page is built again once the video chosen for its hero
  // has been processed; a restart picks that watch up from the settings.
  const heroVideoReadyWatch = getHeroVideoReadyWatch({
    database,
    onReady: () => services.courseStaticPages?.requestHomePageRefresh(),
    logger: app.log,
  });
  void heroVideoReadyWatch.resume().catch((error: unknown) => {
    app.log.warn(
      { err: error, feature: "home-hero-video" },
      "Could not resume watching the hero video",
    );
  });

  const stopFollowingStorage = followSavedStorage({
    database,
    storage: services.storage,
    logger: app.log,
  });

  const stopCourseCompletionFill = startCourseCompletionFill({
    database,
    logger: app.log,
  });

  const webhookWorker = createWebhookWorker({
    database,
    logger: app.log,
    addressCheck: webhookAddressCheck(
      config.OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK,
    ),
    intervalSeconds: config.OUTGOING_WEBHOOKS_INTERVAL_SECONDS,
    sends: config.OUTGOING_WEBHOOKS_ENABLED,
  });
  if (config.OUTGOING_WEBHOOKS_INTERVAL_SECONDS > 0) webhookWorker.start();

  app.addHook("onClose", async () => {
    // Asked first: it needs its few seconds while the others stop.
    const webhooksStopped = webhookWorker.stop();
    stopFollowingStorage();
    heroVideoReadyWatch.stop();
    await paymentEventQueue.stop?.();
    // Awaited so an in-flight reconciliation cycle finishes before the
    // shared Kysely instance is destroyed right after these hooks.
    await fulfillmentScheduler.stop();
    await learningReminderWorker.stop();
    await workshopReminderWorker.stop();
    await stopNotificationLoop?.();
    await stopDiscussionUploadPurge?.();
    await stopInvoicePdfJob();
    await stopChatRetention?.();
    await stopChatTaskReminders?.();
    await stopScheduledMessages?.();
    await stopStorageRecount?.();
    await stopVisitCleanup();
    await stopDeletedAccountFiles();
    await stopVideoCheck();
    await stopWhatsAppSweep?.();
    await stopWhatsAppCampaigns?.();
    await stopYoutubeImportWorker?.();
    await stopQuestionJobsWorker();
    await stopLessonSearchWorker();
    await stopWrittenGradingWorker();
    await codeCheckWorker.stop();
    await stopCourseCompletionFill();
    await webhooksStopped;
    stopHeartbeat?.();
  });

  return paymentEventQueue;
}

const VIDEO_CHECK_INTERVAL_MS = 2 * 60_000;

/** Lesson videos whose "ready" from Veo Media never arrived. */
function startVideoCheck(
  app: FastifyInstance,
  mediaService: MediaService,
): () => Promise<void> {
  const stopping = new AbortController();
  let activeCycle: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (activeCycle) return;
    activeCycle = mediaService
      .checkWaitingVeoMediaVideos({ logger: app.log, signal: stopping.signal })
      .then((moved) => {
        if (moved > 0) {
          app.log.info(
            { job: "veo-media-check", moved },
            "Videos updated without their Veo Media event",
          );
        }
      })
      .catch((error: unknown) => {
        app.log.error(
          { err: error, job: "veo-media-check" },
          "Checking videos at Veo Media failed",
        );
      })
      .finally(() => {
        activeCycle = null;
      });
  }, VIDEO_CHECK_INTERVAL_MS);
  timer.unref();
  return async () => {
    stopping.abort();
    clearInterval(timer);
    await activeCycle;
  };
}

const WHATSAPP_SWEEP_JOB = "whatsapp-webhook-sweep";
const WHATSAPP_SWEEP_INTERVAL_MS = 60_000;
/** Left alone this long: the request that stored it is still on it. */
const WHATSAPP_SWEEP_GRACE_MS = 30_000;
const WHATSAPP_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Every minute, processes stored WhatsApp webhook deliveries that were not
 * processed right after they arrived (a restart, a failure); once a day,
 * deletes deliveries past their 30 days. Every API server runs it; rows are
 * locked, so no delivery is processed twice.
 */
function startWhatsAppSweep(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  const whatsapp = createWhatsAppService({
    database,
    services,
    logger: app.log,
    listener: createWhatsAppMarketingWebhookListener(),
  });
  let stopped = false;
  let activeCycle: Promise<void> | null = null;
  let lastPurge = 0;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        const processed = await whatsapp.processPendingEvents({
          olderThanMs: WHATSAPP_SWEEP_GRACE_MS,
        });
        if (processed > 0) {
          app.log.info(
            { job: WHATSAPP_SWEEP_JOB, processed },
            "Processed late WhatsApp webhook deliveries",
          );
        }
        if (Date.now() - lastPurge >= WHATSAPP_PURGE_INTERVAL_MS) {
          lastPurge = Date.now();
          const purged = await whatsapp.purgeOldEvents();
          if (purged.events > 0 || purged.messages > 0) {
            app.log.info(
              { job: WHATSAPP_SWEEP_JOB, ...purged },
              "Deleted old WhatsApp webhook deliveries and message records",
            );
          }
        }
      } catch (error) {
        app.log.error(
          { err: error, job: WHATSAPP_SWEEP_JOB },
          "WhatsApp webhook sweep failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const timer = setInterval(runCycle, WHATSAPP_SWEEP_INTERVAL_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeCycle;
  };
}

const WHATSAPP_CAMPAIGN_JOB = "whatsapp-campaigns";
const WHATSAPP_CAMPAIGN_INTERVAL_MS = 60_000;

/**
 * Every minute, sends the next batch of WhatsApp campaign messages. Every API
 * server runs it; an advisory lock lets one send at a time.
 */
function startWhatsAppCampaigns(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  const sender = createWhatsAppCampaignSender(
    createWhatsAppMarketingContext({ database, services, logger: app.log }),
  );
  let stopped = false;
  let activeCycle: Promise<void> | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        const sent = await sender.runOnce();
        if (sent > 0) {
          app.log.info(
            { job: WHATSAPP_CAMPAIGN_JOB, sent },
            "Sent WhatsApp campaign messages",
          );
        }
      } catch (error) {
        app.log.error(
          { err: error, job: WHATSAPP_CAMPAIGN_JOB },
          "WhatsApp campaign sending failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const timer = setInterval(runCycle, WHATSAPP_CAMPAIGN_INTERVAL_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeCycle;
  };
}

const CHAT_RETENTION_JOB = "chat-retention";
const CHAT_RETENTION_FIRST_RUN_MS = 5 * 60 * 1000;

/**
 * Chat retention on a timer (CHAT_RETENTION_INTERVAL_HOURS, default 6):
 * course-group messages past the platform's retention and the text of
 * messages deleted over 7 days ago, in small batches. Every instance runs
 * its own timer; that is safe (each batch only touches rows still there).
 */
function startChatRetention(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  const retention = createChatRetention(services.storage);
  let stopped = false;
  let activeCycle: Promise<void> | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        const result = await retention.run(database);
        app.log.info(
          { job: CHAT_RETENTION_JOB, ...result },
          "Chat retention complete",
        );
      } catch (error) {
        app.log.error(
          { err: error, job: CHAT_RETENTION_JOB },
          "Chat retention failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const first = setTimeout(runCycle, CHAT_RETENTION_FIRST_RUN_MS);
  first.unref();
  const timer = setInterval(
    runCycle,
    config.CHAT_RETENTION_INTERVAL_HOURS * 60 * 60 * 1000,
  );
  timer.unref();

  return async () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
    await activeCycle;
  };
}

const DELETED_ACCOUNT_FILES_JOB = "deleted-account-files";
const DELETED_ACCOUNT_FILES_INTERVAL_MS = 60 * 1000;

/** Every minute: files of accounts deleted for good are removed. */
function startDeletedAccountFiles(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  let stopped = false;
  let activeCycle: Promise<void> | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        const result = await removeFilesOfDeletedAccounts(
          database,
          services.storage,
        );
        if (result.failed > 0) {
          app.log.warn(
            { job: DELETED_ACCOUNT_FILES_JOB, ...result },
            "Some files of deleted accounts are still there; trying again",
          );
        }
      } catch (error) {
        app.log.error(
          { err: error, job: DELETED_ACCOUNT_FILES_JOB },
          "Removing files of deleted accounts failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const timer = setInterval(runCycle, DELETED_ACCOUNT_FILES_INTERVAL_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeCycle;
  };
}

const TASK_REMINDER_JOB = "task-reminders";
const TASK_REMINDER_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Every 10 minutes: once it is past 10:00 in India and the day's reminders
 * were not sent yet, queue them (see modules/tasks/tasks.reminder.ts). The database says
 * which server runs the day, so every instance may tick.
 */
function startTaskReminders(
  app: FastifyInstance,
  database: Kysely<Database>,
): () => Promise<void> {
  const reminders = createTaskReminders();
  let stopped = false;
  let activeCycle: Promise<void> | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        const queued = await reminders.run(database);
        if (queued > 0) {
          app.log.info(
            { job: TASK_REMINDER_JOB, queued },
            "Task reminders queued",
          );
        }
      } catch (error) {
        app.log.error(
          { err: error, job: TASK_REMINDER_JOB },
          "Task reminders failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const timer = setInterval(runCycle, TASK_REMINDER_INTERVAL_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeCycle;
  };
}

const SCHEDULED_MESSAGES_JOB = "chat-scheduled-messages";
const SCHEDULED_MESSAGES_INTERVAL_MS = 15_000;

/**
 * Every 15 seconds, and once right after the start: chat messages whose time
 * has come are sent (modules/chat/scheduled). Every instance may tick: each
 * message is claimed by one of them, and it can only be sent once.
 */
function startScheduledMessages(
  app: FastifyInstance,
  database: Kysely<Database>,
): () => Promise<void> {
  const scheduled = createScheduledMessages(app, database);
  let stopped = false;
  let activeCycle: Promise<void> | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        await runBackgroundScopes(
          SCHEDULED_MESSAGES_JOB,
          () => scheduled.sendDue(() => stopped),
          scheduled.queue,
        );
      } catch (error) {
        app.log.error(
          { err: error, job: SCHEDULED_MESSAGES_JOB },
          "Sending messages for later failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const timer = setInterval(runCycle, SCHEDULED_MESSAGES_INTERVAL_MS);
  timer.unref();
  // What became due while no server ran does not wait for the first tick.
  app.addHook("onReady", async () => runCycle());

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeCycle;
  };
}

const STORAGE_RECOUNT_JOB = "storage-recount";
const STORAGE_RECOUNT_FIRST_RUN_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Learners' storage counts recomputed from their files (STORAGE_RECOUNT_
 * INTERVAL_MINUTES, default 60): those who uploaded in the last two days on
 * each run, everyone once a day. Triggers keep the counts as files come and
 * go; an unsent upload passing its one-day mark changes no row, so its
 * bytes stay counted until a recount. Every instance runs its own timer;
 * that is safe (each person's row is locked while recounted).
 */
function startStorageRecount(
  app: FastifyInstance,
  database: Kysely<Database>,
): () => Promise<void> {
  const storage = createStorageService({ database });
  let stopped = false;
  let activeCycle: Promise<void> | null = null;
  let lastFullRun = 0;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      const all = Date.now() - lastFullRun >= DAY_MS;
      try {
        const result = await storage.recountMany(all);
        if (all) lastFullRun = Date.now();
        app.log[result.corrected > 0 ? "info" : "debug"](
          { job: STORAGE_RECOUNT_JOB, all, ...result },
          "Storage recount complete",
        );
      } catch (error) {
        app.log.error(
          { err: error, job: STORAGE_RECOUNT_JOB },
          "Storage recount failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const first = setTimeout(runCycle, STORAGE_RECOUNT_FIRST_RUN_MS);
  first.unref();
  const timer = setInterval(
    runCycle,
    config.STORAGE_RECOUNT_INTERVAL_MINUTES * 60 * 1000,
  );
  timer.unref();

  return async () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
    await activeCycle;
  };
}

const VISIT_CLEANUP_JOB = "site-visit-cleanup";
const VISIT_CLEANUP_FIRST_RUN_MS = 10 * 60 * 1000;
const VISIT_CLEANUP_BATCH = 5_000;

/**
 * Once a day, deletes visits older than 13 months, a few thousand at a time.
 * Every instance runs its own timer; that is safe (each batch only removes
 * rows still there).
 */
function startVisitCleanup(
  app: FastifyInstance,
  database: Kysely<Database>,
): () => Promise<void> {
  let stopped = false;
  let activeCycle: Promise<void> | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        await runBackgroundScopes(
          VISIT_CLEANUP_JOB,
          async () => {
            let deleted: number;
            do {
              deleted = await purgeOldVisits(database, VISIT_CLEANUP_BATCH);
            } while (!stopped && deleted === VISIT_CLEANUP_BATCH);
          },
          { table: "site_visits", due: VISITS_PAST_KEEPING },
        );
      } catch (error) {
        app.log.error(
          { err: error, job: VISIT_CLEANUP_JOB },
          "Visit clean-up failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const first = setTimeout(runCycle, VISIT_CLEANUP_FIRST_RUN_MS);
  first.unref();
  const timer = setInterval(runCycle, DAY_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
    await activeCycle;
  };
}

const INVOICE_PDF_JOB = "invoice-pdf";
const INVOICE_PDF_INTERVAL_MS = 10_000;
/** Most PDFs one run makes; the rest wait for the next run. */
const INVOICE_PDF_BATCH = 20;
/**
 * How far back the job looks. Older orders (and students brought over from
 * another platform) get their PDF on their first download instead.
 */
const INVOICE_PDF_LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000;
/** The longest an order whose PDF keeps failing waits between tries. */
const INVOICE_PDF_RETRY_MAX_MS = 60 * 60 * 1000;

/**
 * Makes each paid order's invoice PDF shortly after payment and keeps it in
 * object storage, where downloads are served from. Payment itself never
 * waits for, or fails on, the PDF: a run that fails leaves the order for the
 * next run, and a download makes the PDF if it is still missing.
 *
 * Each API instance runs its own timer. That is safe: an order made twice
 * at once is the same file written to the same place.
 *
 * Without object storage a run does nothing; it can be connected later.
 *
 * Returns an async stop function that waits for a run under way.
 */
function startInvoicePdfJob(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  if (!invoiceStorage(services.storage)) {
    app.log.info(
      { job: INVOICE_PDF_JOB },
      "Invoice PDFs are not stored: no object storage credentials; each download makes the PDF instead",
    );
  }
  const invoices = createInvoiceService({
    database,
    get storage() {
      return invoiceStorage(services.storage);
    },
  });
  let stopped = false;
  let activeCycle: Promise<void> | null = null;
  // An order whose PDF failed waits before it is tried again, longer after
  // each failure, so one that keeps failing neither fills the log nor takes
  // a place in every run.
  const retries = new Map<string, { failures: number; notBefore: number }>();

  const runCycle = () => {
    if (stopped || activeCycle) return;
    activeCycle = (async () => {
      try {
        const now = Date.now();
        for (const [orderId, retry] of retries) {
          // Past the lookback the job no longer sees the order anyway.
          if (retry.notBefore < now - INVOICE_PDF_LOOKBACK_MS) {
            retries.delete(orderId);
          }
        }
        const result = await invoices.issuePendingInvoicePdfs({
          paidSince: new Date(now - INVOICE_PDF_LOOKBACK_MS),
          limit: INVOICE_PDF_BATCH,
          excludeOrderIds: [...retries]
            .filter(([, retry]) => retry.notBefore > now)
            .map(([orderId]) => orderId),
        });
        if (result.issued > 0) {
          app.log.info(
            { job: INVOICE_PDF_JOB, issued: result.issued },
            "Invoice PDFs made",
          );
        }
        for (const { orderId, error } of result.failures) {
          const failures = (retries.get(orderId)?.failures ?? 0) + 1;
          retries.set(orderId, {
            failures,
            notBefore:
              Date.now() +
              Math.min(INVOICE_PDF_RETRY_MAX_MS, 60_000 * 2 ** (failures - 1)),
          });
          app.log.warn(
            { err: error, job: INVOICE_PDF_JOB, orderId, failures },
            "Invoice PDF could not be made; it will be tried again",
          );
        }
      } catch (error) {
        app.log.error(
          { err: error, job: INVOICE_PDF_JOB },
          "Invoice PDF run failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
  };

  const timer = setInterval(runCycle, INVOICE_PDF_INTERVAL_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeCycle;
  };
}

const DISCUSSION_UPLOAD_PURGE_JOB = "discussion-upload-retention";
const DISCUSSION_UPLOAD_PURGE_FIRST_RUN_MS = 30_000;
/** The most uploads one run removes; the script's own default. */
const DISCUSSION_UPLOAD_PURGE_LIMIT = 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Removes discussion uploads that were never attached to a post, on a timer.
 *
 * The work is the `purge:discussion-uploads` script's (jobs/
 * discussion-upload-retention.ts) with `--apply`, under the same rules: an
 * upload goes only when it is unattached, older than
 * DISCUSSION_UPLOAD_ORPHAN_RETENTION_DAYS, and mentioned by no post, note,
 * lesson or course text. Nothing scheduled that script, so those uploads
 * were kept for good.
 *
 * Off unless DISCUSSION_UPLOAD_PURGE_INTERVAL_HOURS is set: this deletes
 * stored files, so an operator turns it on. Each API instance runs its own
 * timer. That is safe: an upload's row is marked removed first, and only
 * while it is still unattached, so two instances cannot both take one.
 *
 * Returns an async stop function that waits for a run under way.
 */
function startDiscussionUploadPurge(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  const attachments = createAttachmentsService(
    createAttachmentsRepository(),
    createDiscussionUploadStore(services.storage),
    services.storage,
  );
  const intervalHours = config.DISCUSSION_UPLOAD_PURGE_INTERVAL_HOURS;
  const retentionDays = config.DISCUSSION_UPLOAD_ORPHAN_RETENTION_DAYS;
  let stopped = false;
  let activeCycle: Promise<void> | null = null;
  let warnedNoStorage = false;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    // As in the script: without storage credentials the upload store works on
    // the local disk only, and a deployment would record uploads as removed
    // while their files stayed in the bucket. Storage may be connected later.
    if (
      config.NODE_ENV === "production" &&
      !(config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY)
    ) {
      if (!warnedNoStorage) {
        app.log.warn(
          { job: DISCUSSION_UPLOAD_PURGE_JOB },
          "Discussion upload purge skipped: it needs the object storage credentials (STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY)",
        );
        warnedNoStorage = true;
      }
      return;
    }
    const cycle = (async () => {
      try {
        const result = await attachments.purgeAbandonedUploads(database, {
          olderThan: new Date(Date.now() - retentionDays * 24 * HOUR_MS),
          apply: true,
          limit: DISCUSSION_UPLOAD_PURGE_LIMIT,
          findReferencedElsewhere: (attachmentIds) =>
            findIdsMentionedInCourseContent(database, attachmentIds),
        });
        // `failed` uploads could not be removed; they are tried again on
        // the next run.
        app.log[result.failed > 0 ? "warn" : "info"](
          { job: DISCUSSION_UPLOAD_PURGE_JOB, retentionDays, ...result },
          "Discussion upload purge complete",
        );
      } catch (error) {
        app.log.error(
          { err: error, job: DISCUSSION_UPLOAD_PURGE_JOB },
          "Discussion upload purge failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
    activeCycle = cycle;
  };

  app.log.info(
    { job: DISCUSSION_UPLOAD_PURGE_JOB, intervalHours, retentionDays },
    "Starting discussion upload purge (set DISCUSSION_UPLOAD_PURGE_INTERVAL_HOURS=0 to disable)",
  );
  // First run shortly after startup, off the boot hot path.
  const initialTimer = setTimeout(
    runCycle,
    DISCUSSION_UPLOAD_PURGE_FIRST_RUN_MS,
  );
  initialTimer.unref();
  const timer = setInterval(runCycle, intervalHours * HOUR_MS);
  timer.unref();

  return async () => {
    stopped = true;
    clearTimeout(initialTimer);
    clearInterval(timer);
    await activeCycle;
  };
}

/**
 * Periodic one-line ops gauge: pool saturation, queue depths and caches.
 *
 * The audit's biggest production unknowns were exactly these numbers —
 * pool starvation queued requests invisibly, and a growing webhook or
 * outbox backlog had no signal anywhere. One structured log line per
 * interval makes them greppable/alertable without adding a metrics stack.
 */
function startOpsHeartbeat(
  app: FastifyInstance,
  database: Kysely<Database>,
): () => void {
  const intervalMs = config.OPS_HEARTBEAT_SECONDS * 1000;
  let running = false;

  const beat = async () => {
    if (running) return;
    running = true;
    try {
      const [webhookQueue, outbox, emailBacklog, pushBacklog, webhooks] =
        await Promise.all([
          webhookRepo.getWebhookQueueDepth(database),
          outboxRepo.getOutboxDepth(database),
          notificationRepo.getEmailDeliveryBacklog(database),
          getPushDeliveryBacklog(database),
          getOutgoingWebhookGauge(database),
        ]);
      app.log.info(
        {
          job: "ops-heartbeat",
          pools: getDatabasePoolMetrics(),
          caches: getCacheStats(),
          webhookQueue,
          outbox,
          emailBacklog,
          pushBacklog,
          outgoingWebhooks: webhooks,
        },
        "Ops heartbeat",
      );
    } catch (error) {
      app.log.warn(
        { err: error, job: "ops-heartbeat" },
        "Ops heartbeat failed",
      );
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * Runs the notification outbox/email processor inside the API process.
 *
 * The processor also exists as a standalone script (`notifications:process`
 * / `notifications:watch`), but nothing in the repository or the deploy
 * pipeline schedules it — so unless ops remembered to run it by hand, no
 * in-app notifications or emails were ever produced from the outbox. This
 * inline loop makes notification delivery work by default.
 *
 * Running it in every replica — or alongside a dedicated worker process —
 * is safe: outbox events and email deliveries are claimed with
 * FOR UPDATE SKIP LOCKED plus a lease, attempts count at claim time, and
 * every mark is fenced on the claim's lease. Deployments that prefer the
 * dedicated worker can set NOTIFICATION_INLINE_WORKER=false.
 *
 * Returns an async stop function that waits for an in-flight cycle, so
 * shutdown cannot hit the destroyed Kysely pool mid-batch.
 */
function startInlineNotificationLoop(
  app: FastifyInstance,
  database: Kysely<Database>,
  services: AppServices,
): () => Promise<void> {
  const auth = createAuthService({ database });
  const audience = createEnrollmentAudienceService({ database });
  const certificateHooks = createCertificateNotificationHooks({
    database,
    services,
    logger: app.log,
    invoices: createInvoiceAttachmentResolver(
      createInvoiceService({
        database,
        get storage() {
          return invoiceStorage(services.storage);
        },
      }),
    ),
  });
  const processor = createNotificationProcessor({
    database,
    email: services.email,
    logger: app.log,
    config,
    marketing: createMarketingSender({
      database,
      email: services.email,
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
      storage: services.storage,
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

  const intervalMs = config.NOTIFICATION_INLINE_INTERVAL_SECONDS * 1000;
  let stopped = false;
  let activeCycle: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;

  const runCycle = () => {
    if (stopped || activeCycle) return;
    const cycle = (async () => {
      try {
        const result = await processor.process();
        const didWork =
          result.outbox.processed +
            result.outbox.retried +
            result.outbox.failed +
            result.email.sent +
            result.email.retried +
            result.email.failed +
            (result.push
              ? result.push.sent +
                result.push.retried +
                result.push.failed +
                result.push.devicesRemoved
              : 0) >
          0;
        if (didWork) {
          app.log.info(
            { job: "notification-inline-worker", ...result },
            "Notification processing cycle complete",
          );
        }
      } catch (error) {
        app.log.error(
          { err: error, job: "notification-inline-worker" },
          "Notification processing cycle failed",
        );
      }
    })().finally(() => {
      activeCycle = null;
    });
    activeCycle = cycle;
  };

  app.log.info(
    { job: "notification-inline-worker", intervalSeconds: intervalMs / 1000 },
    "Starting inline notification worker (set NOTIFICATION_INLINE_WORKER=false to disable)",
  );
  runCycle();
  timer = setInterval(runCycle, intervalMs);
  timer.unref();

  return async () => {
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    await activeCycle;
  };
}
