import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";

import {
  hostOf,
  isBlockedAddress,
  isLocalName,
  publicAddresses,
  type AddressCheck,
} from "../../lib/public-address.ts";

/**
 * Where webhooks may go. The address is checked when it is saved and again
 * by every connection (`checkedLookup`), on the address connected to.
 */

/** An address that cannot be used; the message is for the person typing it. */
export class WebhookAddressError extends Error {}

/** Public addresses that answer with a cloud server's own secrets. */
const PUBLIC_METADATA = new Set(["168.63.129.16"]);

// What stays refused when the operator allows private networks: metadata and
// link-local addresses, and IPv6 forms that carry an IPv4 address inside.
const neverV4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["169.254.0.0", 16],
  ["100.100.100.200", 32],
  ["168.63.129.16", 32],
  ["192.0.0.192", 32],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  neverV4.addSubnet(address, prefix, "ipv4");
}
const neverV6 = new BlockList();
for (const [address, prefix] of [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2001::", 32],
  ["2002::", 16],
  ["fd00:ec2::", 32],
  ["fd20:ce::254", 128],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  neverV6.addSubnet(address, prefix, "ipv6");
}

function isNeverAllowed(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return neverV4.check(address, "ipv4");
  if (version !== 6 || address.includes("%")) return true;
  return address !== "::1" && neverV6.check(address, "ipv6");
}

function isOwnAddress(address: string): boolean {
  return Object.values(networkInterfaces()).some((entries) =>
    entries?.some((entry) => entry.address === address),
  );
}

export function webhookAddressCheck(
  allowPrivateNetwork: boolean,
  resolve: AddressCheck["resolve"] = publicAddresses.resolve,
): AddressCheck {
  return {
    resolve,
    isBlocked: allowPrivateNetwork
      ? isNeverAllowed
      : (address) =>
          isBlockedAddress(address) ||
          PUBLIC_METADATA.has(address) ||
          isOwnAddress(address),
  };
}

/** The address as typed, checked for all that shows without a lookup. */
export function parseWebhookAddress(
  value: string,
  allowPrivateNetwork: boolean,
): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new WebhookAddressError(
      "This is not a complete address. Copy the whole address, starting with https://.",
    );
  }
  if (
    url.protocol !== "https:" &&
    !(allowPrivateNetwork && url.protocol === "http:")
  ) {
    throw new WebhookAddressError("The address must start with https://.");
  }
  if (url.username || url.password) {
    throw new WebhookAddressError(
      "The address must not contain a name or password.",
    );
  }
  if (!allowPrivateNetwork && url.port !== "" && url.port !== "8443") {
    throw new WebhookAddressError(
      "Only the standard https port and port 8443 can be used.",
    );
  }
  const host = hostOf(url);
  const check = webhookAddressCheck(allowPrivateNetwork);
  if (
    host === "" ||
    (!allowPrivateNetwork && isLocalName(host)) ||
    (isIP(host) !== 0 && check.isBlocked(host))
  ) {
    throw new WebhookAddressError(
      "This address is on a private network. Use one that is reachable from the internet.",
    );
  }
  return url;
}

const LOOKUP_TIMEOUT_MS = 5_000;

/**
 * Whether the address's name leads somewhere allowed, asked when it is
 * saved. A lookup that fails for a passing reason is let through: every
 * connection checks again.
 */
export async function checkWebhookHost(
  url: URL,
  check: AddressCheck,
): Promise<void> {
  const host = hostOf(url);
  if (isIP(host)) return;
  let timer: NodeJS.Timeout | undefined;
  const records = await Promise.race([
    check.resolve(host),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS);
    }),
  ])
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOTFOUND") return null;
      throw new WebhookAddressError(
        "This address does not exist. Check it for typing mistakes.",
      );
    })
    .finally(() => clearTimeout(timer));
  if (records?.some((record) => check.isBlocked(record.address))) {
    throw new WebhookAddressError(
      "This address is on a private network. Use one that is reachable from the internet.",
    );
  }
}
