/**
 * Where a sign-in may send its code back to (chat-first design 2.2, with the
 * design check). `cimd`: the app is known by its own web file; `dcr`: anyone
 * can register, so only this computer or a known address.
 */
export type ClientKind = "cimd" | "dcr";

/** Self-registered apps may return to these exact web addresses. */
const KNOWN_RETURN_ADDRESSES: readonly string[] = [
  "https://claude.ai/api/mcp/auth_callback",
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

export const isLoopback = (url: URL) =>
  url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname);

export function isAllowedRedirect(kind: ClientKind, uri: string): boolean {
  const url = plainUrl(uri);
  if (!url) return false;
  if (isLoopback(url)) return true;
  return kind === "cimd"
    ? url.protocol === "https:"
    : KNOWN_RETURN_ADDRESSES.includes(uri);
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
