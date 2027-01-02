/// <reference types="node" />
import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

// The player runs Shaka's minified build with patches/shaka-player@5.2.7.patch
// (16 and 29 Dec 2026). A Shaka upgrade drops the patch: re-check its bugs on
// the new version (docs/video-hls-av-sync.md) and patch it again.
const compiled = readFileSync(
  createRequire(import.meta.url).resolve("shaka-player"),
  "utf8",
);

describe("patched Shaka build", () => {
  it("places split muxed TS audio by the segment's own head start", () => {
    assert.ok(compiled.includes("veoV[0].pts/9E4-v"));
  });

  it("re-anchors the next append after a buffer cut ahead of the playhead", () => {
    assert.ok(compiled.includes("d?(b.kd=!0,e=a.g.Zb()"));
  });

  it("counts a DASH piece's size in bytes, not bits", () => {
    const source = /function yk\(a\)\{.*?return null\}/su.exec(compiled)?.[0];
    assert.ok(source, "Shaka's size of a piece was not found");
    const sizeOf = new Function(`${source}; return yk;`)() as (
      piece: object,
    ) => number;
    // 4 s of 2 Mbit/s are 1 MB.
    assert.equal(
      sizeOf({ bandwidth: 2_000_000, startTime: 8, endTime: 12, h: [] }),
      1_000_000,
    );
  });

  describe("drops the piece under way for one of another quality", () => {
    const source = /k\?\(\(l=l\.ia\).*?:g=!0/su.exec(compiled)?.[0];
    const ask = (options: {
      heldSeconds: number;
      line: number;
      leftBytes: number;
      newBytes: number;
      automatic?: boolean;
      rate?: number;
    }): boolean => {
      assert.ok(source, "Shaka's decision was not found");
      return new Function(
        "a, b, k",
        `let g = 0, h = ${options.heldSeconds}, l = {}; ${source}; return g;`,
      )(
        {
          g: {
            getBandwidthEstimate: () => options.line,
            // getPlaybackRate
            eb: () => options.rate ?? 1,
          },
          i: { rebufferingGoal: 1.5 },
        },
        {
          Fg: options.automatic ?? true,
          ab: { h: { g: options.leftBytes } },
        },
        options.newBytes,
      ) as boolean;
    };

    it("when it would come too late and the other one sooner", () => {
      const slow = { heldSeconds: 4, line: 1_000_000, newBytes: 350_000 };
      assert.equal(ask({ ...slow, leftBytes: 900_000 }), true);
    });

    it("but not when it still comes in time", () => {
      const deep = { heldSeconds: 20, line: 1_000_000, newBytes: 350_000 };
      assert.equal(ask({ ...deep, leftBytes: 900_000 }), false);
    });

    it("counting the video held for as long as it lasts at the speed it plays", () => {
      // 12 s held, 7.2 s to go.
      const piece = { heldSeconds: 12, line: 1_000_000, newBytes: 350_000 };
      assert.equal(ask({ ...piece, leftBytes: 900_000 }), false);
      assert.equal(ask({ ...piece, leftBytes: 900_000, rate: 2 }), true);
      assert.equal(ask({ ...piece, leftBytes: 900_000, rate: 0.5 }), false);
    });

    it("nor when less of it is left than the other one weighs", () => {
      const nearlyThere = { heldSeconds: 4, line: 1_000_000 };
      assert.equal(
        ask({ ...nearlyThere, leftBytes: 100_000, newBytes: 350_000 }),
        false,
      );
    });

    it("and at once, as before, for a quality picked by hand", () => {
      const deep = { heldSeconds: 20, line: 8_000_000, automatic: false };
      assert.equal(
        ask({ ...deep, leftBytes: 100_000, newBytes: 1_000_000 }),
        true,
      );
      // At any speed: the pick is not to wait for the old piece's end.
      assert.equal(
        ask({ ...deep, leftBytes: 100_000, newBytes: 1_000_000, rate: 16 }),
        true,
      );
    });
  });

  /**
   * Shaka's own decryption of locked lessons (Apple browsers), run whole in
   * the shipped file: a first piece and a picture or sound piece go in, the
   * decrypted piece comes out. The samples are encrypted here, after ISO/IEC
   * 23001-7 "cbcs": each protected range starts again with the same IV, only
   * the encrypted blocks are chained, and a part block at the end stays clear.
   */
  describe("decrypts a locked piece in page script", () => {
    const key = randomBytes(16);
    const keyId = randomBytes(16);
    const iv = randomBytes(16);

    const u32 = (value: number) => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value);
      return bytes;
    };
    const box = (type: string, ...parts: Uint8Array[]) => {
      const body = Buffer.concat(parts);
      return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]);
    };

    type Lock = { crypt: number; skip: number; sound?: boolean };
    /** Clear and protected bytes in turn; none: all of it is protected. */
    type Ranges = [clear: number, locked: number][];

    function encrypt(range: Buffer, { crypt, skip }: Lock): Buffer {
      const out = Buffer.from(range);
      const cipher = createCipheriv("aes-128-cbc", key, iv);
      // 0:0 means every block.
      const pattern = crypt + skip || 1;
      for (let block = 0; (block + 1) * 16 <= range.length; block += 1) {
        if (block % pattern < (crypt || 1)) {
          const at = block * 16;
          cipher.update(range.subarray(at, at + 16)).copy(out, at);
        }
      }
      return out;
    }

    function firstPiece({ crypt, skip, sound }: Lock): Buffer {
      const lock = box(
        "sinf",
        box("frma", Buffer.from(sound ? "Opus" : "av01")),
        box("schm", u32(0), Buffer.from("cbcs"), u32(0x10000)),
        box(
          "schi",
          box(
            "tenc",
            u32(0x1000000),
            Buffer.from([0, (crypt << 4) | skip, 1, 0]),
            keyId,
            Buffer.from([16]),
            iv,
          ),
        ),
      );
      const entry = box(
        sound ? "enca" : "encv",
        Buffer.alloc(sound ? 28 : 78),
        lock,
      );
      const table = box("stbl", box("stsd", u32(0), u32(1), entry));
      const track = box(
        "tkhd",
        u32(0),
        u32(0),
        u32(0),
        u32(1),
        Buffer.alloc(68),
      );
      return box("moov", box("trak", track, box("mdia", box("minf", table))));
    }

    function mediaPiece(sample: Buffer, ranges: Ranges): Buffer {
      const lengths = ranges.map(([clear, locked]) => {
        const entry = Buffer.alloc(6);
        entry.writeUInt16BE(clear);
        entry.writeUInt32BE(locked, 2);
        return entry;
      });
      const count = Buffer.from([0, ranges.length]);
      const traf = box(
        "traf",
        box("tfhd", u32(0), u32(1)),
        box("trun", u32(0x200), u32(1), u32(sample.length)),
        ...(ranges.length
          ? [box("senc", u32(2), u32(1), count, ...lengths)]
          : []),
      );
      return Buffer.concat([box("moof", traf), box("mdat", sample)]);
    }

    async function decrypt(first: Buffer, media: Buffer): Promise<Buffer> {
      const names =
        /function (\w+)\(\)\{this\.h=null;this\.j=new Map;this\.i=this\.g=null\}function (\w+)\(a,b,c,d\)/u.exec(
          compiled,
        );
      assert.ok(names, "Shaka's decryptor was not found");
      const end = compiled.lastIndexOf("}).call(exportTo,");
      const shaka = {} as {
        polyfill: { Map: { install: () => void } };
        decryptor: object;
        decrypt: (
          decryptor: object,
          data: Uint8Array,
          isFirst: boolean,
          drm: { clearKeys: Map<string, string> },
        ) => Promise<Uint8Array>;
      };
      new Function(
        "window",
        "self",
        "exports",
        `${compiled.slice(0, end)};exports.decryptor=new ${names[1]};exports.decrypt=${names[2]};${compiled.slice(end)}`,
      )(globalThis, globalThis, shaka);
      shaka.polyfill.Map.install();
      const drm = {
        clearKeys: new Map([
          [keyId.toString("base64url"), key.toString("base64url")],
        ]),
      };
      // Plain byte arrays, as in a browser: slice() of a Buffer copies nothing.
      const run = (data: Buffer, isFirst: boolean) =>
        shaka.decrypt(shaka.decryptor, new Uint8Array(data), isFirst, drm);
      await run(first, true);
      return Buffer.from(await run(media, false));
    }

    async function comesBackWhole(
      lock: Lock,
      ranges: Ranges,
      length = 0,
    ): Promise<void> {
      const parts = (ranges.length ? ranges : [[0, length] as const]).map(
        ([clear, locked]) => [randomBytes(clear), randomBytes(locked)] as const,
      );
      const original = Buffer.concat(parts.flat());
      const locked = Buffer.concat(
        parts.flatMap(([clear, range]) => [clear, encrypt(range, lock)]),
      );
      assert.notDeepEqual(locked, original);
      const media = await decrypt(firstPiece(lock), mediaPiece(locked, ranges));
      assert.equal(
        media.subarray(-original.length).toString("hex"),
        original.toString("hex"),
      );
    }

    const picture: Lock = { crypt: 1, skip: 9 };
    const threeTiles: Ranges = [
      [21, 25 * 16 + 7],
      [3, 18 * 16],
      [4, 30 * 16 + 9],
    ];

    it("a picture of several tiles, each a protected range of its own", () =>
      comesBackWhole(picture, threeTiles));

    it("the same with five blocks of ten encrypted", () =>
      comesBackWhole({ crypt: 5, skip: 5 }, threeTiles));

    it("a picture with one protected range", () =>
      comesBackWhole(picture, [[21, 25 * 16 + 7]]));

    it("a picture protected from its first byte to its last", () =>
      comesBackWhole(picture, [], 25 * 16 + 7));

    it("sound, every whole block encrypted", () =>
      comesBackWhole({ crypt: 0, skip: 0, sound: true }, [], 20 * 16 + 5));

    // Plain Shaka makes one call for each 16 bytes, thousands for a second of play.
    describe("in one step where no block is skipped", () => {
      for (const [name, lock] of [
        ["0:0", { crypt: 0, skip: 0, sound: true }],
        ["1:0", { crypt: 1, skip: 0, sound: true }],
      ] as const) {
        it(`sound marked ${name}, with a part block at the end`, async (t) => {
          const calls = t.mock.method(crypto.subtle, "decrypt").mock;
          await comesBackWhole(lock, [], 20 * 16 + 5);
          assert.equal(calls.callCount(), 1);
        });
      }

      it("sound of whole blocks only", async (t) => {
        const calls = t.mock.method(crypto.subtle, "decrypt").mock;
        await comesBackWhole({ crypt: 0, skip: 0, sound: true }, [], 20 * 16);
        assert.equal(calls.callCount(), 1);
      });

      it("one step for each range of a frame", async (t) => {
        const calls = t.mock.method(crypto.subtle, "decrypt").mock;
        await comesBackWhole({ crypt: 0, skip: 0 }, threeTiles);
        assert.equal(calls.callCount(), 3);
      });

      it("a frame shorter than a block stays as it is", async (t) => {
        const calls = t.mock.method(crypto.subtle, "decrypt").mock;
        const sample = randomBytes(9);
        const media = await decrypt(
          firstPiece({ crypt: 0, skip: 0, sound: true }),
          mediaPiece(sample, []),
        );
        assert.deepEqual(media.subarray(-9), sample);
        assert.equal(calls.callCount(), 0);
      });
    });
  });
});
