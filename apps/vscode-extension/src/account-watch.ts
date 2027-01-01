/** What this window last saw as each site's account: only a real change (here or in another window) cleans up. */
export function createAccountWatch(
  account: (site: string) => Promise<string | undefined>,
) {
  const seen = new Map<string, string | undefined>();
  return {
    /** True once for each change of the site's account since the last call. */
    async changed(site: string): Promise<boolean> {
      const now = await account(site);
      const was = seen.get(site);
      seen.set(site, now);
      return was !== now;
    },
    /** This window already handled the change (a sign-out it ran itself). */
    handled: (site: string, now: string | undefined) =>
      void seen.set(site, now),
  };
}
