import { withLocalCommit, type Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { sharedBatchWriter } from "../../lib/batch-writer.ts";
import { recordTaps } from "./campaigns.repository.ts";

/** The app's one writer of taps on tracked buttons. */
export const tapWriter = (
  app: Parameters<typeof sharedBatchWriter>[0],
  database: Kysely<Database>,
) =>
  sharedBatchWriter<{ recipientId: string; at: Date }>(app, database, {
    name: "whatsapp-taps",
    write: (taps) =>
      withLocalCommit(database, (transaction) => recordTaps(transaction, taps)),
    logger: app.log,
  });
