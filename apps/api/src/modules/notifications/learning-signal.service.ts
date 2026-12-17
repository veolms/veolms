import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { encodeLearningSignal } from "./notification-signal.ts";
import { publishLearningSignal } from "./notifications.repository.ts";

export interface LearningSignalService {
  /**
   * Tells this learner's open notification streams that their progress in
   * the course moved (the extension's tree reads the outline again). Call it
   * after the change has committed. Best effort: it never fails the caller,
   * and a stream that missed it refetches when it reconnects.
   */
  changed(userId: string, courseId: string): void;
}

export function createLearningSignalService({
  database,
}: {
  database: Kysely<Database>;
}): LearningSignalService {
  return {
    changed(userId, courseId) {
      void (async () => {
        try {
          await publishLearningSignal(
            database,
            encodeLearningSignal(userId, courseId),
          );
        } catch {
          // See above.
        }
      })();
    },
  };
}
