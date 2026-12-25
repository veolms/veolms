/**
 * The address now (path and query) without what was typed in a list's search
 * box: it can be a person's name or email. For everything that sends the
 * address on (analytics, reports). Every page calls that text `q`
 * (`ADDRESS_KEYS`); the rest stays, so that a link in it still opens the same
 * item. An address inside it (`from`, `returnTo`) loses its `q` too.
 */
export function currentAddressWithoutSearchText(): string {
  if (typeof window === "undefined") return "";
  return withoutSearchText(
    `${window.location.pathname}${window.location.search}`,
  );
}

function withoutSearchText(address: string): string {
  const { pathname, searchParams, hash } = new URL(
    address,
    "https://a.invalid",
  );
  searchParams.delete("q");
  for (const [name, value] of [...searchParams])
    if (/^\/(?!\/)/.test(value))
      searchParams.set(name, withoutSearchText(value));
  return `${pathname}${searchParams.size ? `?${searchParams}` : ""}${hash}`;
}
