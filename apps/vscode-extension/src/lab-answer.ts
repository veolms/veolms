import {
  codingSolutionResponseSchema,
  type CodingFile,
  type CodingLearnerState,
} from "@veolms/contracts";

import { ApiError, WrongAccountError, type Api } from "./api.ts";

export type AnswerResult =
  | {
      kind: "answer";
      files: CodingFile[];
      state: CodingLearnerState;
      account: string;
    }
  | { kind: "message"; text: string };

const FAILED = "Could not open the answer. Try again.";

/**
 * Asks the site for the answer (it records that it was seen, as the website does).
 * `undefined`: nothing to show, e.g. the account changed meanwhile.
 */
export async function fetchAnswer(
  deps: Parameters<typeof ask>[0],
  site: string,
  assignmentId: string,
): Promise<AnswerResult | undefined> {
  const who = await deps.api.account(site);
  const result = await ask(deps, site, assignmentId, who);
  // Someone else is signed in now: A's reply is never shown or kept for them.
  return (await deps.api.account(site)) === who ? result : undefined;
}

async function ask(
  deps: {
    api: Pick<Api, "post" | "account">;
    /** Sends the queued attempts first, so the site has counted local failures. */
    flush(): Promise<void>;
  },
  site: string,
  assignmentId: string,
  who: string | undefined,
): Promise<AnswerResult | undefined> {
  if (!who) return { kind: "message", text: "Sign in to see the answer." };
  try {
    await deps.flush().catch(() => {});
    const reply = await deps.api.post(
      site,
      `/coding-assignments/${encodeURIComponent(assignmentId)}/solution`,
      codingSolutionResponseSchema,
      undefined,
      who,
    );
    return {
      kind: "answer",
      files: reply.files,
      state: reply.state,
      account: who,
    };
  } catch (error) {
    if (error instanceof WrongAccountError) return undefined;
    if (error instanceof ApiError)
      return {
        kind: "message",
        text:
          error.status === 0
            ? "See the answer needs the internet."
            : (error.serverMessage ?? FAILED),
      };
    return { kind: "message", text: FAILED };
  }
}
