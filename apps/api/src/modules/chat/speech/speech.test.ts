import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createSarvamProvider,
  SpeechProviderError,
} from "./sarvam.provider.ts";
import { keytermsFor } from "./speech.service.ts";
import { readWav } from "./speech.wav.ts";

function wav(seconds: number, { rate = 16_000, channels = 1, bits = 16 } = {}) {
  const dataBytes = Math.round(seconds * rate) * channels * (bits / 8);
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const put = (at: number, text: string) =>
    [...text].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  put(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * (bits / 8), true);
  view.setUint16(32, channels * (bits / 8), true);
  view.setUint16(34, bits, true);
  put(36, "data");
  view.setUint32(40, dataBytes, true);
  return bytes;
}

await test("reads a mono 16-bit WAV and its length", () => {
  const info = readWav(wav(12.5));
  assert.deepEqual(info, { sampleRate: 16_000, seconds: 12.5 });
});

await test("refuses what is not a mono 16-bit PCM WAV", () => {
  assert.equal(readWav(new Uint8Array(10)), null);
  assert.equal(readWav(new TextEncoder().encode("x".repeat(100))), null);
  assert.equal(readWav(wav(1, { channels: 2 })), null);
  assert.equal(readWav(wav(1, { bits: 8 })), null);
  assert.equal(readWav(wav(1, { rate: 96_000 })), null);
});

await test("academy words come first, duplicates go, at most 50", () => {
  const terms = keytermsFor(["ProCodrr", "react", " Claude "]);
  assert.deepEqual(terms.slice(0, 3), ["ProCodrr", "react", "Claude"]);
  assert.equal(terms.filter((t) => t.toLowerCase() === "react").length, 1);
  const many = Array.from({ length: 80 }, (_, i) => `term${i}`);
  assert.equal(keytermsFor(many).length, 50);
});

function fakeFetch(answers: Array<() => Response | Promise<Response>>) {
  const calls: FormData[] = [];
  const impl = (async (_url: unknown, init?: RequestInit) => {
    calls.push(init!.body as FormData);
    const next = answers.shift();
    if (!next) throw new Error("no more answers");
    return next();
  }) as typeof fetch;
  return { impl, calls };
}

await test("sends the right Sarvam mode for each output", async () => {
  for (const [output, mode, language] of [
    ["en", "translate", "unknown"],
    ["hi", "transcribe", "hi-IN"],
    ["hinglish", "translit", "unknown"],
  ] as const) {
    const { impl, calls } = fakeFetch([
      () => Response.json({ transcript: "  hello  " }),
    ]);
    const provider = createSarvamProvider("k".repeat(30), impl);
    const text = await provider.transcribe({
      wav: wav(1),
      output,
      keyterms: ["ProCodrr"],
    });
    assert.equal(text, "hello");
    assert.equal(calls[0]!.get("mode"), mode);
    assert.equal(calls[0]!.get("language_code"), language);
    assert.equal(calls[0]!.get("model"), "saaras:v4");
    assert.equal(calls[0]!.get("keyterms"), '["ProCodrr"]');
  }
});

await test("retries once after a server error, never after a refusal", async () => {
  const retried = fakeFetch([
    () => new Response("oops", { status: 502 }),
    () => Response.json({ transcript: "ok" }),
  ]);
  assert.equal(
    await createSarvamProvider("k".repeat(30), retried.impl).transcribe({
      wav: wav(1),
      output: "en",
      keyterms: [],
    }),
    "ok",
  );
  assert.equal(retried.calls.length, 2);

  const refused = fakeFetch([() => new Response("bad key", { status: 403 })]);
  await assert.rejects(
    createSarvamProvider("k".repeat(30), refused.impl).transcribe({
      wav: wav(1),
      output: "en",
      keyterms: [],
    }),
    (error: unknown) =>
      error instanceof SpeechProviderError && error.code === "rejected",
  );
  assert.equal(refused.calls.length, 1);
});
