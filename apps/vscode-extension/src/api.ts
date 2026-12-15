import {
  editorExchangeResponseSchema,
  type EditorExchangeResponse,
} from "@veolms/contracts";
import type { z } from "zod";

import type { TokenStore } from "./tokens.ts";

/** A call that did not give data. `status` is 0 when no answer came. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ApiDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  tokens: TokenStore;
  /** Tell the learner something (a notification). */
  notify: (message: string) => void;
}

export type SignedOutListener = (event: { site: string }) => void;

const TIMEOUT_MS = 15_000;

/** The one way the extension talks to a site: <site>/v1 with that site's bearer. */
export function createApi({ fetch, tokens, notify }: ApiDeps) {
  const listeners = new Set<SignedOutListener>();

  async function send(
    site: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(`${site}/v1${path}`, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ApiError(0, `Could not reach ${site}.`);
    }
  }

  async function get<S extends z.ZodType>(
    site: string,
    path: string,
    schema: S,
  ): Promise<z.infer<S>> {
    const stored = await tokens.get(site);
    if (!stored) throw new ApiError(401, `Not signed in to ${site}.`);
    const response = await send(site, path, {
      headers: { authorization: `Bearer ${stored.token}` },
    });
    if (response.status === 401) {
      // No retry: the token is dead. Only the call that removes it speaks.
      if (await tokens.dropIfSame(site, stored.token)) {
        notify(`Signed out of ${site}`);
        for (const listener of listeners) listener({ site });
      }
      throw new ApiError(401, `Signed out of ${site}.`);
    }
    if (!response.ok)
      throw new ApiError(
        response.status,
        `${site} answered ${response.status}.`,
      );
    const parsed = schema.safeParse(
      await response.json().catch(() => undefined),
    );
    if (!parsed.success)
      throw new ApiError(
        response.status,
        `${site} sent an answer this extension does not understand.`,
      );
    return parsed.data;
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
    const parsed = editorExchangeResponseSchema.safeParse(
      await response.json().catch(() => undefined),
    );
    if (!parsed.success)
      throw new ApiError(
        response.status,
        `${site} sent an answer this extension does not understand.`,
      );
    return parsed.data;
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
  }

  return {
    get,
    exchangeCode,
    signOut,
    onSignedOut(listener: SignedOutListener): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type Api = ReturnType<typeof createApi>;
