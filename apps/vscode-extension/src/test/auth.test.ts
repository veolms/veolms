import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../api.ts";
import { createAuth } from "../auth.ts";
import { SiteList } from "../sites.ts";
import { createTokenStore } from "../tokens.ts";

const SITE = "https://learn.example.com";

function setup(
  opts: {
    exchange?: () => Promise<unknown>;
    confirm?: boolean;
    fixedSite?: string;
    editor?: string;
  } = {},
) {
  const data = new Map<string, unknown>();
  const sites = new SiteList({
    get: <T>(k: string, d: T) => (data.has(k) ? (data.get(k) as T) : d),
    update: async (k, v) => void data.set(k, v),
  });
  const secret = new Map<string, string>();
  const tokens = createTokenStore({
    get: async (k) => secret.get(k),
    store: async (k, v) => void secret.set(k, v),
    delete: async (k) => void secret.delete(k),
  });
  let time = 1_000_000;
  const log = {
    opened: [] as string[],
    confirms: [] as string[],
    errors: [] as string[],
    infos: [] as string[],
    exchanged: [] as string[],
  };
  const auth = createAuth({
    api: {
      exchangeCode: async (site: string, code: string) => {
        log.exchanged.push(`${site} ${code}`);
        if (opts.exchange) return (await opts.exchange()) as never;
        return {
          token: "tok",
          tokenId: "tid",
          user: { id: "u", name: "Asha" },
        };
      },
    },
    tokens,
    sites,
    openExternal: async (url) => void log.opened.push(url),
    confirm: async (m) => (log.confirms.push(m), opts.confirm ?? true),
    showError: (m) => void log.errors.push(m),
    showInfo: (m) => void log.infos.push(m),
    now: () => time,
    fixedSite: opts.fixedSite ?? null,
    editor: opts.editor ?? "vscode",
  });
  return {
    auth,
    tokens,
    sites,
    log,
    advance: (ms: number) => void (time += ms),
  };
}

const uri = (query: string, path = "/auth") => ({ path, query });
const q = (site: string, code = "c1", state?: string) =>
  `site=${encodeURIComponent(site)}&code=${code}${state ? `&state=${encodeURIComponent(state)}` : ""}`;
/** The state on the connect page the extension opened last: a sign-in link carries it back. */
const stateOf = (log: { opened: string[] }) =>
  new URL(log.opened.at(-1)!).searchParams.get("state")!;

describe("auth", () => {
  it("starts a sign-in by opening <site>/editor/connect", async () => {
    const { auth, log } = setup();
    await auth.startSignIn(SITE);
    // The page is the connect page; the query carries this sign-in's state.
    assert.equal(log.opened.length, 1);
    const opened = new URL(log.opened[0]!);
    assert.equal(
      `${opened.origin}${opened.pathname}`,
      `${SITE}/editor/connect`,
    );
  });

  it("tells the site which editor to send the browser back to", async () => {
    const { auth, log } = setup({ editor: "cursor" });
    await auth.startSignIn(SITE);
    const opened = new URL(log.opened[0]!);
    assert.equal(opened.searchParams.get("app"), "cursor");
    assert.ok(opened.searchParams.get("state"));
  });

  it("exchanges a code for a sign-in this extension started, without asking", async () => {
    const { auth, tokens, sites, log } = setup();
    await auth.startSignIn(SITE);
    await auth.handleUri(uri(q(SITE, "c1", stateOf(log))));
    assert.deepEqual(log.confirms, []);
    assert.deepEqual(log.exchanged, [`${SITE} c1`]);
    assert.deepEqual(await tokens.get(SITE), {
      token: "tok",
      tokenId: "tid",
      userName: "Asha",
      userId: "u",
    });
    assert.equal(sites.active(), SITE);
    assert.deepEqual(log.errors, []);
  });

  it("matches the pending sign-in after the site is normalised", async () => {
    const { auth, log } = setup();
    await auth.startSignIn(SITE);
    await auth.handleUri(
      uri(q("HTTPS://Learn.Example.com/", "c1", stateOf(log))),
    );
    assert.deepEqual(log.confirms, []);
    assert.equal(log.exchanged.length, 1);
  });

  it("asks first when nothing was started for that site", async () => {
    const { auth, log } = setup({ confirm: false });
    await auth.handleUri(uri(q(SITE)));
    assert.deepEqual(log.confirms, [`Sign in to ${SITE}?`]);
    assert.deepEqual(log.exchanged, []);
  });

  it("asks first when the pending sign-in is for another site", async () => {
    const { auth, log } = setup({ confirm: false });
    await auth.startSignIn("https://other.example.com");
    await auth.handleUri(uri(q(SITE)));
    assert.equal(log.confirms.length, 1);
    assert.deepEqual(log.exchanged, []);
  });

  it("asks first when the pending sign-in is older than 10 minutes", async () => {
    const { auth, log, advance } = setup({ confirm: false });
    await auth.startSignIn(SITE);
    advance(10 * 60_000 + 1);
    await auth.handleUri(uri(q(SITE)));
    assert.equal(log.confirms.length, 1);
    assert.deepEqual(log.exchanged, []);
  });

  it("a pending sign-in works once", async () => {
    const { auth, log } = setup({ confirm: false });
    await auth.startSignIn(SITE);
    await auth.handleUri(uri(q(SITE, "c1", stateOf(log))));
    await auth.handleUri(uri(q(SITE, "c2", stateOf(log))));
    assert.equal(log.exchanged.length, 1);
    assert.equal(log.confirms.length, 1);
  });

  it("exchanges after a yes and adds the site", async () => {
    const { auth, tokens, sites, log } = setup({ confirm: true });
    await auth.handleUri(uri(q(SITE)));
    assert.equal(log.exchanged.length, 1);
    assert.equal((await tokens.get(SITE))?.userName, "Asha");
    assert.deepEqual(sites.list(), [SITE]);
  });

  it("a refused exchange shows a plain message and stores nothing", async () => {
    const { auth, tokens, sites, log } = setup({
      exchange: async () => {
        throw new ApiError(401, "refused");
      },
    });
    await auth.startSignIn(SITE);
    await auth.handleUri(uri(q(SITE)));
    assert.equal(await tokens.get(SITE), undefined);
    assert.deepEqual(sites.list(), []);
    assert.equal(log.errors.length, 1);
    assert.match(log.errors[0]!, /could not sign in/i);
    assert.doesNotMatch(log.errors[0]!, /c1/);
  });

  it("ignores other paths, a missing code, and unusable sites", async () => {
    const { auth, log } = setup();
    await auth.startSignIn(SITE);
    await auth.handleUri(uri(q(SITE), "/other"));
    await auth.handleUri(uri(`site=${encodeURIComponent(SITE)}`));
    await auth.handleUri(uri("code=c1"));
    await auth.handleUri(uri(q("http://learn.example.com")));
    await auth.handleUri(uri(q("garbage here")));
    assert.deepEqual(log.exchanged, []);
    assert.deepEqual(log.confirms, []);
  });

  describe("with a fixed site", () => {
    const FIXED = "https://procodrr.com";
    for (const site of [
      "https://www.procodrr.com",
      "http://procodrr.com",
      "https://evil.example",
      "not a site",
    ])
      it(`refuses ${site} before any confirm, network call or token`, async () => {
        const { auth, tokens, log } = setup({ fixedSite: FIXED });
        await auth.handleUri(uri(q(site)));
        assert.deepEqual(log.errors, [
          "This extension opens procodrr.com only.",
        ]);
        assert.deepEqual(log.confirms, []);
        assert.deepEqual(log.exchanged, []);
        assert.equal(await tokens.get(site), undefined);
      });

    it("still signs in to the fixed site", async () => {
      const { auth, log } = setup({ fixedSite: FIXED });
      await auth.startSignIn(FIXED);
      await auth.handleUri(uri(q(FIXED, "c1", stateOf(log))));
      assert.deepEqual(log.exchanged, [`${FIXED} c1`]);
      assert.deepEqual(log.errors, []);
    });
  });
});
