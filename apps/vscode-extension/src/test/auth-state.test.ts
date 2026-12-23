import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorSignInStateSchema } from "@veolms/contracts";

import { createAuth } from "../auth.ts";
import { SiteList } from "../sites.ts";
import { createTokenStore } from "../tokens.ts";

const SITE = "https://learn.example.com";
const OTHER = "https://other.example.com";

function setup(opts: { confirm?: boolean; randomState?: () => string } = {}) {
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
    exchanged: [] as string[],
  };
  const auth = createAuth({
    api: {
      exchangeCode: async (site: string, code: string) => {
        log.exchanged.push(`${site} ${code}`);
        return { token: "t", tokenId: "i", user: { id: "u", name: "Asha" } };
      },
    },
    tokens,
    sites,
    openExternal: async (url) => void log.opened.push(url),
    confirm: async (m) => (log.confirms.push(m), opts.confirm ?? false),
    showError: () => {},
    showInfo: () => {},
    now: () => time,
    fixedSite: null,
    editor: "vscode",
    ...(opts.randomState ? { randomState: opts.randomState } : {}),
  });
  /** The state on the connect page the extension opened last. */
  const stateOf = (n = -1) =>
    new URL(log.opened.at(n)!).searchParams.get("state")!;
  const link = (site: string, code: string, state?: string) => ({
    path: "/auth",
    query:
      `site=${encodeURIComponent(site)}&code=${code}` +
      (state === undefined ? "" : `&state=${encodeURIComponent(state)}`),
  });
  return {
    auth,
    log,
    stateOf,
    link,
    advance: (ms: number) => void (time += ms),
  };
}

describe("a sign-in carries a state of its own", () => {
  it("opens the connect page with a random state of at least 128 bits", async () => {
    const t = setup();
    await t.auth.startSignIn(SITE);
    const url = new URL(t.log.opened[0]!);
    assert.equal(`${url.origin}${url.pathname}`, `${SITE}/editor/connect`);
    const state = url.searchParams.get("state")!;
    assert.ok(editorSignInStateSchema.safeParse(state).success, state);
    assert.ok(Buffer.from(state, "base64url").length >= 16, state);
  });

  it("makes a new state for every sign-in", async () => {
    const t = setup();
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      await t.auth.startSignIn(SITE);
      seen.add(t.stateOf());
    }
    assert.equal(seen.size, 20);
  });

  it("takes a link with this sign-in's site and state without asking", async () => {
    const t = setup();
    await t.auth.startSignIn(SITE);
    await t.auth.handleUri(t.link(SITE, "c1", t.stateOf()));
    assert.deepEqual(t.log.confirms, []);
    assert.deepEqual(t.log.exchanged, [`${SITE} c1`]);
  });

  it("asks first when the link has the wrong state, and uses nothing before the answer", async () => {
    const t = setup({ confirm: false });
    await t.auth.startSignIn(SITE);
    await t.auth.handleUri(t.link(SITE, "forged", "x".repeat(22)));
    assert.deepEqual(t.log.confirms, [`Sign in to ${SITE}?`]);
    assert.deepEqual(t.log.exchanged, []);
  });

  it("asks first when the link has no state", async () => {
    const t = setup({ confirm: false });
    await t.auth.startSignIn(SITE);
    await t.auth.handleUri(t.link(SITE, "forged"));
    await t.auth.handleUri(t.link(SITE, "forged", ""));
    assert.equal(t.log.confirms.length, 2);
    assert.deepEqual(t.log.exchanged, []);
  });

  it("asks first when the state belongs to a sign-in for another site", async () => {
    const t = setup({ confirm: false });
    await t.auth.startSignIn(SITE);
    const siteState = t.stateOf();
    await t.auth.startSignIn(OTHER);
    await t.auth.handleUri(t.link(OTHER, "c1", siteState));
    assert.equal(t.log.confirms.length, 1);
    assert.deepEqual(t.log.exchanged, []);
  });

  it("a forged link does not use up the real sign-in", async () => {
    const t = setup({ confirm: false });
    await t.auth.startSignIn(SITE);
    await t.auth.handleUri(t.link(SITE, "forged", "y".repeat(22)));
    await t.auth.handleUri(t.link(SITE, "real", t.stateOf()));
    assert.equal(t.log.confirms.length, 1, "only the forged one asked");
    assert.deepEqual(t.log.exchanged, [`${SITE} real`]);
  });

  it("the right state works once", async () => {
    const t = setup({ confirm: false });
    await t.auth.startSignIn(SITE);
    const state = t.stateOf();
    await t.auth.handleUri(t.link(SITE, "c1", state));
    await t.auth.handleUri(t.link(SITE, "c2", state));
    assert.deepEqual(t.log.exchanged, [`${SITE} c1`]);
    assert.equal(t.log.confirms.length, 1);
  });

  it("asks first when the sign-in is older than 10 minutes, whatever the state", async () => {
    const t = setup({ confirm: false });
    await t.auth.startSignIn(SITE);
    t.advance(10 * 60_000 + 1);
    await t.auth.handleUri(t.link(SITE, "c1", t.stateOf()));
    assert.equal(t.log.confirms.length, 1);
    assert.deepEqual(t.log.exchanged, []);
  });

  it("still exchanges after a yes when the state is wrong", async () => {
    const t = setup({ confirm: true });
    await t.auth.startSignIn(SITE);
    await t.auth.handleUri(t.link(SITE, "c1", "z".repeat(22)));
    assert.deepEqual(t.log.exchanged, [`${SITE} c1`]);
  });

  it("uses the state it is given", async () => {
    const t = setup({ randomState: () => "fixedstate-fixedstate" });
    await t.auth.startSignIn(SITE);
    assert.deepEqual(t.log.opened, [
      `${SITE}/editor/connect?state=fixedstate-fixedstate&app=vscode`,
    ]);
  });
});
