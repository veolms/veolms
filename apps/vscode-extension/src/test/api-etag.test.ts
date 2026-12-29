import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorCoursesSchema } from "@veolms/contracts";

import { ApiError, createApi } from "../api.ts";
import { createTokenStore, type SecretStore } from "../tokens.ts";

const A = "https://a.example.com";
const B = "https://b.example.com";
const COURSE = { id: crypto.randomUUID(), title: "Node", slug: "node" };
const PATH = "/editor/courses";

function secrets(): SecretStore {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k),
    store: async (k, v) => void data.set(k, v),
    delete: async (k) => void data.delete(k),
  };
}

/** A site that tags its answer and says 304 to a caller who has it already. */
async function setup(site: { etag?: string; titles?: Record<string, string> }) {
  const tokens = createTokenStore(secrets());
  const signIn = (origin: string, token: string) =>
    tokens.set(origin, { token, tokenId: `id-${token}`, userName: token });
  await signIn(A, "asha");
  await signIn(B, "asha");
  /** The `if-none-match` of each call, in order. */
  const asked: (string | undefined)[] = [];
  let refuse = false;
  const api = createApi({
    fetch: async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      asked.push(headers["if-none-match"]);
      if (refuse) return new Response("{}", { status: 401 });
      const tag: Record<string, string> = site.etag ? { etag: site.etag } : {};
      if (site.etag && headers["if-none-match"] === site.etag)
        return new Response(null, { status: 304, headers: tag });
      const title = site.titles?.[headers.authorization!] ?? "Node";
      return new Response(
        JSON.stringify({
          success: true,
          statusCode: 200,
          data: { courses: [{ ...COURSE, title }] },
        }),
        { status: 200, headers: tag },
      );
    },
    tokens,
    apiBase: async (origin) => `${origin}/v1`,
    notify: () => {},
  });
  const read = (origin = A, path = PATH) =>
    api.get(origin, path, editorCoursesSchema);
  return { api, asked, read, signIn, refuseAll: () => void (refuse = true) };
}

describe("api.get remembers an answer the site tagged", () => {
  it("sends the tag back and answers 304 from memory, as a copy of its own", async () => {
    const { read, asked } = await setup({ etag: 'W/"one"' });
    const first = await read();
    first.courses[0]!.title = "changed by the caller";
    const second = await read();
    assert.deepEqual(asked, [undefined, 'W/"one"']);
    assert.equal(second.courses[0]!.title, "Node");
    second.courses.length = 0;
    assert.equal((await read()).courses.length, 1);
  });

  it("takes the new answer when the tag no longer matches", async () => {
    const site = { etag: 'W/"one"', titles: {} as Record<string, string> };
    const { read, asked } = await setup(site);
    await read();
    site.etag = 'W/"two"';
    site.titles["Bearer asha"] = "Node 2";
    assert.equal((await read()).courses[0]!.title, "Node 2");
    assert.equal((await read()).courses[0]!.title, "Node 2");
    assert.deepEqual(asked, [undefined, 'W/"one"', 'W/"two"']);
  });

  it("does not remember an answer without a tag", async () => {
    const { read, asked } = await setup({});
    await read();
    await read();
    assert.deepEqual(asked, [undefined, undefined]);
  });

  it("keeps one account's and one site's answer from another", async () => {
    const titles = { "Bearer asha": "Asha's", "Bearer ravi": "Ravi's" };
    const { read, asked, signIn } = await setup({ etag: 'W/"same"', titles });
    assert.equal((await read()).courses[0]!.title, "Asha's");
    await read(B);
    await signIn(A, "ravi");
    assert.equal((await read()).courses[0]!.title, "Ravi's");
    assert.deepEqual(asked, [undefined, undefined, undefined]);
  });

  it("forgets everything on sign-out, by choice or because the site refused", async () => {
    const chosen = await setup({ etag: 'W/"one"' });
    await chosen.read();
    await chosen.api.signOut(A);
    await chosen.signIn(A, "asha");
    await chosen.read();
    // The read, the revoke, the read after signing in again.
    assert.deepEqual(chosen.asked, [undefined, undefined, undefined]);

    const refused = await setup({ etag: 'W/"one"' });
    await refused.read();
    refused.refuseAll();
    await assert.rejects(refused.read(), ApiError);
    await refused.signIn(A, "asha");
    await assert.rejects(refused.read(), ApiError);
    assert.deepEqual(refused.asked, [undefined, 'W/"one"', undefined]);
  });

  it("keeps the 100 newest answers only", async () => {
    const { read, asked } = await setup({ etag: 'W/"one"' });
    for (let i = 0; i <= 100; i += 1) await read(A, `/p/${i}`);
    asked.length = 0;
    await read(A, "/p/100");
    await read(A, "/p/0");
    assert.deepEqual(asked, ['W/"one"', undefined]);
  });
});
