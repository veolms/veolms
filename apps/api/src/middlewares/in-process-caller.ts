import { AsyncLocalStorage } from "node:async_hooks";
import type { AuthenticatedRequestContext } from "../modules/auth/shared/auth.types.ts";

/**
 * The person our own code calls our own routes for (`app.inject`), set by
 * `runAsCaller` and read by `authenticate`. It lives in the async context of
 * that call alone: nothing in a request from outside can set it, and a
 * request that arrives meanwhile has its own context and does not see it.
 */
const caller = new AsyncLocalStorage<AuthenticatedRequestContext>();

export const inProcessCaller = () => caller.getStore();

export const runAsCaller = <T>(
  context: AuthenticatedRequestContext,
  work: () => Promise<T>,
): Promise<T> => caller.run(context, work);
