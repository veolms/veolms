import type { Database } from "@veolms/database";
import type { FastifyInstance } from "fastify";
import { sql, type Kysely } from "kysely";

import { getChatRuntime } from "../shared/chat.runtime.ts";
import { SCHEDULED_DUE, SCHEDULED_TO_CLEAN } from "./scheduled.repository.ts";
import { createScheduledService } from "./scheduled.service.ts";

/** Messages sent later, for the timed job (background-jobs.ts). */
export function createScheduledMessages(
  app: FastifyInstance,
  database: Kysely<Database>,
) {
  const service = createScheduledService(getChatRuntime(app, database));
  return {
    sendDue: service.sendDue,
    queue: {
      table: "chat_scheduled_messages",
      due: sql`(${SCHEDULED_DUE} or ${SCHEDULED_TO_CLEAN})`,
    },
  };
}
