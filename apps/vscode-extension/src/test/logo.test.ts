import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { logoFile, logoSvg } from "../logo.ts";

describe("the logo", () => {
  it("is two-colour for ProCodrr and the text colour for VeoLMS", () => {
    assert.match(logoSvg("procodrr"), /#459BD5/);
    assert.match(logoSvg("procodrr"), /#795CED/);
    assert.doesNotMatch(logoSvg("veolms"), /#[0-9A-F]{6}/i);
    assert.match(logoSvg("veolms"), /currentColor/);
  });

  it("is a decorative inline SVG the panel's CSP allows, 16px unless told", () => {
    for (const name of ["procodrr", "veolms"]) {
      assert.match(logoSvg(name), /^<svg [^>]*aria-hidden="true"/);
      assert.match(logoSvg(name), /width="16" height="16"/);
      assert.match(logoSvg(name, 32), /width="32" height="32"/);
      assert.doesNotMatch(logoSvg(name), /style=/);
    }
  });

  it("is the colour file where the build has one, else the plain one", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    assert.equal(
      logoFile(root, "procodrr"),
      join(root, "media", "procodrr-color.svg"),
    );
    assert.equal(logoFile(root, "veolms"), join(root, "media", "veolms.svg"));
  });
});
