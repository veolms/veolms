/**
 * What the templates, the campaigns and the sender share: Meta's management
 * client, the number's details (kept for an hour), the daily quota and the
 * locked sign-in template.
 */
import type { Database } from "@veolms/database";
import {
  type AppServices,
  createWhatsAppManagementClient,
  type MetaNumberInfo,
  WhatsAppManagementError,
} from "@veolms/services";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import { countPeopleMessagedSince } from "./campaigns.repository.ts";
import { codesReserve, sendableNow, tierLimit } from "./whatsapp-limit.ts";

const NUMBER_INFO_TTL_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WhatsAppMarketingContextOptions {
  database: Kysely<Database>;
  services: AppServices;
  logger: FastifyBaseLogger;
}

export function createWhatsAppMarketingContext({
  database,
  services,
  logger,
}: WhatsAppMarketingContextOptions) {
  const meta = createWhatsAppManagementClient({
    logger,
    settings: {
      accessToken: config.WHATSAPP_ACCESS_TOKEN,
      businessAccountId: config.WHATSAPP_BUSINESS_ACCOUNT_ID,
      phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID,
      appId: config.WHATSAPP_APP_ID,
      graphVersion: config.WHATSAPP_GRAPH_VERSION,
      graphBaseUrl: config.WHATSAPP_GRAPH_BASE_URL,
    },
  });
  let cached: { info: MetaNumberInfo; at: number } | null = null;

  /** The number's details, or null when Meta can't be asked. */
  async function numberInfo(): Promise<MetaNumberInfo | null> {
    if (cached && Date.now() - cached.at < NUMBER_INFO_TTL_MS) {
      return cached.info;
    }
    if (!meta.configured) return null;
    try {
      cached = { info: await meta.getNumberInfo(), at: Date.now() };
      return cached.info;
    } catch (error) {
      if (error instanceof WhatsAppManagementError) return null;
      throw error;
    }
  }

  /** Today's limit, what is used of it and what offers may still take. */
  async function quota() {
    const info = await numberInfo();
    const limit = tierLimit(info?.messagingLimit);
    const used = await countPeopleMessagedSince(
      database,
      new Date(Date.now() - DAY_MS),
    );
    return {
      info,
      limit,
      used,
      reserve: codesReserve(limit, config.WHATSAPP_CODES_RESERVE),
      left: sendableNow(limit, config.WHATSAPP_CODES_RESERVE, used),
    };
  }

  return {
    database,
    services,
    logger,
    meta,
    numberInfo,
    quota,
  };
}

export type WhatsAppMarketingContext = ReturnType<
  typeof createWhatsAppMarketingContext
>;

/** Why a campaign whose template can't be loaded is paused. */
export const TEMPLATE_GONE =
  "This campaign's template is no longer available. Create a new campaign with another template.";

/** The sign-in code template: never changed or deleted from here. */
export const isLockedName = (name: string) =>
  name === config.WHATSAPP_OTP_TEMPLATE_NAME;

export function assertUnlocked(name: string): void {
  if (isLockedName(name)) {
    throw new AppError(
      409,
      "WHATSAPP_TEMPLATE_LOCKED",
      "This is the sign-in code template. It can't be changed or deleted here.",
    );
  }
}

/**
 * Meta's failure as an answer the screen can show (a 5xx message would be
 * replaced by a generic one).
 */
export async function askMeta<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof WhatsAppManagementError)) throw error;
    const status = {
      NOT_CONFIGURED: 409,
      AUTH_FAILED: 409,
      RATE_LIMITED: 429,
      REJECTED: 422,
      UNAVAILABLE: 409,
    }[error.code];
    throw new AppError(status, `WHATSAPP_${error.code}`, error.message);
  }
}
