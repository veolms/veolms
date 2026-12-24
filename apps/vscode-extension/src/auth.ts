import { randomBytes } from "node:crypto";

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
  /** A fresh unguessable value for one sign-in (default: 128 random bits, URL-safe). */
  randomState?(): string;
  /** The one site this build opens, or null for any site. */
  fixedSite: string | null;
  /** `vscode.env.uriScheme`: the site sends the browser back to this editor. */
  editor: string;
}

/** Sign-in: open the site's connect page, then take the code the browser sends back. */
export function createAuth(deps: AuthDeps) {
  // In memory on purpose: after a restart the learner is simply asked.
  const pending = new Map<string, { at: number; state: string }>();

  async function startSignIn(origin: string): Promise<void> {
    const state = (
      deps.randomState ?? (() => randomBytes(16).toString("base64url"))
    )();
    pending.set(origin, { at: deps.now(), state });
    await deps.openExternal(
      `${origin}/editor/connect?state=${encodeURIComponent(state)}&app=${encodeURIComponent(deps.editor)}`,
    );
  }

  /** `uri` is the address the editor was opened with: vscode://veolms.veolms/auth?site=…&code=…&state=… */
  async function handleUri(uri: {
    path: string;
    query: string;
  }): Promise<void> {
    if (uri.path !== "/auth") return;
    const params = new URLSearchParams(uri.query);
    const code = params.get("code");
    const refuse = () =>
      deps.showError(
        `This extension opens ${new URL(deps.fixedSite!).host} only.`,
      );
    let origin: string;
    try {
      origin = normaliseSite(params.get("site") ?? "");
    } catch (error) {
      if (deps.fixedSite) return refuse();
      deps.showError(`Could not sign in: ${(error as Error).message}`);
      return;
    }
    if (deps.fixedSite && origin !== deps.fixedSite) return refuse();
    if (!code) {
      deps.showError("Could not sign in: the link had no code.");
      return;
    }

    // Taken without asking only for the sign-in this extension started: the
    // same site, the state it made, within ten minutes. A link anyone can
    // craft would otherwise sign the editor in as someone else.
    const started = pending.get(origin);
    const expected =
      started !== undefined &&
      deps.now() - started.at <= PENDING_MS &&
      params.get("state") === started.state;
    // Used up by its own link (or by running out), never by a forged one.
    if (started && (expected || deps.now() - started.at > PENDING_MS))
      pending.delete(origin);
    if (!expected && !(await deps.confirm(`Sign in to ${origin}?`))) return;

    try {
      const { token, tokenId, user } = await deps.api.exchangeCode(
        origin,
        code,
      );
      await deps.tokens.set(origin, {
        token,
        tokenId,
        userName: user.name,
        userId: user.id,
      });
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
