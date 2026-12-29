/**
 * Keeps requests to an address someone else chose (a link in a chat message,
 * a webhook) on the public internet: which addresses are refused, and a DNS
 * lookup that connects to the very address it checked.
 */
import { lookup } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";

// Two lists: one BlockList matches IPv4 addresses against IPv6 ranges too.
const blockedV4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved
] as const) {
  blockedV4.addSubnet(address, prefix, "ipv4");
}

const blockedV6 = new BlockList();
for (const [address, prefix] of [
  // Everything outside global unicast (2000::/3): loopback, mapped IPv4,
  // NAT64, unique local, link local, multicast.
  ["::", 3],
  ["4000::", 2],
  ["8000::", 1],
  // And the parts of it that are not public web servers.
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4: carries any IPv4 address
  ["3fff::", 20],
] as const) {
  blockedV6.addSubnet(address, prefix, "ipv6");
}

export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return blockedV4.check(address, "ipv4");
  if (version === 6) return blockedV6.check(address, "ipv6");
  return true;
}

/** How names are looked up and which addresses are refused. */
export interface AddressCheck {
  resolve: (host: string) => Promise<{ address: string; family: number }[]>;
  isBlocked: (address: string) => boolean;
}

const lookups = new Map<string, ReturnType<AddressCheck["resolve"]>>();

export const publicAddresses: AddressCheck = {
  // One lookup at a time for a host: each holds one of the process's few
  // threads, for as long as a name server that never answers likes.
  resolve(host) {
    const running =
      lookups.get(host) ??
      lookup(host, { all: true, verbatim: true }).finally(() =>
        lookups.delete(host),
      );
    lookups.set(host, running);
    return running;
  },
  isBlocked: isBlockedAddress,
};

/** The host as it is compared: no brackets, and no dot closing the name. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/** A name that only means something on this machine or its own network. */
export function isLocalName(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  );
}

/**
 * The `lookup` for a request. The socket connects to the very address that
 * was checked: a second DNS answer (rebinding) is never asked for. One
 * refused address among the answers refuses them all.
 */
export function checkedLookup(check: AddressCheck): LookupFunction {
  return (hostname, options, callback) => {
    check.resolve(hostname).then(
      (records) => {
        const first = records[0];
        if (!first || records.some((r) => check.isBlocked(r.address))) {
          callback(new Error("Blocked address"), "", 0);
        } else if (options.all) {
          callback(null, records);
        } else {
          callback(null, first.address, first.family);
        }
      },
      (error: NodeJS.ErrnoException) => callback(error, "", 0),
    );
  };
}
