/**
 * "The WhatsApp chats changed": everyone who answers them is told over the
 * notification stream, and their open pages refetch.
 */
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { listPlatformPermissionHolders } from "../authorization/index.ts";
import { encodeNotificationSignal } from "../notifications/notification-signal.ts";
import {
  markLinkRead,
  publishSignal,
} from "../notifications/notifications.repository.ts";

/** A busy inbox signals often; who answers it changes rarely. */
const HOLDERS_TTL_MS = 60_000;
const cache = new WeakMap<Kysely<Database>, { ids: string[]; at: number }>();

export const WHATSAPP_PERMISSION = "whatsapp.answer";

async function holders(database: Kysely<Database>): Promise<string[]> {
  const known = cache.get(database);
  if (known && Date.now() - known.at < HOLDERS_TTL_MS) return known.ids;
  const ids = await listPlatformPermissionHolders(
    database,
    WHATSAPP_PERMISSION,
    200,
  );
  cache.set(database, { ids, at: Date.now() });
  return ids;
}

/** One of us read the chat: nobody's bell needs to say it any more. */
export async function clearWhatsAppNotices(
  database: Kysely<Database>,
  chatId: string,
): Promise<void> {
  await markLinkRead(
    database,
    await holders(database),
    "whatsapp.message_received",
    `/chat/whatsapp/${chatId}`,
  );
}

/** Call after the change has committed. Never throws: pages also refetch. */
export async function signalWhatsAppStaff(
  database: Kysely<Database>,
  logger?: FastifyBaseLogger,
): Promise<void> {
  try {
    for (const payload of encodeNotificationSignal(await holders(database))) {
      await publishSignal(database, payload);
    }
  } catch (error) {
    logger?.warn({ err: error }, "Could not signal the WhatsApp chats");
  }
}
