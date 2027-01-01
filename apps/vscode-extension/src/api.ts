import {
  editorExchangeResponseSchema,
  type EditorExchangeResponse,
} from "@veolms/contracts";
import { z } from "zod";

import { readAnswer } from "./site-answer.ts";
import { accountOf, type TokenStore } from "./tokens.ts";

/** A call that did not give data. `status` is 0 when no answer came. */
export class ApiError extends Error {
  readonly status: number;
  /** The API's own error code (`error.code` of its answer), when the answer had one. */
  readonly code?: string;
  /** The API's own words for a refusal (`error.message`), when it sent some. */
  readonly serverMessage?: string;

  constructor(
    status: number,
    message: string,
    code?: string,
    serverMessage?: string,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.serverMessage = serverMessage;
  }
}

/** What the learner can do about a call that failed, as a sentence. */
export function wayOut(error: unknown): string {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 0) return "Check your connection, then try again.";
  // The site answered, in a shape made after this version.
  if (status < 300) return "Update the extension, then try again.";
  if (status === 401) return "Sign in again, then try again.";
  if (status === 403) return "Your account cannot open this.";
  if (status === 404) return "It is no longer on the website.";
  if (status === 429) return "Wait a minute, then try again.";
  return "The website had a problem. Try again in a few minutes.";
}

/** The site is signed in as someone else than the call was made for: nothing was sent. */
export class WrongAccountError extends ApiError {
  constructor(site: string) {
    super(401, `${site} is signed in as a different account.`);
  }
}

export interface ApiDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  tokens: TokenStore;
  /**
   * Where the site's API is, as the site itself published it (discovery.ts).
   * Every call goes there, and the bearer goes nowhere else.
   */
  apiBase(site: string): Promise<string>;
  /** Tell the learner something (a notification). */
  notify: (message: string) => void;
}

export type SignedOutListener = (event: { site: string }) => void;

const TIMEOUT_MS = 15_000;

/** How many tagged answers are kept in memory; the oldest goes first. */
const REMEMBERED = 100;

/**
 * `work`, or a rejection once `signal` aborts. VS Code's own fetch can hang
 * and ignore its signal when the editor's network layer is stuck; without
 * this a request would wait forever and the learner would see no reason.
 */
export function untilAborted<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

/** The one way the extension talks to a site: its API, with that site's bearer. */
export function createApi({ fetch, tokens, notify, apiBase }: ApiDeps) {
  const listeners = new Set<SignedOutListener>();
  /**
   * Answers the site tagged (ETag), by token, site and path. A token is one
   * account's, so no account is ever answered with another's.
   */
  const remembered = new Map<
    string,
    { etag: string; schema: z.ZodType; data: unknown }
  >();

  async function send(
    site: string,
    path: string,
    init: RequestInit,
    signal: AbortSignal = AbortSignal.timeout(TIMEOUT_MS),
  ): Promise<Response> {
    const base = await apiBase(site).catch(() => {
      throw new ApiError(0, `Could not reach ${site}.`);
    });
    try {
      // A redirect is never followed: the bearer and one-time codes go to this site's API only.
      return await untilAborted(
        fetch(`${base}${path}`, { ...init, redirect: "error", signal }),
        signal,
      );
    } catch {
      throw new ApiError(0, `Could not reach ${site}.`);
    }
  }

  /** A call with the site's bearer. A 401 signs the site out here, once, and throws. */
  async function authed(
    site: string,
    path: string,
    init: RequestInit,
    signal?: AbortSignal,
    /** Only with the token of this account (see `accountOf`); otherwise nothing is sent. */
    account?: string,
    /** Headers that depend on which token is sent. */
    tokenHeaders?: (token: string) => Record<string, string> | undefined,
  ): Promise<Response> {
    const stored = await tokens.get(site);
    if (!stored) throw new ApiError(401, `Not signed in to ${site}.`);
    if (account !== undefined && accountOf(stored) !== account)
      throw new WrongAccountError(site);
    const response = await send(
      site,
      path,
      {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          ...tokenHeaders?.(stored.token),
          authorization: `Bearer ${stored.token}`,
        },
      },
      signal,
    );
    if (response.status === 401) {
      // No retry: the token is dead. Only the call that removes it speaks.
      remembered.clear();
      if (await tokens.dropIfSame(site, stored.token)) {
        notify(`Signed out of ${site}`);
        for (const listener of listeners) listener({ site });
      }
      throw new ApiError(401, `Signed out of ${site}.`);
    }
    return response;
  }

  /** The API wraps every JSON success as { success, statusCode, data }: check it and return `data`. */
  async function unwrap<S extends z.ZodType>(
    site: string,
    response: Response,
    schema: S,
  ): Promise<z.infer<S>> {
    const answer = readAnswer(
      z.object({ success: z.literal(true), data: schema }),
      await response.json().catch(() => undefined),
    );
    if (!answer)
      throw new ApiError(
        response.status,
        `${site} sent an answer this version of the extension does not understand. Update the extension, then try again.`,
      );
    return (answer as { data: z.infer<S> }).data;
  }

  async function read<S extends z.ZodType>(
    site: string,
    response: Response,
    schema: S,
  ): Promise<z.infer<S>> {
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      const error = (
        body as { error?: { code?: unknown; message?: unknown } } | undefined
      )?.error;
      throw new ApiError(
        response.status,
        `${site} answered ${response.status}.`,
        typeof error?.code === "string" ? error.code : undefined,
        typeof error?.message === "string" ? error.message : undefined,
      );
    }
    return unwrap(site, response, schema);
  }

  async function get<S extends z.ZodType>(
    site: string,
    path: string,
    schema: S,
    /** Read only if the site is signed in as this account. */
    account?: string,
  ): Promise<z.infer<S>> {
    let key = "";
    let known: { etag: string; data: unknown } | undefined;
    const response = await authed(
      site,
      path,
      {},
      undefined,
      account,
      (token) => {
        key = `${token} ${site}${path}`;
        const found = remembered.get(key);
        // Read with another contract, it was cut to another shape: ask in full.
        known = found?.schema === schema ? found : undefined;
        return known && { "if-none-match": known.etag };
      },
    );
    // Nothing changed, so the site sent no body. A copy: callers may edit theirs.
    if (response.status === 304 && known)
      return structuredClone(known.data) as z.infer<S>;
    const data = await read(site, response, schema);
    const etag = response.headers.get("etag");
    remembered.delete(key);
    if (etag) {
      remembered.set(key, { etag, schema, data: structuredClone(data) });
      if (remembered.size > REMEMBERED)
        remembered.delete(remembered.keys().next().value!);
    }
    return data;
  }

  async function put<S extends z.ZodType>(
    site: string,
    path: string,
    body: unknown,
    schema: S,
    /** Send only if the site is signed in as this account. */
    account?: string,
  ): Promise<z.infer<S>> {
    return read(
      site,
      await authed(
        site,
        path,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        undefined,
        account,
      ),
      schema,
    );
  }

  async function post<S extends z.ZodType>(
    site: string,
    path: string,
    schema: S,
    body?: unknown,
    /** Send only if the site is signed in as this account. */
    account?: string,
  ): Promise<z.infer<S>> {
    return read(
      site,
      await authed(
        site,
        path,
        body === undefined
          ? { method: "POST" }
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
        undefined,
        account,
      ),
      schema,
    );
  }

  /** A long-lived text/event-stream: ends only when `signal` aborts or the site closes it. */
  async function stream(
    site: string,
    path: string,
    signal: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>> {
    const response = await authed(
      site,
      path,
      { headers: { accept: "text/event-stream" } },
      signal,
    );
    if (!response.ok || !response.body)
      throw new ApiError(
        response.status,
        `${site} answered ${response.status}.`,
      );
    return response.body;
  }

  async function exchangeCode(
    site: string,
    code: string,
  ): Promise<EditorExchangeResponse> {
    const response = await send(site, "/auth/editor/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (!response.ok)
      throw new ApiError(response.status, `${site} refused the sign-in code.`);
    return unwrap(site, response, editorExchangeResponseSchema);
  }

  /** Revoke the token on the site if we can, and forget it either way. */
  async function signOut(site: string): Promise<void> {
    const stored = await tokens.get(site);
    if (!stored) return;
    try {
      await send(
        site,
        `/auth/editor/tokens/${encodeURIComponent(stored.tokenId)}`,
        {
          method: "DELETE",
          headers: { authorization: `Bearer ${stored.token}` },
        },
      );
    } catch {
      // Offline: the local sign-out still happens.
    }
    await tokens.delete(site);
    remembered.clear();
  }

  return {
    get,
    put,
    post,
    account: (site: string) => tokens.account(site),
    stream,
    apiBase,
    exchangeCode,
    signOut,
    onSignedOut(listener: SignedOutListener): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type Api = ReturnType<typeof createApi>;
