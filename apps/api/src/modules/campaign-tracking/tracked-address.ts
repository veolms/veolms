import { VISIT_MESSAGE_PARAM } from "@veolms/contracts";

/** A name as a tidy UTM value: "Diwali Offer!" is "diwali-offer". */
export function utmWord(name: string): string {
  return (
    name
      .toLowerCase()
      // Marks are kept: in many scripts they are part of the letter.
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+/u, "")
      .slice(0, 120)
      // A cut can leave a dash, or half of a letter.
      .replace(/[-\uD800-\uDBFF]+$/u, "")
  );
}

const bareHost = (url: URL) => url.host.replace(/^www\./u, "");

/**
 * Adds where a message's button or link came from to an address on our own
 * website (`site`). A parameter already there stays, and the address of
 * another site is returned exactly as it was.
 */
export function withSource(
  url: string,
  {
    source,
    medium,
    campaign,
    content,
    message,
  }: {
    source: string;
    medium: string;
    campaign?: string;
    content?: string;
    /** `w.<token>` or `e.<token>`: the signed message. */
    message: string;
  },
  site: string,
): string {
  const target = URL.parse(url);
  const own = URL.parse(site);
  if (!target || !own || bareHost(target) !== bareHost(own)) return url;
  const added = new URLSearchParams();
  for (const [name, value] of [
    ["utm_source", source],
    ["utm_medium", medium],
    ["utm_campaign", campaign],
    ["utm_content", content],
    [VISIT_MESSAGE_PARAM, message],
  ] as const) {
    if (value && !target.searchParams.has(name)) added.set(name, value);
  }
  if (added.size === 0) return url;
  // Appended as text, so what was already in the address is not rewritten.
  const hash = url.indexOf("#");
  const base = hash < 0 ? url : url.slice(0, hash);
  const joint = base.includes("?") ? "&" : "?";
  return `${base}${joint}${added}${hash < 0 ? "" : url.slice(hash)}`;
}
