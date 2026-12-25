import { ORDER_SOURCE_DAYS } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import * as repository from "./campaign-tracking.repository.ts";

export const SOURCE_WINDOW_MS = ORDER_SOURCE_DAYS * 24 * 60 * 60 * 1000;

/**
 * Credits an order to the buyer's last visit that did not come directly, or
 * to "direct". Run when the order is made, and again when the buyer comes
 * back to it unpaid: what brought them back gets the credit.
 */
export async function recordOrderSource(
  database: DatabaseExecutor,
  {
    orderId,
    userId,
    visitorId,
    now,
  }: {
    orderId: string;
    userId: string;
    visitorId: string | null;
    now: Date;
  },
): Promise<void> {
  const visit = await repository.findSourceVisit(
    database,
    { userId, visitorId },
    new Date(now.getTime() - SOURCE_WINDOW_MS),
  );
  if (!visit) {
    await repository.saveDirectOrder(database, orderId);
    return;
  }
  const { created_at: visitedAt, ...source } = visit;
  await repository.saveOrderSource(database, {
    ...source,
    order_id: orderId,
    visited_at: visitedAt,
  });
}
