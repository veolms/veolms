/*
 * A tracked button in a WhatsApp message, opened on the site's own address.
 *
 * WhatsApp shows the domain of a message's button above the message, so the
 * button names the site, not the API. The API still knows where it leads and
 * counts the tap: it is asked here and its redirect passed on.
 *
 * Needs LINKS_API_URL. LINKS_VISIT_KEY tells the API that the request comes
 * from this Worker, which asks for everyone from the same few addresses, so
 * its limit per address leaves it out.
 */
const LINK_PATH = /^\/v1\/whatsapp\/c\/([\w-]{1,100})$/u;
const TIMEOUT_MS = 5_000;

const redirectTo = (location) =>
  new Response(null, {
    status: 302,
    headers: { location, "cache-control": "no-store, private" },
  });

/** The answer for a WhatsApp button's address, or null for any other. */
export async function handleWhatsAppLink(request, env) {
  if (!env.LINKS_API_URL) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const token = LINK_PATH.exec(new URL(request.url).pathname)?.[1];
  if (!token) return null;

  const address = `${env.LINKS_API_URL.replace(/\/+$/u, "")}/whatsapp/c/${token}`;
  // Without the key, or when the API doesn't answer in time, the browser goes
  // to the API itself, as it did when the button named it.
  if (!env.LINKS_VISIT_KEY) return redirectTo(address);
  try {
    const answer = await fetch(address, {
      method: request.method,
      headers: {
        // A link preview's visit is no tap: the API tells them by this.
        "user-agent": request.headers.get("user-agent") ?? "",
        "x-veolms-links-key": env.LINKS_VISIT_KEY,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const location = answer.headers.get("location");
    if (answer.status === 302 && location) return redirectTo(location);
  } catch {
    // Below.
  }
  return redirectTo(address);
}
