/// <reference types="node" />
/**
 * A Veo Media lesson carries its playback token in the URL path. When the
 * token is renewed, every request after that goes with the new one in its
 * place; addresses without such a token are left alone.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { pathTokenCacheKey, withPathToken } from "../hls-inline-manifest";

const OLD =
  "pk_ce7nxa2cyycv.1797860344.by9vcmdfbGduYTh5Y2RmY2NwbTdzbjEyc2svdi92aWRfa3hiZGprcGRybzlpaHpwMGI3anEv.NmM4YTZjYTAtYTk4Yy00Mjk5LWE1NjAtOWVjYjlkZjhjMmZk.1b68a13fc11aba23689e75fa100b7e758e927ea36a3fa2ae86e7d5d27c14e3e6";
const NEW =
  "pk_ce7nxa2cyycv.1797867544.by9vcmdfbGduYTh5Y2RmY2NwbTdzbjEyc2svdi92aWRfa3hiZGprcGRybzlpaHpwMGI3anEv.NmM4YTZjYTAtYTk4Yy00Mjk5LWE1NjAtOWVjYjlkZjhjMmZk.aa68a13fc11aba23689e75fa100b7e758e927ea36a3fa2ae86e7d5d27c14e3e7";
const NO_VIEWER = "pk_1.1797860344.by9vcmdf.abcdef0123";

describe("withPathToken", () => {
  it("puts the renewed token in place of the old one", () => {
    const segment = `https://delivery.test/t/${OLD}/r1/audio/opus/e01/seg-00017.m4s?veo_hls_cache=cors-v2`;
    assert.equal(
      withPathToken(segment, NEW),
      `https://delivery.test/t/${NEW}/r1/audio/opus/e01/seg-00017.m4s?veo_hls_cache=cors-v2`,
    );
    assert.equal(
      withPathToken(`https://delivery.test/t/${NO_VIEWER}/r2/master.m3u8`, NEW),
      `https://delivery.test/t/${NEW}/r2/master.m3u8`,
    );
  });

  it("leaves an address without a path token alone", () => {
    for (const uri of [
      "https://cdn.test/protected/media/x/master.m3u8?t=0123456789abcdef0123456789abcdef01234567",
      "https://site.test/t/plain-folder/seg-1.m4s",
      "data:application/vnd.apple.mpegurl;charset=utf-8,%23EXTM3U",
    ]) {
      assert.equal(withPathToken(uri, NEW), uri);
    }
  });

  it("is the same address when the token is the same", () => {
    const uri = `https://delivery.test/t/${NEW}/r1/master.m3u8`;
    assert.equal(withPathToken(uri, NEW), uri);
  });
});

describe("pathTokenCacheKey", () => {
  const segment = (token: string) =>
    `https://delivery.test/t/${token}/r1/audio/opus/e01/seg-00017.m4s?veo_hls_cache=cors-v2`;

  it("gives two addresses that differ only in token the same key", () => {
    assert.equal(
      pathTokenCacheKey(segment(OLD)),
      pathTokenCacheKey(segment(NEW)),
    );
    assert.equal(
      pathTokenCacheKey(segment(OLD)),
      segment(OLD.split(".").slice(2, 4).join(".")),
    );
  });

  it("keeps the video and the viewer apart", () => {
    const [kid, exp, folder, viewer, sig] = OLD.split(".");
    const otherViewer = [kid, exp, folder, "b3RoZXI", sig].join(".");
    const otherVideo = [kid, exp, "b3RoZXI", viewer, sig].join(".");
    assert.notEqual(
      pathTokenCacheKey(segment(OLD)),
      pathTokenCacheKey(segment(otherViewer)),
    );
    assert.notEqual(
      pathTokenCacheKey(segment(OLD)),
      pathTokenCacheKey(segment(otherVideo)),
    );
    assert.equal(
      pathTokenCacheKey(`https://delivery.test/t/${NO_VIEWER}/r2/seg-1.m4s`),
      "https://delivery.test/t/by9vcmdf/r2/seg-1.m4s",
    );
  });

  it("leaves an address without a path token alone", () => {
    const uri = "https://cdn.test/protected/transcoded/x/720/seg-1.m4s";
    assert.equal(pathTokenCacheKey(uri), uri);
  });
});
