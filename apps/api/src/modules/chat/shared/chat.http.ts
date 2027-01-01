import { normalizeIP } from "@fastify/rate-limit";
import { CHAT_ACCOUNT_HEADER } from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { config } from "../../../config.ts";
import { ChatErrors } from "./chat.errors.ts";

/** Per-user rate limit for a chat route (per process). */
export function perUser(max: number, timeWindow: string) {
  return {
    max,
    timeWindow,
    hook: "preHandler",
    keyGenerator: (request: FastifyRequest) =>
      request.user?.id ?? normalizeIP(request.ip),
  } as const;
}

/**
 * On every chat route. CHAT_ENABLED off: it answers 404, nothing is deleted.
 * A page still open for another account than the one signed in is refused
 * (see `CHAT_ACCOUNT_HEADER`).
 */
export async function requireChatEnabled(
  request: FastifyRequest,
): Promise<void> {
  if (!config.CHAT_ENABLED) throw ChatErrors.disabled();
  const account = request.headers[CHAT_ACCOUNT_HEADER];
  if (account && request.user && account !== request.user.id) {
    throw ChatErrors.otherAccount();
  }
}

export const chatTags = ["Chat"];
