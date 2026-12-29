/**
 * The server's fetch of a page a chat message links to, for its preview
 * card. The address is anyone's to choose and so is the page, so only
 * public web servers are reached, on their own ports, and the HTML is read
 * in one pass (never with a pattern that can backtrack over the whole page).
 */
import { lookup } from "node:dns/promises";
import * as http from "node:http";
import * as https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const FETCH_TIMEOUT_MS = 5_000;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
/** Longest <meta> tag or title read. */
const MAX_TAG_CHARS = 4_096;

export interface LinkPreviewData {
  url: string;
  siteName: string | null;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
}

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

/** What the fetch reaches the network through (replaced in tests). */
export interface LinkNetwork {
  resolve: (host: string) => Promise<{ address: string; family: number }[]>;
  isBlocked: (address: string) => boolean;
  request: (
    url: URL,
    options: http.RequestOptions,
    onResponse: (response: http.IncomingMessage) => void,
  ) => http.ClientRequest;
}

const publicNetwork: LinkNetwork = {
  resolve: (host) => lookup(host, { all: true, verbatim: true }),
  isBlocked: isBlockedAddress,
  request: (url, options, onResponse) =>
    (url.protocol === "https:" ? https : http).request(
      url,
      options,
      onResponse,
    ),
};

/** The host as it is compared: no brackets, and no dot closing the name. */
function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/** Whether the address as written may be fetched; names are checked later. */
function isAllowedUrl(url: URL, network: LinkNetwork): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  // A name or password in it would be sent on, signing the server in.
  if (url.username || url.password) return false;
  // "" is the scheme's own port, the only one allowed.
  if (url.port !== "") return false;
  const host = hostOf(url);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return false;
  }
  // A literal address is connected to without a lookup: checked here.
  return !isIP(host) || !network.isBlocked(host);
}

function get(
  url: URL,
  network: LinkNetwork,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  // The socket connects to the very address that was checked: a second DNS
  // answer (rebinding) is never asked for.
  const checkedLookup: LookupFunction = (hostname, options, callback) => {
    network.resolve(hostname).then(
      (records) => {
        const first = records[0];
        if (!first || records.some((r) => network.isBlocked(r.address))) {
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
  return new Promise((resolve, reject) => {
    const request = network.request(
      url,
      {
        // A connection of its own: a pooled one skips the lookup above.
        agent: false,
        lookup: checkedLookup,
        signal,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "Accept-Encoding": "identity",
          "User-Agent": "VeoLMS-LinkPreview/1.0",
        },
      },
      resolve,
    );
    request.on("error", reject);
    // A "101 Switching Protocols" ends the request with neither an answer nor
    // an error. Does nothing once an answer has come.
    request.on("close", () => reject(new Error("No answer")));
    request.end();
  });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000
        ? String.fromCodePoint(n)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n < 0x110000
        ? String.fromCodePoint(n)
        : "";
    })
    .trim();
}

/** Where a tag ends: a ">" inside a quoted value is part of the value. */
function tagEnd(html: string, start: number): number {
  const stop = Math.min(html.length, start + MAX_TAG_CHARS);
  let quote = "";
  let before = "";
  for (let at = start; at < stop; at += 1) {
    const char = html[at]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === ">") return at;
    // Only after "=": an apostrophe elsewhere opens nothing.
    else if (before === "=" && (char === '"' || char === "'")) {
      quote = char;
    }
    if (char.trim()) before = char;
  }
  return -1;
}

/** The page's <meta> tags, found without scanning the page more than once. */
function metaTags(html: string): string[] {
  const found: string[] = [];
  let readTo = 0;
  for (const { index } of html.matchAll(/<meta\s/gi)) {
    if (index < readTo) continue;
    const end = tagEnd(html, index);
    // One that never ends is not read again from every "<meta" inside it.
    readTo = end < 0 ? index + MAX_TAG_CHARS : end + 1;
    if (end < 0) continue;
    found.push(html.slice(index, readTo));
  }
  return found;
}

/** An attribute's value ends at the quote it opened with, not at the other. */
const KEY_ATTRIBUTE = /(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const CONTENT_ATTRIBUTE = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function attribute(tag: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(tag);
  return match?.[1] ?? match?.[2];
}

function extractMeta(tags: string[], names: string[]): string | null {
  for (const tag of tags) {
    const key = attribute(tag, KEY_ATTRIBUTE);
    if (!key || !names.includes(key.toLowerCase())) continue;
    const content = attribute(tag, CONTENT_ATTRIBUTE);
    if (!content) continue;
    const value = decodeHtmlEntities(content);
    if (value) return value;
  }
  return null;
}

function extractTitle(html: string): string | null {
  const open = /<title[\s>]/i.exec(html);
  if (!open) return null;
  const start = html.indexOf(">", open.index) + 1;
  if (start === 0) return null;
  const close = /<\/title>/gi;
  close.lastIndex = start;
  const end = close.exec(html)?.index;
  if (end === undefined) return null;
  const text = html.slice(start, Math.min(end, start + MAX_TAG_CHARS));
  return decodeHtmlEntities(text.replace(/\s+/g, " ")) || null;
}

/** `work`, given up on when `signal` ends: a DNS lookup takes no signal. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    void work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

async function resolveSafeImageUrl(
  rawImage: string | null,
  baseUrl: URL,
  network: LinkNetwork,
  signal: AbortSignal,
): Promise<string | null> {
  if (!rawImage) return null;
  try {
    // Each reader's browser loads it: held to the same rules as the page.
    const resolved = new URL(rawImage, baseUrl);
    if (!isAllowedUrl(resolved, network)) return null;
    const host = hostOf(resolved);
    // A name with a private address is not handed on either. The page's own
    // was checked when it was connected to.
    if (!isIP(host) && host !== hostOf(baseUrl)) {
      const records = await unlessAborted(network.resolve(host), signal);
      if (records.some((r) => network.isBlocked(r.address))) return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

async function parsePreview(
  html: string,
  url: URL,
  network: LinkNetwork,
  signal: AbortSignal,
): Promise<LinkPreviewData | null> {
  const tags = metaTags(html);
  const title =
    extractMeta(tags, ["og:title", "twitter:title"]) ?? extractTitle(html);
  const description = extractMeta(tags, [
    "og:description",
    "twitter:description",
    "description",
  ]);
  const siteName =
    extractMeta(tags, ["og:site_name"]) ?? url.hostname.replace(/^www\./i, "");
  const imageUrl = await resolveSafeImageUrl(
    extractMeta(tags, ["og:image", "twitter:image", "twitter:image:src"]),
    url,
    network,
    signal,
  );

  if (!title && !description && !imageUrl) return null;

  return {
    url: url.toString(),
    siteName: siteName ? siteName.slice(0, 80) : null,
    title: title ? title.slice(0, 200) : null,
    description: description ? description.slice(0, 320) : null,
    imageUrl,
  };
}

/** The first `MAX_HTML_BYTES` of a page; leaving the loop drops the rest. */
async function readLimitedText(
  response: http.IncomingMessage,
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    total += chunk.length;
    if (total >= MAX_HTML_BYTES) break;
  }
  return Buffer.concat(chunks).subarray(0, MAX_HTML_BYTES).toString("utf8");
}

export async function fetchLinkPreview(
  rawUrl: string,
  network: LinkNetwork = publicNetwork,
): Promise<LinkPreviewData | null> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    let url = new URL(rawUrl);
    for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt++) {
      if (!isAllowedUrl(url, network)) return null;
      const response = await get(url, network, signal);
      const status = response.statusCode ?? 0;
      const { location } = response.headers;
      if (status >= 300 && status < 400) {
        response.destroy();
        if (!location) return null;
        url = new URL(location, url);
        continue;
      }
      const contentType = response.headers["content-type"] ?? "";
      const encoding = response.headers["content-encoding"] ?? "identity";
      if (
        status < 200 ||
        status >= 300 ||
        encoding !== "identity" ||
        !/text\/html|application\/xhtml\+xml/i.test(contentType)
      ) {
        response.destroy();
        return null;
      }
      const html = await readLimitedText(response);
      return await parsePreview(html, url, network, signal);
    }
    return null;
  } catch {
    return null;
  }
}
