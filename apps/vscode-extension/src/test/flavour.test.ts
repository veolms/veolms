import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { id, siteFor } from "../flavour.ts";

const PRO = { fixedSite: "https://procodrr.com" };
const read = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../flavours/${name}.json`, import.meta.url),
      "utf8",
    ),
  );

describe("siteFor", () => {
  it("keeps the fixed site unless development points elsewhere", () => {
    const devSite = "http://localhost:43990";
    assert.equal(
      siteFor(PRO, { development: false, devSite }),
      "https://procodrr.com",
    );
    assert.equal(siteFor(PRO, { development: true, devSite }), devSite);
  });

  it("gives no fixed site to the open flavour", () => {
    assert.equal(
      siteFor(
        { fixedSite: null },
        { development: true, devSite: "http://localhost:1" },
      ),
      null,
    );
  });

  it("refuses an http dev site off localhost", () => {
    assert.throws(() =>
      siteFor(PRO, { development: true, devSite: "http://evil.example" }),
    );
  });
});

describe("flavour", () => {
  it("prefixes ids with the veolms name when nothing is injected", () => {
    assert.equal(id("signIn"), "veolms.signIn");
  });

  it("ships both flavour files with the agreed values", () => {
    const pro = read("procodrr");
    assert.deepEqual(
      [pro.name, pro.publisher, pro.displayName, pro.fixedSite],
      ["procodrr", "procodrr", "ProCodrr", "https://procodrr.com"],
    );
    const veo = read("veolms");
    assert.deepEqual(
      [veo.name, veo.publisher, veo.displayName, veo.fixedSite],
      ["veolms", "veolms", "VeoLMS", null],
    );
  });
});
