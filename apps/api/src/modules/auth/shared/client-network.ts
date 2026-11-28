import { isIP } from "node:net";

/**
 * What a client address is counted under for per-address allowances.
 *
 * An IPv4 address is counted as itself. An IPv6 client is given a whole
 * /64 (2^64 addresses) by its provider and can use a new one for every
 * request, so it is counted by that network: counted by full address, each
 * request started a fresh allowance. An IPv4 address written as IPv6
 * (::ffff:203.0.113.5) is counted as the IPv4 address.
 */
export function clientNetworkKey(address: string): string {
  if (isIP(address) !== 6) return address;
  const zoneless = address.split("%")[0] ?? address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(zoneless);
  if (mapped?.[1]) return mapped[1];

  const [head = "", tail] = zoneless.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  // A dotted IPv4 tail stands for two groups.
  const dotted = tailGroups.at(-1)?.includes(".") ? 1 : 0;
  const missing =
    tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length - dotted;
  const groups = [
    ...headGroups,
    ...Array.from({ length: Math.max(0, missing) }, () => "0"),
    ...tailGroups,
  ];
  const network = groups
    .slice(0, 4)
    .map((group) => (parseInt(group, 16) || 0).toString(16));
  return `${network.join(":")}::/64`;
}
