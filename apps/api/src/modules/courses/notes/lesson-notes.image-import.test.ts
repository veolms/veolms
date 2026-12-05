/**
 * The import-image route fetches a picture from Notion for the owner's
 * paste. It must never be a way to reach other hosts: the server builds
 * every address itself, follows redirects by hand only to Notion's hosts,
 * and takes only pictures of a bounded size. All with a stub fetch, never
 * the network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "../../../lib/errors.ts";
import {
  importNotionImage,
  NOTION_IMAGE_MAX_BYTES,
  NOTION_IMAGE_USER_AGENT,
  notionImageAddress,
  type NotionImageImportDeps,
  type StoredNotionImage,
} from "./lesson-notes.image-import.ts";

const BLOCK_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const SPACE_ID = "0b6f3c2e-1d4a-4e5b-8c7d-9e0f1a2b3c4d";
const MEDIA_ID = "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6";
const ATTACHMENT =
  "attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:diagram.png";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);

interface Call {
  url: string;
  redirect: RequestRedirect | undefined;
  userAgent: string | null;
}

function stubFetch(
  answer: (url: string) => Response,
  calls: Call[] = [],
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      redirect: init?.redirect,
      userAgent: new Headers(init?.headers).get("user-agent"),
    });
    return answer(url);
  }) as typeof fetch;
}

function deps(
  fetchImpl: typeof fetch,
  stored: StoredNotionImage[] = [],
): NotionImageImportDeps {
  return {
    fetch: fetchImpl,
    async storeImage(image) {
      stored.push(image);
      return { mediaId: MEDIA_ID };
    },
  };
}

const image = (
  body: ConstructorParameters<typeof Response>[0],
  type: string,
  headers: Record<string, string> = {},
) =>
  new Response(body, {
    status: 200,
    headers: { "content-type": type, ...headers },
  });
const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

async function refused(
  promise: Promise<unknown>,
  status: number,
  code: string,
) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof AppError, String(error));
    assert.equal(error.statusCode, status, error.message);
    assert.equal(error.code, code);
    return true;
  });
}

void test("the server builds Notion's address for each accepted source form", () => {
  assert.equal(
    notionImageAddress({
      blockId: BLOCK_ID,
      spaceId: SPACE_ID,
      source: ATTACHMENT,
    }),
    `https://www.notion.so/image/${encodeURIComponent(ATTACHMENT)}?table=block&id=${BLOCK_ID}&spaceId=${SPACE_ID}&cache=v2`,
  );
  assert.equal(
    notionImageAddress({ blockId: BLOCK_ID, source: ATTACHMENT }),
    `https://www.notion.so/image/${encodeURIComponent(ATTACHMENT)}?table=block&id=${BLOCK_ID}&cache=v2`,
  );
  assert.equal(
    notionImageAddress({
      blockId: BLOCK_ID,
      spaceId: SPACE_ID,
      source: "https://www.notion.so/icons/compass_blue.svg",
    }),
    "https://www.notion.so/icons/compass_blue.svg",
  );
  const s3 = "https://prod-files-secure.s3.us-west-2.amazonaws.com/a/b/c.png";
  assert.equal(
    notionImageAddress({ blockId: BLOCK_ID, spaceId: SPACE_ID, source: s3 }),
    `https://www.notion.so/image/${encodeURIComponent(s3)}?table=block&id=${BLOCK_ID}&spaceId=${SPACE_ID}&cache=v2`,
  );
});

void test("import-image refuses hosts off the list", async () => {
  const calls: Call[] = [];
  const fetchImpl = stubFetch(() => image(PNG, "image/png"), calls);
  for (const source of [
    "https://evil.example/x.png",
    "http://www.notion.so/icons/x.svg",
    "https://www.notion.so.evil.example/x.png",
    "https://www.notion.so:8443/icons/x.svg",
    "https://user:pw@www.notion.so/icons/x.svg",
    "https://169.254.169.254/latest/meta-data",
    // Path-style S3 serves any customer's bucket.
    "https://s3.us-west-2.amazonaws.com/any-bucket/x.png",
    "file:///etc/passwd",
    "attachment:not-a-uuid:x.png",
    " https://www.notion.so/icons/x.svg",
  ]) {
    await refused(
      importNotionImage(
        { blockId: BLOCK_ID, spaceId: SPACE_ID, source },
        deps(fetchImpl),
      ),
      400,
      "NOTION_IMAGE_SOURCE_INVALID",
    );
  }
  assert.equal(calls.length, 0, "nothing was fetched");
});

void test("refuses a redirect off the list", async () => {
  const calls: Call[] = [];
  const fetchImpl = stubFetch(
    (url) =>
      url.startsWith("https://www.notion.so/image/")
        ? redirect("https://evil.example/steal.png")
        : image(PNG, "image/png"),
    calls,
  );
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, spaceId: SPACE_ID, source: ATTACHMENT },
      deps(fetchImpl),
    ),
    422,
    "NOTION_IMAGE_UNAVAILABLE",
  );
  assert.equal(calls.length, 1, "the address off the list was never fetched");
  assert.equal(calls[0]!.redirect, "manual", "redirects are followed by hand");

  // Path-style S3 is off the list: it serves any customer's bucket.
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(
        stubFetch(() =>
          redirect("https://s3.us-west-2.amazonaws.com/any-bucket/x.png"),
        ),
      ),
    ),
    422,
    "NOTION_IMAGE_UNAVAILABLE",
  );

  // Plain http on an allowed host is off the list too.
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => redirect("http://img.notionusercontent.com/x.png"))),
    ),
    422,
    "NOTION_IMAGE_UNAVAILABLE",
  );
});

void test("follows at most 3 redirects, each to a listed host", async () => {
  const calls: Call[] = [];
  const chain = [
    "https://file.notion.so/one",
    "/two",
    "https://img.notionusercontent.com/three.png",
  ];
  const fetchImpl = stubFetch(() => {
    const next = chain[calls.length - 1];
    return next ? redirect(next) : image(PNG, "image/png");
  }, calls);
  const result = await importNotionImage(
    { blockId: BLOCK_ID, spaceId: SPACE_ID, source: ATTACHMENT },
    deps(fetchImpl),
  );
  assert.deepEqual(result, { kind: "media", mediaId: MEDIA_ID });
  assert.equal(calls[2]!.url, "https://file.notion.so/two");
  assert.equal(calls.length, 4);

  // A fourth redirect is refused.
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => redirect("https://file.notion.so/again"))),
    ),
    422,
    "NOTION_IMAGE_UNAVAILABLE",
  );
});

void test("a refusal by Notion is NOTION_IMAGE_UNAVAILABLE", async () => {
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => new Response("no", { status: 403 }))),
    ),
    422,
    "NOTION_IMAGE_UNAVAILABLE",
  );
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps((async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch),
    ),
    422,
    "NOTION_IMAGE_UNAVAILABLE",
  );
});

void test("refuses non-image content", async () => {
  for (const [body, type] of [
    ["<html><script>alert(1)</script></html>", "text/html"],
    ["{}", "application/json"],
    ["<svg/>", "text/xml"],
  ] as const) {
    await refused(
      importNotionImage(
        { blockId: BLOCK_ID, source: ATTACHMENT },
        deps(stubFetch(() => image(body, type))),
      ),
      422,
      "NOTION_IMAGE_NOT_SUPPORTED",
    );
  }
  // Said to be a PNG, but is not one.
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => image("<html></html>", "image/png"))),
    ),
    422,
    "NOTION_IMAGE_NOT_SUPPORTED",
  );
  // An SVG that is not SVG text.
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => image("<html></html>", "image/svg+xml"))),
    ),
    422,
    "NOTION_IMAGE_NOT_SUPPORTED",
  );
});

void test("refuses over 10 MB", async () => {
  assert.equal(NOTION_IMAGE_MAX_BYTES, 10 * 1024 * 1024);
  const big = Buffer.concat([PNG, Buffer.alloc(NOTION_IMAGE_MAX_BYTES)]);
  // Said up front.
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(
        stubFetch(() =>
          image(big, "image/png", { "content-length": String(big.length) }),
        ),
      ),
    ),
    422,
    "NOTION_IMAGE_TOO_LARGE",
  );
  // Not said: counted while reading.
  const stream = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 11; i += 1) {
          controller.enqueue(new Uint8Array(1024 * 1024));
        }
        controller.close();
      },
    });
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => image(stream(), "image/png"))),
    ),
    422,
    "NOTION_IMAGE_TOO_LARGE",
  );
  // An SVG over 150,000 characters.
  const longSvg = `<svg xmlns="http://www.w3.org/2000/svg">${"<g/>".repeat(40_000)}</svg>`;
  await refused(
    importNotionImage(
      { blockId: BLOCK_ID, source: ATTACHMENT },
      deps(stubFetch(() => image(longSvg, "image/svg+xml"))),
    ),
    422,
    "NOTION_IMAGE_TOO_LARGE",
  );
});

void test("returns svg text for an SVG, and stores nothing", async () => {
  const stored: StoredNotionImage[] = [];
  const calls: Call[] = [];
  const result = await importNotionImage(
    {
      blockId: BLOCK_ID,
      spaceId: SPACE_ID,
      source: "https://www.notion.so/icons/compass_blue.svg",
    },
    deps(
      stubFetch(() => image(SVG, "image/svg+xml; charset=utf-8"), calls),
      stored,
    ),
  );
  assert.deepEqual(result, { kind: "svg", svg: SVG });
  assert.deepEqual(stored, []);
  assert.equal(calls[0]!.url, "https://www.notion.so/icons/compass_blue.svg");
});

void test("returns an SVG cleaned of script, handlers and outside links", async () => {
  const unsafe =
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script>' +
    '<a href="javascript:alert(1)"><circle r="4"/></a>' +
    '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject></svg>';
  const result = await importNotionImage(
    {
      blockId: BLOCK_ID,
      spaceId: SPACE_ID,
      source: "https://www.notion.so/icons/compass_blue.svg",
    },
    deps(stubFetch(() => image(unsafe, "image/svg+xml"))),
  );
  assert.deepEqual(result, {
    kind: "svg",
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><a><circle r="4"/></a></svg>',
  });
});

void test("stores a raster picture as protected media and answers its id", async () => {
  const stored: StoredNotionImage[] = [];
  const result = await importNotionImage(
    { blockId: BLOCK_ID, spaceId: SPACE_ID, source: ATTACHMENT },
    deps(
      stubFetch(() => image(PNG, "image/png")),
      stored,
    ),
  );
  assert.deepEqual(result, { kind: "media", mediaId: MEDIA_ID });
  assert.equal(stored.length, 1);
  assert.equal(stored[0]!.contentType, "image/png");
  assert.ok(stored[0]!.bytes.equals(PNG));
  assert.match(stored[0]!.filename, /\.png$/);
});

void test("every request to Notion says who is asking", async () => {
  // Notion's edge refuses a request with no name of its own (403), so each
  // hop, the redirect included, must carry ours.
  const calls: Call[] = [];
  const fetchImpl = stubFetch(
    (url) =>
      url.startsWith("https://www.notion.so/")
        ? redirect("https://img.notionusercontent.com/s3/picture.svg")
        : image(SVG, "image/svg+xml"),
    calls,
  );
  const result = await importNotionImage(
    { blockId: BLOCK_ID, spaceId: SPACE_ID, source: ATTACHMENT },
    deps(fetchImpl),
  );
  assert.equal(result.kind, "svg");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.userAgent, NOTION_IMAGE_USER_AGENT);
  }
});
