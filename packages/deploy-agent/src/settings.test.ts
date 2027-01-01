import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import {
  checkValue,
  connectConfirm,
  connectFinish,
  connectStart,
  FEATURES,
  publicSummary,
  saveSettings,
  mediaInUse,
  otherStorage,
  VEO_MEDIA_FILE_KEYS,
  VEO_MEDIA_VIDEO_KEYS,
  type MediaService,
} from "./settings.ts";
import type { Shell } from "./shell.ts";
import { runTool, type DeployContext } from "./tools.ts";

const DOMAIN_LOOKUP = /grep -E '\^VEOLMS_DOMAIN=/;
const SAVE = /\.env\.before-settings/;

/** A pretend server that records commands and their input. */
function fakeSsh(
  answers: Array<[RegExp, string]>,
  ran: string[],
  inputs: string[] = [],
): Shell {
  const run = async (command: string, options: { stdin?: string } = {}) => {
    ran.push(command);
    if (options.stdin) inputs.push(options.stdin);
    // Nothing listens at the academy's public address.
    const hit = [
      ...answers,
      [/\^PUBLIC_URL=/, "https://127.0.0.1:1"] as const,
    ].find(([pattern]) => pattern.test(command));
    return { code: 0, output: hit ? hit[1] : "", timedOut: false };
  };
  return {
    target: { host: "203.0.113.9", port: 22, username: "root" },
    remoteIp: "203.0.113.9",
    sudo: "root",
    local: true,
    exec: run,
    execRoot: run,
    close() {},
  };
}

function context(
  ssh: Shell,
  extra: Partial<DeployContext> = {},
): DeployContext {
  return {
    connect: async () => ssh,
    current: () => ssh,
    showSetupLink: () => true,
    showPrivately: () => true,
    settingsCommand: (feature) =>
      `cd /opt/veolms && ./veolms settings ${feature}`,
    installCommand: "true",
    ...extra,
  };
}

test("feature keys go to the server, never into the AI's result", async () => {
  const ran: string[] = [];
  const inputs: string[] = [];
  const secret = "smtp-pass-should-stay-private";
  const ssh = fakeSsh(
    [
      [DOMAIN_LOOKUP, "learn.example.com\n"],
      [SAVE, "READY\n"],
      [/nodemailer/, "TEST_OK logged in to the SMTP server"],
    ],
    ran,
    inputs,
  );
  const result = await runTool(
    context(ssh, {
      collectSettings: async () => ({
        feature: "email",
        values: {
          SMTP_HOST: "smtp-relay.brevo.com",
          SMTP_PORT: "587",
          SMTP_USER: "me@example.com",
          SMTP_PASS: secret,
          EMAIL_FROM: "hello@example.com",
        },
      }),
    }),
    "configure_feature",
    { feature: "email" },
  );
  assert.equal(result.isError, false);
  assert.ok(!result.output.includes(secret), "the AI never sees the password");
  assert.match(result.output, /SMTP_PASS=\[hidden\]/);
  assert.match(result.output, /TEST_OK/);
  assert.ok(
    !ran.some((command) => command.includes(secret)),
    "the password is not on a command line",
  );
  assert.match(inputs[0] ?? "", /SMTP_PASS=smtp-pass-should-stay-private/);
  assert.match(inputs[0] ?? "", /EMAIL_TRANSPORT=smtp/);
});

test("without a private prompt, the creator gets the settings command", async () => {
  const ssh = fakeSsh([[DOMAIN_LOOKUP, "learn.example.com\n"]], []);
  const result = await runTool(context(ssh), "configure_feature", {
    feature: "google_sign_in",
  });
  assert.match(
    result.output,
    /cd \/opt\/veolms && \.\/veolms settings google_sign_in/,
  );
});

test("a setting that stops the academy is put back", async () => {
  const ssh = fakeSsh(
    [
      [DOMAIN_LOOKUP, "learn.example.com\n"],
      [SAVE, "NOT_READY\nerror: bad config\nRESTORED\n"],
    ],
    [],
  );
  const result = await runTool(
    context(ssh, {
      collectSettings: async () => ({
        feature: "google_sign_in",
        values: {
          GOOGLE_CLIENT_ID: "1-a.apps.googleusercontent.com",
          GOOGLE_CLIENT_SECRET: "x",
        },
      }),
    }),
    "configure_feature",
    { feature: "google_sign_in" },
  );
  assert.match(result.output, /FAILED/);
  assert.match(result.output, /earlier settings were put back/);
});

test("payments show the Razorpay webhook to the creator only", async () => {
  const shown: string[][] = [];
  const ssh = fakeSsh(
    [
      [DOMAIN_LOOKUP, "learn.example.com\n"],
      [SAVE, "READY\n"],
      [/razorpay/, "TEST_OK Razorpay accepted the keys"],
    ],
    [],
  );
  const result = await runTool(
    context(ssh, {
      showPrivately: (_title, lines) => (shown.push(lines), true),
      collectSettings: async () => ({
        feature: "payments",
        values: {
          RAZORPAY_KEY_ID: "rzp_test_abc",
          RAZORPAY_KEY_SECRET: "s",
        },
      }),
    }),
    "configure_feature",
    { feature: "payments" },
  );
  const lines = shown[0] ?? [];
  assert.ok(
    lines.includes(
      "Webhook URL: https://learn.example.com/v1/webhooks/razorpay",
    ),
  );
  const secret = (
    lines.find((line) => line.startsWith("Secret: ")) ?? ""
  ).slice(8);
  assert.ok(secret.length > 20);
  assert.ok(
    !result.output.includes(secret),
    "the webhook secret stays out of the AI's result",
  );
});

test("not installed yet: nothing is asked", async () => {
  let asked = false;
  const ssh = fakeSsh([[DOMAIN_LOOKUP, ""]], []);
  const result = await runTool(
    context(ssh, { collectSettings: async () => ((asked = true), null) }),
    "configure_feature",
    { feature: "storage" },
  );
  assert.match(result.output, /not installed/);
  assert.equal(asked, false);
});

test("values are checked before they are saved", () => {
  const google = FEATURES.google_sign_in.fields[0]!;
  assert.equal(checkValue(google, "123-abc.apps.googleusercontent.com"), null);
  assert.match(checkValue(google, "abc") ?? "", /apps\.googleusercontent\.com/);
  const pass = FEATURES.email.fields.find(
    (field) => field.key === "SMTP_PASS",
  )!;
  assert.match(checkValue(pass, "a'b") ?? "", /' character/);
  assert.match(checkValue(pass, "") ?? "", /needed/);
});

test("storage recommends VeoLMS Media first, filled in by connecting, and offers an own bucket instead", () => {
  const media = FEATURES.storage;
  assert.match(media.title, /VeoLMS Media/);
  assert.match(media.title, /recommended/);
  assert.ok(media.menu?.options.some((o) => o.id === "storage_own"));
  assert.equal(media.menu?.default, 1);
  const keys = (id: "storage" | "storage_own") =>
    FEATURES[id].fields.map((field) => field.key);
  // VeoLMS Media fills in 15 settings; an own bucket has no Veo Media ones.
  assert.equal(keys("storage").length, 15);
  assert.ok(keys("storage").includes("VEO_MEDIA_API_KEY"));
  assert.ok(!keys("storage_own").some((key) => key.startsWith("VEO_MEDIA_")));
  for (const field of media.fields)
    if (/SECRET|API_KEY/.test(field.key))
      assert.ok(field.secret, `${field.key} is hidden from the AI`);
  // Both ways save into the same settings, so one test proves either.
  for (const key of keys("storage_own"))
    assert.ok(keys("storage").includes(key));
});

test("each choice defaults to something that works today; VeoLMS-run options wait", () => {
  for (const id of ["email", "google_sign_in", "storage"] as const) {
    const menu = FEATURES[id].menu!;
    const chosen = menu.options[menu.default - 1];
    assert.ok(chosen, `${id} has a default`);
    assert.ok(!chosen.soon, `${id} does not default to something unavailable`);
  }
  assert.ok(FEATURES.email.menu!.options[0]!.soon);
  assert.ok(FEATURES.google_sign_in.menu!.options[0]!.soon);
  assert.ok(!FEATURES.storage.menu!.options.some((o) => o.soon));
});

test("Amazon SES and Resend are two ways to fill in the same email settings", () => {
  const ses = FEATURES.email_ses;
  const resend = FEATURES.email_resend;
  assert.equal(ses.fixed?.EMAIL_TRANSPORT, "smtp");
  assert.equal(resend.fixed?.EMAIL_TRANSPORT, "smtp");
  // Resend's server and login are fixed, so only its key is asked.
  assert.equal(resend.fixed?.SMTP_HOST, "smtp.resend.com");
  assert.equal(resend.fixed?.SMTP_USER, "resend");
  assert.ok(resend.fields.some((f) => f.key === "SMTP_PASS" && f.secret));
  assert.ok(ses.fields.some((f) => f.key === "SMTP_HOST"));
  assert.match(checkValue(resend.fields[0]!, "sk_nope") ?? "", /re_/);
  assert.equal(checkValue(resend.fields[0]!, "re_abc123"), null);
});

/** What Veo Media sends: every secret one contains "PRIVATE". */
const CONNECTED: Record<string, string> = Object.fromEntries(
  FEATURES.storage.fields.map((field) => [
    field.key,
    field.secret ? `PRIVATE-${field.key}` : `value-${field.key}`,
  ]),
);

/** Runs `check` against a pretend Veo Media that gives one answer. */
async function withVeoMedia(
  status: number,
  answer: unknown,
  check: (requests: Array<{ path?: string; body: unknown }>) => Promise<void>,
) {
  const requests: Array<{ path?: string; body: unknown }> = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push({ path: request.url, body: JSON.parse(body) });
    response.writeHead(status).end(JSON.stringify(answer));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const before = process.env.VEO_MEDIA_CONNECT_URL;
  process.env.VEO_MEDIA_CONNECT_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    await check(requests);
  } finally {
    if (before === undefined) delete process.env.VEO_MEDIA_CONNECT_URL;
    else process.env.VEO_MEDIA_CONNECT_URL = before;
    server.closeAllConnections();
    server.close();
  }
}

const LINK = {
  id: "c1",
  secret: "terminal",
  url: "https://media.test/c1",
  services: ["videos", "files"] as MediaService[],
};

/** The settings Veo Media gives for these services. */
const connectedFor = (services: MediaService[]) =>
  Object.fromEntries(
    Object.entries(CONNECTED).filter(([key]) =>
      key === "VEO_MEDIA_WEBHOOK_SECRET"
        ? true
        : services.includes(key.startsWith("VEO_MEDIA_") ? "videos" : "files"),
    ),
  );

test("each menu choice asks Veo Media for its services and takes only their settings", async () => {
  const options = FEATURES.storage.menu!.options;
  assert.deepEqual(
    options.map((option) => [option.id, option.services]),
    [
      ["storage", ["videos", "files"]],
      ["storage", ["videos"]],
      ["storage", ["files"]],
      ["storage_own", undefined],
    ],
  );
  assert.deepEqual(
    options.flatMap(({ services }) =>
      services ? [Object.keys(connectedFor(services)).length] : [],
    ),
    [15, 6, 10],
  );
  for (const { services } of options) {
    if (!services) continue;
    await withVeoMedia(201, LINK, async (requests) => {
      const link = await connectStart("https://learn.example.com", services);
      assert.deepEqual(link.services, services);
      assert.deepEqual(requests[0]!.body, {
        origin: "https://learn.example.com",
        services,
      });
    });
    // It sends all 15 settings: the ones not asked for are left out.
    const link = { ...LINK, services };
    await withVeoMedia(200, { values: CONNECTED }, async () => {
      const { values } = await connectFinish(link, "123456");
      assert.deepEqual(values, connectedFor(services));
    });
    for (const key of Object.keys(connectedFor(services)))
      await withVeoMedia(
        200,
        { values: { ...CONNECTED, [key]: undefined } },
        () =>
          assert.rejects(connectFinish(link, "123456"), {
            message: `VeoLMS Media sent a missing or unusable ${key}.`,
          }),
      );
  }
});

test("connecting asks for a link, then swaps the code for the 15 settings", async () => {
  await withVeoMedia(201, { ...LINK, expires_at: "x" }, async (requests) => {
    assert.deepEqual(
      await connectStart("https://learn.example.com", LINK.services),
      LINK,
    );
    assert.deepEqual(requests, [
      {
        path: "/connect/v1/start",
        body: {
          origin: "https://learn.example.com",
          services: ["videos", "files"],
        },
      },
    ]);
  });
  await withVeoMedia(201, { ...LINK, url: "javascript:alert(1)" }, async () => {
    await assert.rejects(connectStart("https://x.test", ["files"]), {
      code: "bad_answer",
    });
  });
  const answer = {
    values: { ...CONNECTED, UNKNOWN: "dropped" },
    project: { id: "p", name: "Acme\u001b" },
  };
  await withVeoMedia(200, answer, async (requests) => {
    assert.deepEqual(await connectFinish(LINK, "123456"), {
      values: CONNECTED,
      project: "Acme",
    });
    assert.deepEqual(requests, [
      {
        path: "/connect/v1/finish",
        body: { id: "c1", secret: "terminal", code: "123456" },
      },
    ]);
  });
});

test("a refusal, an unusable setting or no answer never gives settings", async () => {
  for (const [status, code] of [
    [404, "not_found"],
    [409, "not_approved"],
    [400, "wrong_code"],
    [410, "expired"],
  ] as const)
    await withVeoMedia(status, { error: { code, message: "x" } }, () =>
      assert.rejects(connectFinish(LINK, "123456"), { code }),
    );
  for (const bad of [undefined, "", "a\nEVIL=1", "PRIVATE'x"])
    await withVeoMedia(
      200,
      { values: { ...CONNECTED, VEO_MEDIA_API_KEY: bad } },
      () =>
        assert.rejects(connectFinish(LINK, "123456"), {
          code: "bad_answer",
          message: "VeoLMS Media sent a missing or unusable VEO_MEDIA_API_KEY.",
        }),
    );
  await withVeoMedia(200, {}, async () => {
    process.env.VEO_MEDIA_CONNECT_URL = "http://127.0.0.1:1";
    await assert.rejects(connectStart("https://x.test", ["files"]), {
      code: "unreachable",
    });
  });
});

test("connected storage is reported in short lines, with no secret and no settings", async (t) => {
  // The academy answers the signed check at its public address.
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (async (url, init) => {
    if (!String(url).startsWith("https://127.0.0.1:1/")) return real(url, init);
    assert.equal(String(url), "https://127.0.0.1:1/v1/webhooks/veo-media");
    const keyCheck = createHmac("sha256", CONNECTED.VEO_MEDIA_WEBHOOK_SECRET!)
      .update(
        `${CONNECTED.VEO_MEDIA_API_KEY}:${CONNECTED.STORAGE_ACCESS_KEY_ID}`,
      )
      .digest("hex");
    return Response.json({ data: { keyCheck } });
  }) as typeof fetch);
  const inputs: string[] = [];
  const ran: string[] = [];
  const ssh = fakeSsh(
    [
      [DOMAIN_LOOKUP, "learn.example.com\n"],
      [SAVE, "READY\n"],
      [/PutObject/, "TEST_OK wrote and deleted a test file in the bucket"],
      [/v1\/project/, "TEST_OK VeoLMS Media accepted the API key"],
    ],
    ran,
    inputs,
  );
  let output = "";
  await withVeoMedia(204, undefined, async () => {
    const result = await runTool(
      context(ssh, {
        collectSettings: async () => ({
          feature: "storage",
          values: CONNECTED,
          link: LINK,
        }),
      }),
      "configure_feature",
      { feature: "storage" },
    );
    output = result.output;
  });
  assert.deepEqual(output.split("\n"), [
    "Connected to VeoLMS Media: video streaming and file storage.",
    "The academy restarted and is answering.",
    "Video streaming test: TEST_OK VeoLMS Media accepted the API key",
    "Storage test: TEST_OK wrote and deleted a test file in the bucket",
    "Website rebuilt.",
  ]);
  for (const key of Object.keys(CONNECTED))
    assert.ok(inputs[0]!.includes(`${key}=${CONNECTED[key]}\n`), key);
  assert.ok(!ran.join().includes("PRIVATE"), "no secret on a command line");
  assert.ok(!publicSummary(FEATURES.storage, CONNECTED).includes("PRIVATE"));
});

/** A server whose /opt/veolms is a folder; its pretend Docker refuses a BROKEN setting. */
function folderServer(t: TestContext, text: string) {
  const dir = mkdtempSync(join(tmpdir(), "veolms-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "docker"),
    `#!/bin/sh
case "$*" in
  *" up "*) ! grep -q BROKEN .env ;;
  *PutObject*|*v1/project*) echo TEST_OK ;;
  *" caddy "*) [ -f stamp ] && echo STAMP && cat stamp ;;
esac
`,
  );
  chmodSync(join(dir, "docker"), 0o755);
  writeFileSync(
    join(dir, "veolms"),
    `echo "$1" >> "${dir}/rebuilds"; ! [ -f "${dir}/broken-web" ]\n`,
  );
  const env = join(dir, ".env");
  writeFileSync(env, text);
  const run = async (command: string, options: { stdin?: string } = {}) => {
    const done = spawnSync(
      "sh",
      ["-c", command.replaceAll("/opt/veolms", dir)],
      {
        input: options.stdin,
        encoding: "utf8",
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      },
    );
    return { code: done.status, output: done.stdout, timedOut: false };
  };
  return {
    dir,
    ssh: { ...fakeSsh([], []), exec: run, execRoot: run } as Shell,
    env: () => readFileSync(env, "utf8"),
    rebuilds: () =>
      existsSync(join(dir, "rebuilds"))
        ? readFileSync(join(dir, "rebuilds"), "utf8").split("\n").length - 1
        : 0,
  };
}

const MEDIA_FILES =
  "STORAGE_ENDPOINT='https://d.test/s3'\nSTORAGE_FORCE_PATH_STYLE='true'\nSTORAGE_BUCKET='prj_1'\nSTORAGE_ACCESS_KEY_ID='old-id'\nCDN_URL='https://d.test/f/prj_1'\nCDN_SIGNING_SECRET='old-signing'\nCDN_PUBLIC_FOLDERS='public'\n";
const OWN_FILES =
  "STORAGE_ENDPOINT='https://r2.test'\nSTORAGE_FORCE_PATH_STYLE='true'\nSTORAGE_BUCKET='first'\nCDN_URL='https://cdn.own.test'\nCDN_SIGNING_SECRET='own-signing'\nCDN_PUBLIC_FOLDERS='mine'\n";
const MEDIA_VIDEOS =
  "VEO_MEDIA_API_URL='https://a.test'\nVEO_MEDIA_API_KEY='old-key'\nVEO_MEDIA_WEBHOOK_SECRET='old-hook'\n";
const ACADEMY =
  "# mine\nVEOLMS_DOMAIN=x.test\nPUBLIC_URL='https://127.0.0.1:1'\n";

test("connecting one service saves only its settings, and rebuilds only for a new media address", async (t) => {
  await withVeoMedia(204, undefined, async () => {
    for (const { services, before, rebuilds } of [
      { services: ["videos"], before: OWN_FILES + MEDIA_VIDEOS, rebuilds: 0 },
      { services: ["videos"], before: "", rebuilds: 0 },
      { services: ["files"], before: OWN_FILES + MEDIA_VIDEOS, rebuilds: 1 },
      {
        services: ["files"],
        before: `CDN_URL='${CONNECTED.CDN_URL}'\n`,
        rebuilds: 0,
      },
    ] as Array<{
      services: MediaService[];
      before: string;
      rebuilds: number;
    }>) {
      const server = folderServer(t, ACADEMY + before);
      const values = connectedFor(services);
      const given = { ...values };
      // The one in .env when saving stays, unless its own service is connected.
      if (before.includes("WEBHOOK") && !services.includes("videos"))
        delete values.VEO_MEDIA_WEBHOOK_SECRET;
      const { output } = await runTool(
        context(server.ssh, {
          collectSettings: async () => ({
            feature: "storage",
            values: given,
            link: { ...LINK, services },
          }),
        }),
        "configure_feature",
        { feature: "storage" },
      );
      const videos = services.includes("videos");
      assert.match(
        output,
        videos
          ? /^Connected to VeoLMS Media: video streaming\.\n/
          : /^Connected to VeoLMS Media: file storage\.\n/,
      );
      assert.equal(output.includes("Video streaming test: TEST_OK"), videos);
      assert.equal(output.includes("Storage test: TEST_OK"), !videos);
      assert.equal(
        output.includes(
          "Warning: your API did not answer at https://127.0.0.1:1/v1/webhooks/veo-media",
        ),
        videos,
      );
      assert.equal(server.rebuilds(), rebuilds);
      const others = (text: string) =>
        text.split("\n").filter((line) => !(line.split("=")[0]! in values));
      assert.deepEqual(others(server.env()), others(ACADEMY + before));
      for (const [key, value] of Object.entries(values))
        assert.ok(server.env().includes(`${key}='${value}'\n`), key);
    }
  });
});

test("an own bucket takes only the files away from Veo Media, and the videos only when agreed", async (t) => {
  for (const { before, disconnectVeoMedia, gone, rebuilds, says } of [
    {
      before: MEDIA_VIDEOS + MEDIA_FILES,
      disconnectVeoMedia: false,
      gone: VEO_MEDIA_FILE_KEYS,
      rebuilds: 1,
      says: "Video streaming stays with VeoLMS Media.",
    },
    {
      before: MEDIA_VIDEOS + MEDIA_FILES,
      disconnectVeoMedia: true,
      gone: [...VEO_MEDIA_VIDEO_KEYS, ...VEO_MEDIA_FILE_KEYS],
      rebuilds: 1,
      says: "VeoLMS Media was disconnected",
    },
    {
      before: `VEO_MEDIA_WEBHOOK_SECRET='hook'\n${MEDIA_FILES}`,
      disconnectVeoMedia: true,
      gone: [...VEO_MEDIA_VIDEO_KEYS, ...VEO_MEDIA_FILE_KEYS],
      rebuilds: 1,
      says: "VeoLMS Media was disconnected",
    },
    {
      before: MEDIA_VIDEOS + OWN_FILES,
      disconnectVeoMedia: false,
      gone: [],
      rebuilds: 0,
      says: "TEST_OK",
    },
    {
      before: MEDIA_VIDEOS + OWN_FILES,
      disconnectVeoMedia: true,
      gone: VEO_MEDIA_VIDEO_KEYS,
      rebuilds: 0,
      says: "VeoLMS Media was disconnected",
    },
  ]) {
    const server = folderServer(t, ACADEMY + before);
    const { output } = await runTool(
      context(server.ssh, {
        collectSettings: async () => ({
          feature: "storage_own",
          values: { STORAGE_BUCKET: "mine" },
          disconnectVeoMedia,
          mediaSeen: { videos: true, files: true },
        }),
      }),
      "configure_feature",
      { feature: "storage" },
    );
    assert.match(output, /your own bucket saved \(STORAGE_BUCKET=mine\)/);
    assert.ok(output.includes(says), output);
    assert.equal(server.rebuilds(), rebuilds);
    const filesLeave = before.includes(MEDIA_FILES);
    const changed = (text: string) =>
      text
        .split("\n")
        .filter((line) => !gone.includes(line.split("=")[0]!))
        .map((line) =>
          line
            .replace(/^(STORAGE_BUCKET)=.*/, "$1=")
            .replace(filesLeave ? /^(CDN_SIGNING_SECRET)=.*/ : /^$/, "$1="),
        );
    for (const key of gone) assert.ok(!server.env().includes(`${key}=`), key);
    assert.deepEqual(changed(server.env()), changed(ACADEMY + before));
    if (filesLeave)
      assert.match(server.env(), /^CDN_SIGNING_SECRET='[\w-]{32,}'$/m);
  }
});

test("files count as at Veo Media only when bucket and media address say so", async () => {
  const used = (text: string) => {
    const env = parseEnv(text);
    return mediaInUse(async (key) => env[key] ?? "");
  };
  assert.deepEqual(await used(MEDIA_FILES), { videos: false, files: true });
  assert.deepEqual(await used(MEDIA_VIDEOS + OWN_FILES), {
    videos: true,
    files: false,
  });
  assert.deepEqual(
    await used(MEDIA_FILES.replace("d.test/f/prj_1", "cdn.own.test")),
    { videos: false, files: false },
  );
  assert.deepEqual(await used(""), { videos: false, files: false });
  // The address v0.1.4 and older suggested, which came without a CDN_URL.
  for (const [endpoint, files] of [
    ["https://storage.media.veolms.org", true],
    ["https://storage.media.veolms.org.evil.test", false],
    ["https://r2.test/media.veolms.org", false],
  ] as const)
    assert.deepEqual(await used(`STORAGE_ENDPOINT=${endpoint}\n`), {
      videos: false,
      files,
    });
});

test("nothing is saved when Veo Media was connected after the question", async (t) => {
  for (const [before, mediaSeen] of [
    [MEDIA_VIDEOS, { videos: false, files: false }],
    [MEDIA_FILES, undefined],
    [MEDIA_VIDEOS + MEDIA_FILES, { videos: true, files: false }],
  ] as const) {
    const server = folderServer(t, ACADEMY + before);
    const result = await runTool(
      context(server.ssh, {
        collectSettings: async () => ({
          feature: "storage_own",
          values: { STORAGE_BUCKET: "mine" },
          mediaSeen,
        }),
      }),
      "configure_feature",
      { feature: "storage" },
    );
    assert.equal(result.isError, true);
    assert.match(result.output, /^Nothing was saved: .*Run it again/);
    assert.equal(server.env(), ACADEMY + before);
  }
});

test("another storage is one with another bucket or another address", async () => {
  const env: Record<string, string> = {
    STORAGE_BUCKET: "same",
    STORAGE_ENDPOINT: "https://r2.test/",
  };
  const other = (values: Record<string, string>, now = env) =>
    otherStorage(async (key) => now[key] ?? "", values);
  const values = {
    STORAGE_BUCKET: "same",
    STORAGE_ENDPOINT: "https://r2.test",
  };
  assert.equal(await other(values), "");
  assert.equal(
    await other({ ...values, STORAGE_ENDPOINT: "https://d.test/s3" }),
    "same at https://r2.test",
  );
  assert.equal(
    await other({ ...values, STORAGE_BUCKET: "new" }),
    "same at https://r2.test",
  );
  assert.equal(await other({ VEO_MEDIA_API_KEY: "x" }), "");
  assert.equal(await other(values, {}), "");
});

test("the published website decides on a rebuild, and a failed one is an error", async (t) => {
  await withVeoMedia(204, undefined, async () => {
    for (const { stamp, rebuilds, broken } of [
      // .env already has the address, from a try whose rebuild did not finish.
      { stamp: "v1-x.test-/cdn", rebuilds: 1 },
      { stamp: "", rebuilds: 1 },
      { stamp: `v1-x.test-${CONNECTED.CDN_URL}`, rebuilds: 0 },
      { stamp: "v1-x.test-/cdn", rebuilds: 1, broken: true },
    ]) {
      const server = folderServer(
        t,
        `${ACADEMY}CDN_URL='${CONNECTED.CDN_URL}'\n`,
      );
      writeFileSync(join(server.dir, "stamp"), stamp);
      if (broken) writeFileSync(join(server.dir, "broken-web"), "");
      const result = await runTool(
        context(server.ssh, {
          collectSettings: async () => ({
            feature: "storage",
            values: connectedFor(["files"]),
            link: { ...LINK, services: ["files"] },
          }),
        }),
        "configure_feature",
        { feature: "storage" },
      );
      assert.equal(server.rebuilds(), rebuilds, stamp);
      assert.equal(result.isError, broken === true);
      if (broken) {
        assert.match(
          result.output,
          /Settings: saved and in use[^]*Website: NOT published[^]*rebuild-web/,
        );
        assert.ok(!result.output.includes("settings storage"));
      }
    }
  });
});

test("a test that fails is named, with the command to try again", async () => {
  const ssh = fakeSsh(
    [
      [DOMAIN_LOOKUP, "learn.example.com\n"],
      [SAVE, "READY\n"],
      [/PutObject/, "TEST_FAILED the bucket refused a test file"],
    ],
    [],
  );
  const { output } = await runTool(
    context(ssh, {
      collectSettings: async () => ({
        feature: "storage_own",
        values: { STORAGE_BUCKET: "mine" },
      }),
    }),
    "configure_feature",
    { feature: "storage" },
  );
  assert.match(
    output,
    /Storage did not pass the test.*Set it up again with: .* settings storage_own/,
  );
});

test("saving adds, replaces and removes lines in .env, and restores all of them on failure", async (t) => {
  const remove = [...VEO_MEDIA_VIDEO_KEYS, ...VEO_MEDIA_FILE_KEYS];
  const old =
    "# CDN_URL=comment\nVEOLMS_DOMAIN=x.test\nCDN_URL='https://cdn.test'\nCDN_URL_OTHER=stays\nSTORAGE_BUCKET=old\nVEO_MEDIA_API_URL='https://a.test'\n";
  const { ssh, env } = folderServer(t, old);

  const failed = await saveSettings(ssh, { STORAGE_BUCKET: "BROKEN" }, remove);
  assert.equal(failed.ok, false);
  assert.match(failed.detail, /earlier settings were put back\. Log/);
  assert.equal(env(), old);

  const saved = await saveSettings(
    ssh,
    { STORAGE_BUCKET: "new", ADDED: "a=$1&\\b" },
    remove,
  );
  assert.equal(saved.ok, true);
  assert.equal(
    env(),
    "# CDN_URL=comment\nVEOLMS_DOMAIN=x.test\nCDN_URL_OTHER=stays\nSTORAGE_BUCKET='new'\nADDED='a=$1&\\b'\n",
  );
});

test("confirming takes an empty 204, and a failure is only a false", async () => {
  await withVeoMedia(204, undefined, async (requests) => {
    assert.equal(await connectConfirm(LINK, true), true);
    assert.deepEqual(requests, [
      {
        path: "/connect/v1/confirm",
        body: { id: "c1", secret: "terminal", ok: true },
      },
    ]);
    process.env.VEO_MEDIA_CONNECT_URL = "http://127.0.0.1:1";
    assert.equal(await connectConfirm(LINK, true), false);
  });
  await withVeoMedia(409, { error: { code: "not_finished" } }, async () => {
    assert.equal(await connectConfirm(LINK, false), false);
  });
});

test("Veo Media hears whether the settings were kept, and never fails the setup", async (t) => {
  // The retry waits 2 seconds; not here. fetch needs its own timers unchanged.
  const real = globalThis.setTimeout;
  const wait = t.mock.method(globalThis, "setTimeout", ((
    done: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) => real(done, delay === 2_000 ? 0 : delay, ...args)) as typeof setTimeout);
  const link = { ...LINK, secret: "link-secret" };
  for (const { name, save, status, sent, output, video } of [
    {
      name: "kept",
      save: "READY\n",
      status: 204,
      sent: [true],
      output: /Website rebuilt/,
    },
    {
      name: "restored",
      save: "NOT_READY\nRESTORED\n",
      status: 204,
      sent: [false],
      output: /FAILED/,
    },
    {
      name: "restore not certain",
      save: "NOT_READY\napi: not RESTORED\n",
      status: 204,
      sent: [],
      output: /restore may not have finished/,
    },
    {
      name: "confirm keeps failing",
      save: "READY\n",
      status: 500,
      sent: [true, true],
      output: /Connected to[^]*Older keys[^]*Website rebuilt/,
    },
    {
      name: "new video key refused",
      save: "READY\n",
      status: 204,
      sent: [],
      video: "TEST_FAILED VeoLMS Media refused the API key (401)",
      output: /TEST_FAILED[^]*Older keys for this academy were left on/,
    },
  ])
    await withVeoMedia(
      status,
      status === 204 ? undefined : {},
      async (requests) => {
        const ssh = fakeSsh(
          [
            [DOMAIN_LOOKUP, "learn.example.com\n"],
            [SAVE, save],
            [/PutObject/, "TEST_OK wrote and deleted a test file"],
            [
              /v1\/project/,
              video ?? "TEST_OK VeoLMS Media accepted the API key",
            ],
          ],
          [],
        );
        let sentBeforeRebuild: number | undefined;
        const execRoot: Shell["execRoot"] = (command, options) => {
          if (command.includes("rebuild-web"))
            sentBeforeRebuild = requests.length;
          return ssh.execRoot(command, options);
        };
        const result = await runTool(
          context(
            { ...ssh, execRoot },
            {
              collectSettings: async () => ({
                feature: "storage",
                values: CONNECTED,
                link,
              }),
            },
          ),
          "configure_feature",
          { feature: "storage" },
        );
        assert.equal(result.isError, false, name);
        assert.match(result.output, output, name);
        assert.equal(
          /Older keys/.test(result.output),
          status === 500 || video !== undefined,
          name,
        );
        assert.ok(!result.output.includes(link.secret), name);
        assert.deepEqual(
          requests,
          sent.map((ok) => ({
            path: "/connect/v1/confirm",
            body: { id: link.id, secret: link.secret, ok },
          })),
          name,
        );
        assert.equal(
          sentBeforeRebuild,
          save === "READY\n" ? sent.length : undefined,
          name,
        );
      },
    );
  assert.deepEqual(
    wait.mock.calls
      .map((call) => call.arguments[1])
      .filter((delay) => delay === 2_000),
    [2_000],
  );
});
