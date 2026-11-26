/**
 * Clears other services' leftover cookies when a browser carries too many
 * for this site.
 *
 * Cookies set for the whole domain (".procodrr.com") go with every API call
 * too. Some learners' Chrome profiles still hold large cookies from the
 * site's earlier platform and its chat and analytics tools, and past about
 * 16 KB the API answered 431 "Request Header Fields Too Large" without CORS
 * headers: Chrome then showed every call as a "CORS error" (the preflight,
 * which carries no cookies, still showed 200), while incognito and other
 * browsers worked. The API now accepts bigger headers too (api-core
 * factory.ts); this keeps a browser well under the limits of the network in
 * between.
 *
 * Only cookies this page can see are touched, only when the total is large,
 * and the site's own cookies are kept.
 */

/** Below this, nothing is cleared. */
const LIMIT_CHARS = 6_000;
/** Ours, or needed by sign-in: never cleared. */
const KEEP = [/^veolms/i, /^g_state$/, /^__cf/, /^cf_/];

/** This host and each parent domain (procodrr.com, .procodrr.com, …). */
function cookieDomains(): string[] {
  const parts = window.location.hostname.split(".");
  return parts
    .map((_, i) => parts.slice(i).join("."))
    .filter((domain) => domain.includes("."));
}

function isKept(name: string): boolean {
  return KEEP.some((keep) => keep.test(name));
}

/**
 * With the Cookie Store API (Chrome, Edge) the cookies are read without
 * blocking: reading `document.cookie` while the page starts is synchronous,
 * and Chrome lists it as a performance issue (DevTools > Issues).
 */
async function clearWithCookieStore(store: CookieStore): Promise<void> {
  const cookies = await store.getAll();
  const size = cookies.reduce(
    (total, cookie) =>
      total + (cookie.name?.length ?? 0) + (cookie.value?.length ?? 0) + 3,
    0,
  );
  if (size < LIMIT_CHARS) return;
  const domains = cookieDomains();
  for (const { name } of cookies) {
    if (!name || isKept(name)) continue;
    await store.delete({ name, path: "/" }).catch(() => {});
    for (const domain of domains) {
      await store.delete({ name, path: "/", domain }).catch(() => {});
    }
  }
}

export function clearOversizedCookies(): void {
  if (typeof document === "undefined") return;
  if (typeof cookieStore !== "undefined") {
    clearWithCookieStore(cookieStore).catch(() => {});
    return;
  }
  let cookies: string;
  try {
    cookies = document.cookie;
  } catch {
    return;
  }
  if (cookies.length < LIMIT_CHARS) return;
  const domains = cookieDomains();
  for (const entry of cookies.split("; ")) {
    const name = entry.split("=")[0]?.trim();
    if (!name || isKept(name)) continue;
    const expired = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    document.cookie = expired;
    for (const domain of domains) {
      document.cookie = `${expired}; domain=.${domain}`;
    }
  }
}
