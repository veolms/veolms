/**
 * A stand-in for TypeSafe's Jev, for a hand check with no real key.
 * Started by `quiz-ai-grading.server.ts --fake-jev`. Calls to TypeSafe
 * never leave this computer: they are answered here instead.
 *
 * What it answers depends on the key saved in Platform → AI (keys must
 * be at least 20 characters long):
 * - fake-jev-key-down-0000:   TypeSafe is down (503), so answers stay
 *   "being checked".
 * - fake-jev-key-unsure-000:  a score, but not sure of it (confidence 0.3).
 * - fake-jev-key-works-0000 (or any other): random letters score 0
 *   ("Incorrect"), any other answer 4 ("Correct"), sure of it (0.9).
 *
 * It is not the real model: it only shows how the app handles each reply.
 */
const TYPESAFE = "https://api.typesafe.ai/";
const GIBBERISH = /qwerty|asdf|zxcv|dnuyreeg/iu;

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function installFakeJev() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    if (!urlOf(input).startsWith(TYPESAFE)) return realFetch(input, init);
    const headers = new Headers(init?.headers);
    const key = (headers.get("authorization") ?? "").replace(/^Bearer /u, "");
    if (key.includes("down"))
      return new Response("Fake Jev is down", { status: 503 });
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model?: string;
      state?: string;
    };
    const score = GIBBERISH.test(body.state ?? "") ? 0 : 4;
    return Response.json({
      model: body.model ?? "jev-1.14",
      answers: {
        answer: { score, confidence: key.includes("unsure") ? 0.3 : 0.9 },
      },
      usage: { input_tokens: 200, output_tokens: 1 },
    });
  }) as typeof fetch;
}
