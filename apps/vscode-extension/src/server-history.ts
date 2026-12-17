import {
  codingSubmissionsResponseSchema,
  type CodingSubmissionSummary,
  type CodingTests,
} from "@veolms/contracts";

import type { Api } from "./api.ts";
import type { Attempts } from "./attempts.ts";

export function pullServerHistory(
  api: Pick<Api, "get">,
  site: string,
  assignmentId: string,
): Promise<CodingSubmissionSummary[]> {
  return api
    .get(
      site,
      `/coding-assignments/${encodeURIComponent(assignmentId)}/submissions?source=editor`,
      codingSubmissionsResponseSchema,
    )
    .then((data) => data.submissions);
}

/**
 * Not waited for by the caller: the lab is open already. Any failure (offline,
 * signed out, 5xx) is logged and dropped. `changed` fires only when the log changed.
 */
export async function refreshServerHistory(deps: {
  api: Pick<Api, "get">;
  attempts: Attempts;
  site: string;
  assignmentId: string;
  log(line: string): void;
  changed(): void;
  /** The lab's suite (named tests, which are hidden), when it is on disk. */
  tests?(labKey: string): Promise<CodingTests | undefined>;
}): Promise<void> {
  try {
    const rows = await pullServerHistory(
      deps.api,
      deps.site,
      deps.assignmentId,
    );
    const labKey = `${deps.site}|${deps.assignmentId}`;
    const tests = await deps.tests?.(labKey).catch(() => undefined);
    if (await deps.attempts.mergeServer(labKey, rows, tests)) deps.changed();
  } catch (error) {
    deps.log(`Server attempts not pulled: ${String(error)}`);
  }
}
