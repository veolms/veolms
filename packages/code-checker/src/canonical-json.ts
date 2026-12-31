/*
 * JSON with object keys sorted, so equal values always give equal text: the
 * suite fingerprint and a big test's answer are compared through it. Index
 * loops, because the harness runs it on copies of arrays with no prototype.
 */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    let items = "";
    for (let i = 0; i < value.length; i++)
      items += (i ? "," : "") + canonicalJson(value[i]);
    return `[${items}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}
