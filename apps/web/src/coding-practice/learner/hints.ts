import type { CodingHint, CodingLesson } from "@veolms/contracts";

/** The server's own rule: it sends a hint's text only once this holds. */
export const hintIsOpen = (
  hint: CodingHint,
  state: Pick<CodingLesson["state"], "failedAttempts" | "passed">,
) => state.passed || state.failedAttempts >= hint.unlockAfterFailedSubmits;
