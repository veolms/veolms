import type { CodingCheckedEvent } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import {
  encodeCodingSignal,
  encodeLearningSignal,
} from "./notification-signal.ts";
import {
  publishCodingSignal,
  publishLearningSignal,
} from "./notifications.repository.ts";

export interface LearningSignalService {
  /**
   * Tells this learner's open notification streams that their progress in
   * the course moved (the extension's tree reads the outline again). Call it
   * after the change has committed. Best effort: it never fails the caller,
   * and a stream that missed it refetches when it reconnects.
   */
  changed(userId: string, courseId: string): void;
  /**
   * Tells this learner's open streams the server finished checking their lab
   * attempt. Same rules as `changed`: after commit, best effort.
   */
  codingChecked(userId: string, event: CodingCheckedEvent): void;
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
    codingChecked(userId, event) {
      void (async () => {
        try {
          await publishCodingSignal(
            database,
            encodeCodingSignal(userId, event),
          );
        } catch {
          // See above.
        }
      })();
    },
  };
}
