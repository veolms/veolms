import type { AiConnection } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Transaction } from "kysely";
import { createOutboxService } from "../../../events/outbox.service.ts";

const outbox = createOutboxService();

/** Tells the person, in the app and by email, in the same transaction. */
export async function publishConnected(
  trx: Transaction<Database>,
  userId: string,
  connection: Pick<AiConnection, "id" | "appName" | "returnHost">,
): Promise<void> {
  await outbox.publish(trx, {
    type: "auth.ai_app_connected",
    version: 1,
    dedupeKey: `auth.ai_app_connected:${connection.id}`,
    occurredAt: new Date(),
    payload: {
      recipientUserId: userId,
      connectionId: connection.id,
      appName: connection.appName,
      returnHost: connection.returnHost,
    },
  });
}
