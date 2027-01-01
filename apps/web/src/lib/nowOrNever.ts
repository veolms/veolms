import type { ApiError } from "./api-error";

/** Refuses a write while there is no network. */
export function refuseOffline(again = "Try") {
  if (navigator.onLine) return;
  const offline: ApiError = {
    status: 0,
    code: "OFFLINE",
    message: `You are offline. ${again} again once you are back online.`,
  };
  throw offline;
}

/**
 * For a write that is made at once or not at all. By itself TanStack Query
 * holds one back while there is no network and sends it later, unseen: the
 * person waits for no answer, or leaves and believes it was dropped.
 */
export function nowOrNever<TInput, TResult>(
  run: (input: TInput) => Promise<TResult>,
  /** What to do again: "Send", "Save". */
  again = "Try",
) {
  return {
    networkMode: "always" as const,
    mutationFn: async (input: TInput): Promise<TResult> => {
      refuseOffline(again);
      return run(input);
    },
  };
}
