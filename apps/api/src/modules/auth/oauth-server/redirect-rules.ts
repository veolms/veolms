/**
 * Where a sign-in may send its code back to. Any AI app may connect (owner,
 * 29 Dec 2026), so any website is allowed: the Allow page shows its address
 * in large letters. `cimd`: the app is known by its own web file; `dcr`: it
 * registered itself, so its name is only its own claim.
 */
export type ClientKind = "cimd" | "dcr";

/** Apps on this computer that open by their own kind of address, letter for
 * letter: any other one could be `javascript:` or a program we do not know. */
const APP_ADDRESSES: readonly string[] = [
  "cursor://anysphere.cursor-mcp/oauth/callback",
];
/** Apps shown as "Checked", when their file is on this website. */
export const KNOWN_APP_HOSTS: readonly string[] = ["claude.ai"];

const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** The address, or null when it hides something: a user part, a fragment,
 * or characters a browser reads in its own way. */
function plainUrl(uri: string): URL | null {
  if (/[\s\\#\p{Cc}]/u.test(uri) || !URL.canParse(uri)) return null;
  const url = new URL(uri);
  return url.username || url.password ? null : url;
}

const isLoopback = (url: URL) =>
  url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname);

/** Whether an allowed address goes back to an app on this computer. */
export const isOnThisComputer = (uri: string) =>
  APP_ADDRESSES.includes(uri) || isLoopback(new URL(uri));

export function isAllowedRedirect(uri: string): boolean {
  const url = plainUrl(uri);
  if (!url) return false;
  return (
    url.protocol === "https:" || isLoopback(url) || APP_ADDRESSES.includes(uri)
  );
}

/**
 * Whether the address is one the app registered, letter for letter. On this
 * computer an app gets a new port each time, so there the port may differ.
 */
export function matchesRedirect(
  registered: readonly string[],
  given: string,
): boolean {
  if (registered.includes(given)) return true;
  const withoutPort = (uri: string) => {
    const url = plainUrl(uri);
    if (!url || !isLoopback(url)) return null;
    url.port = "";
    return url.href;
  };
  const wanted = withoutPort(given);
  return (
    wanted !== null && registered.some((uri) => withoutPort(uri) === wanted)
  );
}

/** Who to show the person: known by its website, or "Unverified" with the
 * address it really has. The app's name is only its own claim. */
export function appLabel(client: {
  kind: ClientKind;
  id: string;
  redirectUri: string;
}): { checked: boolean; host: string } {
  const host = new URL(client.kind === "cimd" ? client.id : client.redirectUri)
    .hostname;
  return {
    checked: client.kind === "cimd" && KNOWN_APP_HOSTS.includes(host),
    host,
  };
}
