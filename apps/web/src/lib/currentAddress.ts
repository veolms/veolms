/**
 * The address now (path and query) without what was typed in a list's search
 * box: it can be a person's name or email. For everything that sends the
 * address on (analytics, reports). Every page calls that text `q`
 * (`ADDRESS_KEYS`); the rest stays, so that a link in it still opens the same
 * item. An address inside it (`from`, `returnTo`) loses its `q` too.
 */
export function currentAddressWithoutSearchText(): string {
  if (typeof window === "undefined") return "";
  const { pathname, search } = window.location;
  try {
    return withoutSearchText(`${pathname}${search}`);
  } catch {
    // It runs on every page: better a shorter address than a broken page.
    return pathname;
  }
}

function withoutSearchText(address: string): string {
  // Put behind a host, "//" is read as a path too, not as another host.
  const { pathname, searchParams, hash } = new URL(
    `https://a.invalid${address}`,
  );
  searchParams.delete("q");
  for (const [name, value] of [...searchParams])
    if (value.startsWith("/")) searchParams.set(name, withoutSearchText(value));
  return `${pathname}${searchParams.size ? `?${searchParams}` : ""}${hash}`;
}
