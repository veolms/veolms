import assert from "node:assert/strict";
import { test } from "node:test";

import { SpeechProviderError } from "./sarvam.provider.ts";
import { createSonioxProvider } from "./soniox.provider.ts";

const KEY = "soniox.test.key.0000000000000000";
const BASE = "https://soniox.test";

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | null | undefined;
}

/** A stand-in for Soniox: each call is noted and answered by `answer`. */
function fake(
  answer: (call: Call, calls: Call[]) => Response | Promise<Response>,
) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, BASE);
    const call: Call = {
      method: init.method ?? "GET",
      path: url.pathname,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body,
      signal: init.signal,
    };
    calls.push(call);
    return await answer(call, calls);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

/** The usual answers; `statuses` is what each look at the job says. */
function soniox(
  statuses: Array<Record<string, unknown>> = [{ status: "completed" }],
  override: (call: Call, calls: Call[]) => Response | undefined = () =>
    undefined,
) {
  let looks = 0;
  return fake((call, calls) => {
    const other = override(call, calls);
    if (other) return other;
    const key = `${call.method} ${call.path}`;
    if (key === "POST /v1/files") return reply(201, { id: "file-1" });
    if (key === "POST /v1/transcriptions") {
      return reply(201, { id: "job-1", status: "queued" });
    }
    if (key === "GET /v1/transcriptions/job-1") {
      const status = statuses[Math.min(looks, statuses.length - 1)]!;
      looks += 1;
      return reply(200, { id: "job-1", ...status });
    }
    if (key === "GET /v1/transcriptions/job-1/transcript") {
      return reply(200, { text: " The video does not play. " });
    }
    if (call.method === "DELETE") return reply(204);
    return reply(404, {});
  });
}

const input = {
  bytes: new Uint8Array([1, 2, 3]),
  fileName: "voice-message.weba",
  mimeType: "audio/webm",
  terms: ["ProCodrr", "Claude"],
};

const provider = (fetchImpl: typeof fetch, jobTimeoutMs = 2_000) =>
  createSonioxProvider({ apiKey: KEY, baseUrl: `${BASE}/` }, fetchImpl, {
    pollMs: 1,
    retryMs: 1,
    jobTimeoutMs,
  });

/** What fetch throws when a connection fails, as Node's own does. */
const failure = (cause: string) =>
  new TypeError("fetch failed", {
    cause: Object.assign(new Error(cause), { code: cause }),
  });

/** The deletes run behind the answer: waits until both have been asked. */
async function deleted(calls: Call[], count = 2) {
  const deletes = () => calls.filter((call) => call.method === "DELETE");
  for (let tries = 0; deletes().length < count && tries < 200; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return sequence(deletes());
}

/** Fails the first call to `key` with `blip`: a status, or a fetch error. */
function once(key: string, blip: number | string) {
  let failed = false;
  return (call: Call) => {
    if (failed || `${call.method} ${call.path}` !== key) return undefined;
    failed = true;
    if (typeof blip === "string") throw failure(blip);
    return reply(blip, {});
  };
}

const timesAsked = (calls: Call[], key: string) =>
  sequence(calls).filter((asked) => asked === key).length;

const sequence = (calls: Call[]) =>
  calls.map((call) => `${call.method} ${call.path}`);

const code = (expected: string) => (error: unknown) =>
  error instanceof SpeechProviderError && error.code === expected;

const DELETES = ["DELETE /v1/transcriptions/job-1", "DELETE /v1/files/file-1"];

await test("uploads, starts the job, waits, reads the text and deletes both", async () => {
  const { calls, fetchImpl } = soniox([
    { status: "queued" },
    { status: "processing" },
    // A state Soniox has not told us about: not a failure.
    { status: "rescoring" },
    { status: "completed", audio_duration_ms: 9_000 },
  ]);
  const heard = await provider(fetchImpl).transcribeFile(input);
  await deleted(calls);

  assert.deepEqual(heard, {
    text: "The video does not play.",
    durationMs: 9_000,
  });
  assert.deepEqual(sequence(calls), [
    "POST /v1/files",
    "POST /v1/transcriptions",
    "GET /v1/transcriptions/job-1",
    "GET /v1/transcriptions/job-1",
    "GET /v1/transcriptions/job-1",
    "GET /v1/transcriptions/job-1",
    "GET /v1/transcriptions/job-1/transcript",
    ...DELETES,
  ]);
  for (const call of calls) {
    assert.equal(call.headers.authorization, `Bearer ${KEY}`);
    assert.ok(call.signal, "every call has a time limit");
  }
  const file = (calls[0]!.body as FormData).get("file") as File;
  assert.equal(file.name, "voice-message.weba");
  assert.equal(file.type, "audio/webm");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), input.bytes);
  assert.equal(calls[1]!.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(String(calls[1]!.body)), {
    model: "stt-async-v6",
    file_id: "file-1",
    language_hints: ["en", "hi"],
    context: { terms: ["ProCodrr", "Claude"] },
  });
});

await test("a job that ends in error or failed is given up, and still cleaned up", async () => {
  for (const status of ["error", "failed"]) {
    const { calls, fetchImpl } = soniox([
      { status, error_type: "invalid_audio_file" },
    ]);
    await assert.rejects(
      provider(fetchImpl).transcribeFile(input),
      (error: unknown) =>
        code("rejected")(error) &&
        (error as Error).message.includes("invalid_audio_file"),
    );
    await deleted(calls);
    assert.deepEqual(sequence(calls).slice(-2), DELETES);
  }
});

await test("a job that never ends times out, and a refused delete is let be", async () => {
  const { calls, fetchImpl } = soniox([{ status: "processing" }], (call) =>
    call.method === "DELETE" ? reply(409, {}) : undefined,
  );
  await assert.rejects(
    provider(fetchImpl, 40).transcribeFile(input),
    code("timeout"),
  );
  await deleted(calls);
  assert.deepEqual(sequence(calls).slice(-2), DELETES);
});

await test("a call that does not answer is reported as a timeout", async () => {
  const { calls, fetchImpl } = fake(() => {
    throw new DOMException("slow", "TimeoutError");
  });
  await assert.rejects(
    provider(fetchImpl).transcribeFile(input),
    code("timeout"),
  );
  assert.equal(calls.length, 1);
});

await test("the upload is tried once more after a blip", async () => {
  for (const blip of [429, 503, "network"] as const) {
    const { calls, fetchImpl } = soniox(undefined, (call, all) => {
      if (call.path !== "/v1/files" || all.length > 1) return undefined;
      if (blip === "network") throw failure("ECONNREFUSED");
      return reply(blip, {});
    });
    const heard = await provider(fetchImpl).transcribeFile(input);
    assert.equal(heard.text, "The video does not play.");
    assert.deepEqual(sequence(calls).slice(0, 2), [
      "POST /v1/files",
      "POST /v1/files",
    ]);
  }
});

await test("a refusal is never tried again", async () => {
  for (const status of [400, 401, 402]) {
    const { calls, fetchImpl } = fake(() => reply(status, {}));
    await assert.rejects(
      provider(fetchImpl).transcribeFile(input),
      code("rejected"),
    );
    assert.deepEqual(sequence(calls), ["POST /v1/files"]);
  }
});

await test("a job that cannot be started still has its file deleted", async () => {
  const { calls, fetchImpl } = soniox(undefined, (call) =>
    call.path === "/v1/transcriptions" ? reply(500, {}) : undefined,
  );
  await assert.rejects(
    provider(fetchImpl).transcribeFile(input),
    code("unavailable"),
  );
  await deleted(calls, 1);
  assert.deepEqual(sequence(calls), [
    "POST /v1/files",
    "POST /v1/transcriptions",
    "DELETE /v1/files/file-1",
  ]);
});

await test("a job start that never reached Soniox is tried again", async () => {
  const key = "POST /v1/transcriptions";
  for (const blip of [
    "UND_ERR_CONNECT_TIMEOUT",
    "ECONNREFUSED",
    "ENOTFOUND",
    "EAI_AGAIN",
    429,
    503,
  ]) {
    const { calls, fetchImpl } = soniox(undefined, once(key, blip));
    const heard = await provider(fetchImpl).transcribeFile(input);
    assert.equal(heard.text, "The video does not play.", String(blip));
    assert.equal(timesAsked(calls, key), 2, String(blip));
  }
});

await test("a job start that may have reached Soniox is not tried again", async () => {
  const key = "POST /v1/transcriptions";
  for (const [blip, expected] of [
    ["ECONNRESET", "network"],
    ["UND_ERR_HEADERS_TIMEOUT", "network"],
    [500, "unavailable"],
    [502, "unavailable"],
  ] as const) {
    const { calls, fetchImpl } = soniox(undefined, once(key, blip));
    await assert.rejects(
      provider(fetchImpl).transcribeFile(input),
      code(expected),
    );
    assert.equal(timesAsked(calls, key), 1, String(blip));
    assert.deepEqual(await deleted(calls, 1), ["DELETE /v1/files/file-1"]);
  }
});

await test("an upload that may have arrived is not sent twice", async () => {
  const { calls, fetchImpl } = soniox(
    undefined,
    once("POST /v1/files", "ECONNRESET"),
  );
  await assert.rejects(
    provider(fetchImpl).transcribeFile(input),
    code("network"),
  );
  assert.deepEqual(sequence(calls), ["POST /v1/files"]);
});

await test("a look at the job, or at its text, is asked again after a blip", async () => {
  for (const key of [
    "GET /v1/transcriptions/job-1",
    "GET /v1/transcriptions/job-1/transcript",
  ]) {
    for (const blip of [
      "UND_ERR_CONNECT_TIMEOUT",
      "ECONNRESET",
      429,
      500,
      503,
    ]) {
      const { calls, fetchImpl } = soniox(undefined, once(key, blip));
      const heard = await provider(fetchImpl).transcribeFile(input);
      assert.equal(heard.text, "The video does not play.", `${key} ${blip}`);
      assert.equal(timesAsked(calls, key), 2, `${key} ${blip}`);
    }
    // An answer cut off part way is a blip too.
    let cut = false;
    const { fetchImpl } = soniox(undefined, (call) => {
      if (cut || `${call.method} ${call.path}` !== key) return undefined;
      cut = true;
      return new Response(
        new ReadableStream({
          start: (stream) => stream.error(failure("ECONNRESET")),
        }),
      );
    });
    await provider(fetchImpl).transcribeFile(input);
  }
});

await test("a refused look at the job is not asked again", async () => {
  const key = "GET /v1/transcriptions/job-1";
  for (const status of [400, 401, 402]) {
    const { calls, fetchImpl } = soniox(undefined, once(key, status));
    await assert.rejects(
      provider(fetchImpl).transcribeFile(input),
      code("rejected"),
    );
    assert.equal(timesAsked(calls, key), 1);
  }
});

await test("a delete is tried once more, and the text does not wait for it", async () => {
  for (const blip of ["ECONNRESET", 429, 500]) {
    const { calls, fetchImpl } = soniox(
      undefined,
      once("DELETE /v1/transcriptions/job-1", blip),
    );
    await provider(fetchImpl).transcribeFile(input);
    assert.deepEqual(await deleted(calls, 3), [DELETES[0], ...DELETES]);
  }
  // A delete that never answers holds nothing back.
  const { calls, fetchImpl } = fake((call) => {
    if (call.method === "DELETE") return new Promise<Response>(() => {});
    if (call.path === "/v1/files") return reply(201, { id: "file-1" });
    if (call.path.endsWith("/transcript")) return reply(200, { text: "ok" });
    return reply(200, { id: "job-1", status: "completed" });
  });
  const heard = await provider(fetchImpl).transcribeFile(input);
  assert.equal(heard.text, "ok");
  assert.deepEqual(await deleted(calls, 1), [DELETES[0]]);
});

await test("a connection that stays down ends the job within its limit", async () => {
  // Starting the job: three tries, then "network", and the file is removed.
  const start = soniox(undefined, (call) => {
    if (call.path !== "/v1/transcriptions") return undefined;
    throw failure("ECONNREFUSED");
  });
  await assert.rejects(
    provider(start.fetchImpl).transcribeFile(input),
    code("network"),
  );
  assert.equal(timesAsked(start.calls, "POST /v1/transcriptions"), 3);
  assert.deepEqual(await deleted(start.calls, 1), ["DELETE /v1/files/file-1"]);

  // Looking at it: asked until the limit.
  const look = soniox(undefined, (call) => {
    if (call.method !== "GET") return undefined;
    throw failure("UND_ERR_CONNECT_TIMEOUT");
  });
  const began = Date.now();
  await assert.rejects(
    provider(look.fetchImpl, 80).transcribeFile(input),
    code("network"),
  );
  assert.ok(Date.now() - began < 1_000, "went on past the limit");
  assert.ok(timesAsked(look.calls, "GET /v1/transcriptions/job-1") > 3);
  assert.deepEqual(await deleted(look.calls), DELETES);
});
