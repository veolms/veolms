import type { ServerConfig } from "@veolms/config";
import type { PaymentGateways } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { S3StorageService } from "@veolms/storage";
import type { FastifyBaseLogger } from "fastify";

import {
  createEmailService,
  type EmailService,
  type EmailTransportConfig,
} from "./email/index.ts";
import {
  createSmsService,
  type SmsService,
  type SmsTransportConfig,
} from "./sms/index.ts";
import { createWhatsAppClient, type WhatsAppClient } from "./whatsapp/index.ts";
import {
  createVideoDispatchService,
  type VideoDispatchService,
} from "./video/index.ts";
import {
  createAnalyticsEventBus,
  type AnalyticsEventBus,
} from "./analytics-events.ts";
import { createPaymentGateways } from "./payment/index.ts";
import {
  createMediaImportRegistry,
  type MediaImportRegistry,
} from "./media-import/index.ts";
import {
  createCourseStaticPageRefreshService,
  type CourseStaticPageRefreshService,
} from "./course-static-pages/index.ts";

export * from "./analytics-events.ts";
export * from "./email/index.ts";
export * from "./sms/index.ts";
export * from "./whatsapp/index.ts";
export * from "./payment/index.ts";
export * from "./video/index.ts";
export * from "./course-static-pages/index.ts";
export * from "./cdn/index.ts";
export * from "./media-import/index.ts";
export * from "./utils/secure-compare.ts";

/** Every outbound-integration service, injected into routes as one unit. */
export interface AppServices {
  email: EmailService;
  sms: SmsService;
  /** WhatsApp Cloud API (console mode when no number ID/token is set). */
  whatsapp: WhatsAppClient;
  storage: S3StorageService;
  videoDispatch: VideoDispatchService;
  /** Every payment gateway that is set up (see payment/gateway.factory.ts). */
  paymentGateways: PaymentGateways;
  config: ServerConfig;
  courseStaticPages?: CourseStaticPageRefreshService;
  /** Facts the API announces as they happen, for plugins to listen to. */
  analyticsEvents: AnalyticsEventBus;
  /** How imported (YouTube) videos are packaged; plugins may replace it. */
  mediaImport: MediaImportRegistry;
}

export interface CreateServicesOptions {
  config: ServerConfig;
  logger: FastifyBaseLogger;
  /**
   * The API's database. Only the "worker" video dispatch strategy uses it
   * (to NOTIFY the built-in media workers); optional so CLIs and tests that
   * never queue a video need not pass it.
   */
  database?: Kysely<Database>;
}

function resolveSmsTransport(config: ServerConfig): "http" | "console" {
  if (config.SMS_PROVIDER === "console") {
    return "console";
  }
  const hasMsg91 = Boolean(config.MSG91_AUTH_KEY && config.MSG91_TEMPLATE_ID);
  const hasPrimary = Boolean(
    config.SMS_PRIMARY_KEY && config.SMS_PRIMARY_SECRET,
  );
  const hasBackup = Boolean(config.SMS_BACKUP_SID && config.SMS_BACKUP_TOKEN);
  return hasMsg91 || hasPrimary || hasBackup ? "http" : "console";
}

/**
 * Composition root for services. Construction is centralised here so routes
 * receive ready-built collaborators and never reach for config themselves.
 */
export function createServices({
  config,
  logger,
  database,
}: CreateServicesOptions): AppServices {
  const smsTransport = resolveSmsTransport(config);

  if (config.NODE_ENV === "production") {
    if (config.EMAIL_TRANSPORT === "console") {
      logger.warn(
        "EMAIL_TRANSPORT is 'console' in production; no email will be delivered",
      );
    }
    if (smsTransport === "console") {
      logger.warn(
        "No SMS gateway credentials configured (MSG91, Vonage, or Twilio); no SMS will be delivered",
      );
    }
  }
  if (
    config.WHATSAPP_OTP_ENABLED &&
    !(config.WHATSAPP_PHONE_NUMBER_ID && config.WHATSAPP_ACCESS_TOKEN)
  ) {
    logger.warn(
      "WHATSAPP_OTP_ENABLED is on but WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN are not set; WhatsApp codes are only logged",
    );
  }

  const emailConfig: EmailTransportConfig = {
    transport: config.EMAIL_TRANSPORT,
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    user: config.SMTP_USER,
    pass: config.SMTP_PASS,
    from: config.EMAIL_FROM,
    replyTo: config.EMAIL_REPLY_TO,
    ratePerSecond: config.EMAIL_RATE_PER_SECOND,
  };

  const smsConfig: SmsTransportConfig = {
    provider: config.SMS_PROVIDER,
    transport: smsTransport,
    senderId: config.ACADEMY_NAME,
    msg91: {
      authKey: config.MSG91_AUTH_KEY,
      templateId: config.MSG91_TEMPLATE_ID,
      apiUrl: config.MSG91_API_URL,
    },
    primaryUrl: config.SMS_PRIMARY_URL,
    primaryKey: config.SMS_PRIMARY_KEY,
    primarySecret: config.SMS_PRIMARY_SECRET,
    backupUrl: config.SMS_BACKUP_URL,
    backupSid: config.SMS_BACKUP_SID,
    backupToken: config.SMS_BACKUP_TOKEN,
    backupFrom: config.SMS_BACKUP_FROM,
  };

  return {
    analyticsEvents: createAnalyticsEventBus(),
    mediaImport: createMediaImportRegistry(),
    email: createEmailService({
      logger,
      config: emailConfig,
    }),
    sms: createSmsService({
      logger,
      config: smsConfig,
    }),
    whatsapp: createWhatsAppClient({
      logger,
      settings: {
        phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID,
        accessToken: config.WHATSAPP_ACCESS_TOKEN,
        graphVersion: config.WHATSAPP_GRAPH_VERSION,
        graphBaseUrl: config.WHATSAPP_GRAPH_BASE_URL,
      },
    }),
    storage: new S3StorageService({
      endpoint: config.STORAGE_ENDPOINT,
      publicBaseUrl: config.CDN_URL,
      cdnSigningSecret: config.CDN_SIGNING_SECRET,
      cdnTokenTtlSeconds: config.CDN_TOKEN_TTL_SECONDS,
      cdnHlsTokenTtlSeconds: config.CDN_HLS_TOKEN_TTL_SECONDS,
      cdnPublicFolders: config.CDN_PUBLIC_FOLDERS,
      requireVisibilityPrefix: true,
      region: config.STORAGE_REGION,
      accessKeyId: config.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: config.STORAGE_SECRET_ACCESS_KEY,
      bucket: config.STORAGE_BUCKET,
      secondaryBucket: config.STORAGE_BUCKET_V2,
      secondaryBucketPrefixes: config.CDN_V2_PREFIXES,
      forcePathStyle: config.STORAGE_FORCE_PATH_STYLE,
    }),
    videoDispatch: createVideoDispatchService({
      strategy: config.VIDEO_DISPATCH_STRATEGY,
      config,
      logger,
      triggerUrl: config.FLEET_MANAGER_TRIGGER_URL,
      lambdaName: config.PROBE_LAMBDA_NAME || config.FLEET_MANAGER_LAMBDA_NAME,
      database,
    }),
    config,
    paymentGateways: createPaymentGateways(config),
    courseStaticPages: createCourseStaticPageRefreshService({
      githubToken: config.COURSE_STATIC_REFRESH_GITHUB_TOKEN,
      repository: config.COURSE_STATIC_REFRESH_REPOSITORY,
      ref: config.COURSE_STATIC_REFRESH_REF,
      workflow: config.COURSE_STATIC_REFRESH_WORKFLOW,
      logger,
    }),
  };
}
