/** A message's tracked button names the site, which passes it on to the API. */
import assert from "node:assert/strict";
import { test } from "node:test";

// Read when the API's settings load: set before they do.
process.env.SHORT_LINKS_RESOLVE_URL = "https://api.invalid/v1/links/resolve";
process.env.WEB_URL = "https://site.invalid";
process.env.EMAIL_API_URL = "https://api.invalid";

const { hasTrackedUrl, withTrackedUrls } = await import("./campaign-links.ts");
const { handleWhatsAppLink } =
  // @ts-expect-error The Worker is plain JavaScript, with no types.
  await import("../../../../web/cloudflare/whatsapp-links.js");

type Draft = Parameters<typeof withTrackedUrls>[0];
const draftWith = (url: string) =>
  ({
    buttons: [{ type: "url", text: "Visit", url, tracked: true }],
    cards: [],
  }) as unknown as Draft;
const urlOf = (draft: Draft) => (draft.buttons[0] as { url: string }).url;

await test("a new template's button names the site, an approved one keeps its address", () => {
  const atSite = "https://site.invalid/v1/whatsapp/c/{{1}}";
  const atApi = "https://api.invalid/v1/whatsapp/c/{{1}}";
  assert.equal(urlOf(withTrackedUrls(draftWith(""), false)), atSite);
  // A copy of an older template gets the new address.
  assert.equal(urlOf(withTrackedUrls(draftWith(atApi), false)), atSite);
  assert.equal(urlOf(withTrackedUrls(draftWith(atApi), true)), atApi);
  assert.ok(hasTrackedUrl(atSite) && hasTrackedUrl(atApi));
});

const env = { LINKS_API_URL: "https://api.invalid/v1", LINKS_VISIT_KEY: "key" };
const page = "https://procodrr.com/?utm_source=whatsapp";

async function open(
  path: string,
  answer: () => Response,
  settings: Record<string, string> = env,
) {
  const realFetch = globalThis.fetch;
  const asked: { url: string; headers: Headers }[] = [];
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    asked.push({ url: input, headers: new Headers(init.headers) });
    return answer();
  }) as typeof fetch;
  try {
    const response = (await handleWhatsAppLink(
      new Request(`https://site.invalid${path}`, {
        headers: { "user-agent": "WhatsApp/2.23", cookie: "secret=1" },
      }),
      settings,
    )) as Response | null;
    return { response, asked };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const found = () =>
  new Response(null, { status: 302, headers: { location: page } });

await test("the site passes a button's address on to the API", async () => {
  const { response, asked } = await open("/v1/whatsapp/c/abc_-1", found);
  assert.equal(response!.status, 302);
  assert.equal(response!.headers.get("location"), page);
  assert.equal(response!.headers.get("cache-control"), "no-store, private");
  assert.equal(asked[0]!.url, "https://api.invalid/v1/whatsapp/c/abc_-1");
  assert.equal(asked[0]!.headers.get("user-agent"), "WhatsApp/2.23");
  assert.equal(asked[0]!.headers.get("x-veolms-links-key"), "key");
  assert.equal(asked[0]!.headers.get("cookie"), null);
});

await test("without a key or an answer, the browser goes to the API itself", async () => {
  const atApi = "https://api.invalid/v1/whatsapp/c/abc";
  const refused = await open(
    "/v1/whatsapp/c/abc",
    () => new Response(null, { status: 503 }),
  );
  assert.equal(refused.response!.headers.get("location"), atApi);
  const down = await open("/v1/whatsapp/c/abc", () => {
    throw new TypeError("down");
  });
  assert.equal(down.response!.headers.get("location"), atApi);
  const noKey = await open("/v1/whatsapp/c/abc", found, {
    LINKS_API_URL: env.LINKS_API_URL,
  });
  assert.equal(noKey.response!.headers.get("location"), atApi);
  assert.equal(noKey.asked.length, 0);
});

await test("other addresses are left to the rest of the site", async () => {
  for (const path of ["/", "/v1/whatsapp/c/", "/v1/whatsapp/c/a/b", "/v1/x"]) {
    assert.equal((await open(path, found)).response, null, path);
  }
});
