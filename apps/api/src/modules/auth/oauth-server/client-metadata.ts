/**
 * Reads the small file an AI app keeps about itself on its own website; the
 * file's address is the app's id (CIMD, chat-first design 2.2). Anyone can
 * give us any address, so the fetch never reaches a private network: every
 * address is checked, and the connection goes only to the checked ones.
 */
import dns from "node:dns";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { isAllowedRedirect } from "./redirect-rules.ts";

const TIMEOUT_MS = 3000;
const MAX_BYTES = 64 * 1024;
const NAME_LENGTH = 100;

const special = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  special.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  special.addSubnet(address, prefix, "ipv6");
// The public part of IPv6. Everything outside it is refused, which covers
// loopback, private, link-local and the forms that hide an IPv4 address.
const publicIpv6 = new BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");

/** Whether an address is on the public internet. */
export function isPublicAddress(ip: string): boolean {
  if (ip.includes("%")) return false;
  const family = isIP(ip);
  if (family === 4) return !special.check(ip, "ipv4");
  return (
    family === 6 && publicIpv6.check(ip, "ipv6") && !special.check(ip, "ipv6")
  );
}

const invalidClient = (message: string) =>
  new AppError(400, "INVALID_CLIENT", message);

const fileSchema = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1),
  redirect_uris: z.array(z.string().max(2048)).min(1).max(10),
});

type Lookup = typeof dns.lookup;

/** Looks a name up and hands back its addresses only if all are public. */
function checkedLookup(lookup: Lookup): LookupFunction {
  return (hostname, options, done) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return done(error, "", 0);
      const [first] = addresses;
      if (!first || !addresses.every((item) => isPublicAddress(item.address)))
        return done(new Error("Not a public address."), "", 0);
      if (options.all) done(null, addresses);
      else done(null, first.address, first.family);
    });
  };
}

function read(
  url: URL,
  { lookup, request }: { lookup: Lookup; request: typeof https.request },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const abort = new AbortController();
    // The whole exchange, not only the wait between two pieces.
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error);
      abort.abort();
    };
    const sent = request(
      url,
      {
        lookup: checkedLookup(lookup),
        signal: abort.signal,
        // No shared connection: each fetch connects to the address it checked.
        agent: false,
        headers: { accept: "application/json" },
      },
      (response) => {
        response.on("error", fail);
        // Redirects too: the next address was never checked.
        if (response.statusCode !== 200)
          return fail(new Error(`Answered ${response.statusCode}.`));
        const parts: Buffer[] = [];
        let size = 0;
        response.on("data", (part: Buffer) => {
          size += part.length;
          if (size > MAX_BYTES) return fail(new Error("Too big."));
          parts.push(part);
        });
        response.on("end", () => {
          clearTimeout(timer);
          resolve(Buffer.concat(parts).toString("utf8"));
        });
      },
    );
    sent.on("error", fail);
    sent.end();
  });
}

export async function fetchClientMetadata(
  clientId: string,
  deps: { lookup?: Lookup; request?: typeof https.request } = {},
): Promise<{ name: string; redirectUris: string[] }> {
  const url = URL.canParse(clientId) ? new URL(clientId) : null;
  if (
    !url ||
    // Written in full and in one way: no user part, hidden dots or numbers.
    url.href !== clientId ||
    clientId.length > 2048 ||
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.pathname === "/" ||
    url.username ||
    url.password ||
    clientId.includes("#")
  )
    throw invalidClient("The app's id is not a web address we can use.");
  // A literal address is connected to without a lookup, so it is checked here.
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  if (isIP(host) && !isPublicAddress(host))
    throw invalidClient("The app's id is not a web address we can use.");

  let file: z.infer<typeof fileSchema>;
  try {
    const text = await read(url, {
      lookup: deps.lookup ?? dns.lookup,
      request: deps.request ?? https.request,
    });
    file = fileSchema.parse(JSON.parse(text));
  } catch {
    // The reason could tell a stranger about our network.
    throw invalidClient("The app's file could not be read.");
  }
  if (file.client_id !== clientId)
    throw invalidClient("The app's file names another app.");
  const redirectUris = file.redirect_uris.filter(isAllowedRedirect);
  if (redirectUris.length === 0)
    throw invalidClient("The app's file has no return address we allow.");
  return {
    name: file.client_name.slice(0, NAME_LENGTH),
    redirectUris,
  };
}
