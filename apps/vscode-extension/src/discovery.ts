import { editorSiteInfoSchema } from "@veolms/contracts";

import { untilAborted } from "./api.ts";
import type { SiteList } from "./sites.ts";

export interface DiscoveryDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  sites: Pick<SiteList, "apiBase" | "setApiBase">;
}

const TIMEOUT_MS = 15_000;

/**
 * Where a site's API is. A deployed site keeps it on another origin, so the
 * site publishes it at `<site>/editor/site.json`. It is read only from there,
 * never from a link or a message: whoever names the API gets the sign-in code
 * and then the bearer.
 */
export function createDiscovery({ fetch, sites }: DiscoveryDeps) {
  /** Ask the site, check the answer, keep it. Throws a plain message the learner can read. */
  async function discover(site: string): Promise<string> {
    let response: Response;
    try {
      // No cookie, no bearer, and a redirect is an error: a site cannot hand this to another.
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      response = await untilAborted(
        fetch(`${site}/editor/site.json`, { redirect: "error", signal }),
        signal,
      );
    } catch {
      throw new Error(`Could not reach ${site}.`);
    }
    if (!response.ok)
      throw new Error(
        `${site} does not publish where its API is, so the extension cannot sign in to it.`,
      );
    const parsed = editorSiteInfoSchema.safeParse(
      await response.json().catch(() => undefined),
    );
    if (!parsed.success)
      throw new Error(
        `${site} published an API address this extension cannot use.`,
      );
    // A path ("/v1") is on the site itself.
    const api = parsed.data.apiBaseUrl.startsWith("/")
      ? `${site}${parsed.data.apiBaseUrl}`
      : parsed.data.apiBaseUrl;
    await sites.setApiBase(site, api);
    return api;
  }

  return {
    discover,
    /** What was found before; found now when this site was stored without it. */
    async apiBaseOf(site: string): Promise<string> {
      return sites.apiBase(site) ?? discover(site);
    },
  };
}

export type Discovery = ReturnType<typeof createDiscovery>;
