import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseEnv } from "node:util";
import { FEATURES, type MediaService } from "./settings.ts";
import {
  finishSource,
  publicApiUrl,
  saveSource,
  sourceOrigin,
  waitForApi,
  withValues,
} from "./source.ts";

const LINK = {
  id: "c1",
  secret: "terminal",
  url: "https://media.test/c1",
  services: ["videos", "files"] as MediaService[],
};
const CONNECTED = Object.fromEntries(
  FEATURES.storage.fields.map(({ key }) => [key, `new-${key}`]),
);
const OLD =
  '# CDN_URL=comment\nWEB_URL="http://old.test"\nWEB_URL=\'https://learn.test/\'\n\nSTORAGE_BUCKET=old\nexport CDN_URL=/cdn\nOTHER="a # b"\nCDN_URL=https://cdn.old.test\n';

function envFile(t: TestContext, text = OLD, mode = 0o640) {
  const dir = mkdtempSync(join(tmpdir(), "veolms-source-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, ".env");
  writeFileSync(file, text, { mode });
  return { dir, file };
}

/** A pretend Veo Media and academy API; the keys are what the API started with. */
async function servers(
  t: TestContext,
  file: string,
  secret = CONNECTED.VEO_MEDIA_WEBHOOK_SECRET!,
) {
  const state = {
    apiKey: "old-key",
    storageKey: "old-id",
    confirms: [] as string[],
  };
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.url === "/connect/v1/confirm") {
      const bucket = parseEnv(readFileSync(file, "utf8")).STORAGE_BUCKET;
      state.confirms.push(
        `${JSON.parse(body).ok} with ${bucket} in .env, API on ${state.apiKey}`,
      );
      return response.writeHead(204).end();
    }
    // The project's webhook secret is the same after a reconnect.
    const sign = (text: string) =>
      createHmac("sha256", secret).update(text).digest("hex");
    const [, time, given] = String(request.headers["veolms-signature"]).match(
      /^t=(\d+),v1=(\w+)$/,
    )!;
    assert.equal(given, sign(`${time}.${body}`));
    response.end(
      JSON.stringify({
        data: {
          status: "ignored",
          keyCheck: sign(`${state.apiKey}:${state.storageKey}`),
        },
      }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    delete process.env.VEO_MEDIA_CONNECT_URL;
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  process.env.VEO_MEDIA_CONNECT_URL = `http://127.0.0.1:${port}`;
  // No waiting between tries; fetch needs its own timers unchanged.
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((
    done: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) => real(done, delay === 1_000 ? 0 : delay, ...args)) as typeof setTimeout);
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  return { state, lines, port: String(port) };
}

test("values go into .env once; comments, order and other lines stay", () => {
  assert.equal(
    withValues(OLD, { CDN_URL: "https://n.test/$1&", ADDED: "x" }),
    "# CDN_URL=comment\nWEB_URL=\"http://old.test\"\nWEB_URL='https://learn.test/'\n\nSTORAGE_BUCKET=old\nCDN_URL='https://n.test/$1&'\nOTHER=\"a # b\"\nADDED='x'\n",
  );
  assert.equal(withValues("A=1", { B: "2" }), "A=1\nB='2'\n");
  // Not a line of its own: it is inside another value.
  assert.throws(
    () => withValues('KEY="a\nB=1\nc"\n', { B: "2" }),
    /open quote/,
  );
});

test("the API's public address follows the website's, and http is refused", () => {
  const WEB_URL = "https://learn.test";
  for (const [base, expected] of [
    [undefined, "https://learn.test"],
    ["/v1", "https://learn.test"],
    ["/api/v1/", "https://learn.test/api"],
    ["https://api.test/v1", "https://api.test"],
    ["https://api.test/", "https://api.test"],
  ])
    assert.equal(publicApiUrl({ WEB_URL, VITE_API_BASE_URL: base }), expected);
  assert.equal(sourceOrigin(parseEnv(OLD)), "https://learn.test");
  for (const bad of ["http://learn.test", "learn.test", undefined])
    assert.throws(() => sourceOrigin({ WEB_URL: bad }), /set WEB_URL/);
});

test("saving keeps a private backup and a linked .env, and undo is exact", async (t) => {
  const { dir, file } = envFile(t);
  const link = join(dir, "link.env");
  symlinkSync(file, link);
  const saved = await saveSource(link, CONNECTED, LINK);
  assert.ok(lstatSync(link).isSymbolicLink());
  const env = parseEnv(readFileSync(file, "utf8"));
  assert.deepEqual(
    { ...env },
    {
      ...CONNECTED,
      WEB_URL: "https://learn.test/",
      OTHER: "a # b",
      VITE_CDN_URL: CONNECTED.CDN_URL,
      API_PUBLIC_URL: "https://learn.test",
    },
  );
  const backup = `${link}.before-settings`;
  assert.equal(readFileSync(backup, "utf8"), OLD);
  for (const path of [file, backup])
    assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(saved.restore(), null);
  assert.equal(readFileSync(file, "utf8"), OLD);
  assert.equal(statSync(file).mode & 0o777, 0o640);
  assert.deepEqual(readdirSync(dir).sort(), [
    ".env",
    "link.env",
    "link.env.before-settings",
  ]);

  const own = await saveSource(
    envFile(t, `${OLD}API_PUBLIC_URL=https://api.own.test\n`).file,
    CONNECTED,
    LINK,
  );
  assert.equal(own.env.API_PUBLIC_URL, "https://api.own.test");
});

test("a .env that cannot be changed safely turns off the new keys only", async (t) => {
  const { dir, file } = envFile(t, 'STORAGE_BUCKET=old\nKEY="a\nCDN_URL=1"\n');
  const { state } = await servers(t, file);
  await assert.rejects(
    saveSource(file, CONNECTED, LINK),
    /Nothing was changed/,
  );
  assert.deepEqual(state.confirms, ["false with old in .env, API on old-key"]);
  assert.deepEqual(readdirSync(dir), [".env"]);
});

test("an API that takes the connection but never answers does not hold the check", async (t) => {
  const server = createServer(() => {});
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const started = Date.now();
  const state = await waitForApi(
    {
      API_PORT: String((server.address() as AddressInfo).port),
      VEO_MEDIA_WEBHOOK_SECRET: "s",
    },
    500,
  );
  assert.equal(state, "down");
  assert.ok(Date.now() - started < 5_000);
});

test("older keys are turned off only when the running API has the new one", async (t) => {
  const { file } = envFile(t, `${OLD}API_PUBLIC_URL=https://127.0.0.1:1/\n`);
  const { state, lines, port } = await servers(t, file);
  const saved = await saveSource(file, CONNECTED, LINK);
  const answers = ["", "what", "", ""];
  let asked = 0;
  const done = await finishSource(
    // First nothing answers on the port, then the old API, then the new one.
    {
      ...saved,
      env: {
        ...saved.env,
        get API_PORT() {
          return asked === 1 ? "1" : port;
        },
      },
    },
    LINK,
    async () => {
      assert.deepEqual(state.confirms, []);
      if (asked === 3) {
        state.apiKey = CONNECTED.VEO_MEDIA_API_KEY!;
        state.storageKey = CONNECTED.STORAGE_ACCESS_KEY_ID!;
      }
      return answers[asked++]!;
    },
    () => {
      assert.deepEqual(state.confirms, [], "not before the tests");
      return [];
    },
    3_000,
  );
  assert.equal(done, true);
  assert.equal(asked, 4);
  assert.deepEqual(state.confirms, [
    "true with new-STORAGE_BUCKET in .env, API on new-VEO_MEDIA_API_KEY",
  ]);
  const shown = lines.join("\n");
  assert.match(
    shown,
    /not answering on port[^]*still runs with the old[^]*uses the new settings[^]*Warning: .* https:\/\/127\.0\.0\.1:1\/v1\/webhooks\/veo-media/,
  );
  assert.ok(!shown.includes("new-VEO_MEDIA"), "no secret on the screen");
});

test("undo puts .env back before it turns off the new keys", async (t) => {
  const { file } = envFile(t);
  const { state, port } = await servers(t, file);
  const saved = await saveSource(file, CONNECTED, LINK);
  saved.env.API_PORT = port;
  assert.equal(
    await finishSource(
      saved,
      LINK,
      async () => "Undo",
      () => [],
    ),
    false,
  );
  assert.deepEqual(state.confirms, ["false with old in .env, API on old-key"]);
  assert.equal(readFileSync(file, "utf8"), OLD);
});

test("undo leaves the new keys on until the API stops using them", async (t) => {
  const { file } = envFile(t);
  const { state, lines, port } = await servers(t, file);
  const saved = await saveSource(file, CONNECTED, LINK);
  saved.env.API_PORT = port;
  state.apiKey = CONNECTED.VEO_MEDIA_API_KEY!;
  state.storageKey = CONNECTED.STORAGE_ACCESS_KEY_ID!;
  let asked = 0;
  await finishSource(
    saved,
    LINK,
    async () => {
      assert.deepEqual(state.confirms, []);
      if (++asked === 1) return "undo";
      assert.equal(readFileSync(file, "utf8"), OLD);
      if (asked === 3) state.apiKey = "old-key";
      return "";
    },
    () => [],
  );
  assert.equal(asked, 3);
  assert.equal(lines.join("\n").match(/They are not moved back/g)?.length, 1);
  assert.deepEqual(state.confirms, ["false with old in .env, API on old-key"]);
});

test("undo leaves a .env alone that was changed meanwhile, and the keys it uses", async (t) => {
  for (const reused of [true, false]) {
    const { file } = envFile(t);
    const { state, lines, port } = await servers(t, file);
    const saved = await saveSource(file, CONNECTED, LINK);
    saved.env.API_PORT = port;
    const now = reused
      ? `${readFileSync(file, "utf8")}MINE=1\n`
      : "STORAGE_BUCKET=second\n";
    writeFileSync(file, now);
    await finishSource(
      saved,
      LINK,
      async () => "undo",
      () => [],
    );
    assert.equal(readFileSync(file, "utf8"), now);
    assert.match(lines.join("\n"), /changed meanwhile/);
    assert.deepEqual(
      state.confirms,
      reused ? [] : ["false with second in .env, API on old-key"],
    );
    t.mock.restoreAll();
  }
});

test("older keys stay on when the new ones fail their test", async (t) => {
  const { file } = envFile(t);
  const { state, lines, port } = await servers(t, file);
  const link = { ...LINK, services: ["files"] as MediaService[] };
  const saved = await saveSource(file, CONNECTED, link);
  saved.env.API_PORT = port;
  state.apiKey = CONNECTED.VEO_MEDIA_API_KEY!;
  state.storageKey = CONNECTED.STORAGE_ACCESS_KEY_ID!;
  await finishSource(
    saved,
    link,
    async () => "",
    () => ["Storage"],
  );
  assert.deepEqual(state.confirms, []);
  assert.match(
    lines.join("\n"),
    /Older keys for this academy were left on\.[^]*Storage did not pass the test.*pnpm connect:media/,
  );
});

test("one service alone is saved and proven without touching the other", async (t) => {
  const video =
    "VEO_MEDIA_API_URL=https://a.test\nVEO_MEDIA_API_KEY=kept-key\nVEO_MEDIA_WEBHOOK_SECRET=kept-hook\n";
  const isFile = (key: string) => /^(STORAGE|CDN)_/.test(key);
  for (const { service, extra, apiKey, secret } of [
    { service: "files", extra: video, apiKey: "kept-key", secret: "kept-hook" },
    { service: "files", extra: "", apiKey: "", secret: undefined },
    { service: "videos", extra: "", apiKey: "old-key", secret: undefined },
  ] as const) {
    const videos = service === "videos";
    const text = `${OLD}STORAGE_ACCESS_KEY_ID=old-id\n${extra}`;
    const { file } = envFile(t, text);
    const { state, lines, port } = await servers(t, file, secret);
    state.apiKey = apiKey;
    const values = Object.fromEntries(
      Object.entries(CONNECTED).filter(([key]) =>
        key === "VEO_MEDIA_WEBHOOK_SECRET" ? !extra : isFile(key) !== videos,
      ),
    );
    // Always sent; the one in .env when saving stays.
    const given = {
      ...values,
      VEO_MEDIA_WEBHOOK_SECRET: CONNECTED.VEO_MEDIA_WEBHOOK_SECRET!,
    };
    const link = { ...LINK, services: [service] };
    const saved = await saveSource(file, given, link);
    assert.deepEqual(
      { ...saved.env },
      {
        ...parseEnv(text),
        ...values,
        ...(videos
          ? { API_PUBLIC_URL: "https://learn.test" }
          : { VITE_CDN_URL: CONNECTED.CDN_URL }),
      },
    );
    let asked = 0;
    await finishSource(
      {
        ...saved,
        env: {
          ...saved.env,
          API_PORT: port,
          ...(videos && { API_PUBLIC_URL: "https://127.0.0.1:1" }),
        },
      },
      link,
      async () => {
        assert.deepEqual(state.confirms, [], "not before the proof");
        if (asked++ === 1) {
          if (videos) state.apiKey = CONNECTED.VEO_MEDIA_API_KEY!;
          else state.storageKey = CONNECTED.STORAGE_ACCESS_KEY_ID!;
        }
        return "";
      },
      () => [],
      3_000,
    );
    assert.equal(asked, 2, "an API still on the old key is refused");
    assert.equal(state.confirms.length, 1);
    assert.equal(lines.join("\n").includes("Warning:"), videos);
    t.mock.restoreAll();
  }
});
