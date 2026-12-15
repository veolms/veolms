import type { EditorExchangeResponse } from "@veolms/contracts";

import { normaliseSite, type SiteList } from "./sites.ts";
import type { TokenStore } from "./tokens.ts";

const PENDING_MS = 10 * 60_000;

export interface AuthDeps {
  api: {
    exchangeCode(site: string, code: string): Promise<EditorExchangeResponse>;
  };
  tokens: TokenStore;
  sites: SiteList;
  openExternal(url: string): PromiseLike<unknown>;
  /** A modal yes/no. */
  confirm(message: string): PromiseLike<boolean>;
  showError(message: string): void;
  showInfo(message: string): void;
  now(): number;
}

/** Sign-in: open the site's connect page, then take the code the browser sends back. */
export function createAuth(deps: AuthDeps) {
  // In memory on purpose: after a restart the learner is simply asked.
  const pending = new Map<string, number>();

  async function startSignIn(origin: string): Promise<void> {
    pending.set(origin, deps.now());
    await deps.openExternal(`${origin}/editor/connect`);
  }

  /** `uri` is the address the editor was opened with: vscode://veolms.veolms/auth?site=…&code=… */
  async function handleUri(uri: {
    path: string;
    query: string;
  }): Promise<void> {
    if (uri.path !== "/auth") return;
    const params = new URLSearchParams(uri.query);
    const code = params.get("code");
    let origin: string;
    try {
      origin = normaliseSite(params.get("site") ?? "");
    } catch (error) {
      deps.showError(`Could not sign in: ${(error as Error).message}`);
      return;
    }
    if (!code) {
      deps.showError("Could not sign in: the link had no code.");
      return;
    }

    const startedAt = pending.get(origin);
    pending.delete(origin);
    const expected =
      startedAt !== undefined && deps.now() - startedAt <= PENDING_MS;
    if (!expected && !(await deps.confirm(`Sign in to ${origin}?`))) return;

    try {
      const { token, tokenId, user } = await deps.api.exchangeCode(
        origin,
        code,
      );
      await deps.tokens.set(origin, { token, tokenId, userName: user.name });
      await deps.sites.add(origin);
      await deps.sites.setActive(origin);
      deps.showInfo(`Signed in to ${origin} as ${user.name}.`);
    } catch {
      deps.showError(
        `Could not sign in to ${origin}. The code may have expired. Press Sign in and try again.`,
      );
    }
  }

  return { startSignIn, handleUri };
}

export type Auth = ReturnType<typeof createAuth>;
