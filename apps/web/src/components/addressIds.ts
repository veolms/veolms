export const isUuid = (id: string) =>
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);

/**
 * An id as it is written in an address: the 16 bytes of a UUID in 22
 * characters instead of 36 (base64url). Anything else stays as it is, and so
 * does a UUID that would not read back as itself.
 */
export function shortId(id: string): string {
  if (!isUuid(id)) return id;
  const bytes = id.replaceAll("-", "").match(/../g)!;
  const short = btoa(
    String.fromCharCode(...bytes.map((byte) => parseInt(byte, 16))),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .slice(0, 22);
  return fullId(short) === id ? short : id;
}

/**
 * The id an address names. Both forms are read for good: emails,
 * notifications and saved links carry the long one.
 */
export function fullId(value: string): string {
  // The last character holds two bits only.
  if (!/^[\w-]{21}[AQgw]$/.test(value)) return value;
  const bytes = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const id = Array.from(bytes, (byte) =>
    byte.charCodeAt(0).toString(16).padStart(2, "0"),
  )
    .join("")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  // Version and variant: another kind of id of 22 characters stays itself.
  return /^.{14}[1-8].{4}[89ab]/.test(id) ? id : value;
}
