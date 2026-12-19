import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue, FEATURES } from "./settings.ts";
import type { Ssh } from "./ssh.ts";
import { runTool, type DeployContext } from "./tools.ts";

const DOMAIN_LOOKUP = /grep -E '\^VEOLMS_DOMAIN=/;
const SAVE = /\.env\.before-settings/;

/** A pretend server that records commands and their input. */
function fakeSsh(
  answers: Array<[RegExp, string]>,
  ran: string[],
  inputs: string[] = [],
): Ssh {
  const run = async (command: string, options: { stdin?: string } = {}) => {
    ran.push(command);
    if (options.stdin) inputs.push(options.stdin);
    const hit = answers.find(([pattern]) => pattern.test(command));
    return { code: 0, output: hit ? hit[1] : "", timedOut: false };
  };
  return {
    target: { host: "203.0.113.9", port: 22, username: "root" },
    remoteIp: "203.0.113.9",
    sudo: "root",
    exec: run,
    execRoot: run,
    close() {},
  } as unknown as Ssh;
}

function context(ssh: Ssh, extra: Partial<DeployContext> = {}): DeployContext {
  return {
    connect: async () => ssh,
    current: () => ssh,
    showSetupLink: () => true,
    showPrivately: () => true,
    settingsCommand: (feature) =>
      `npx veolms-deploy settings ${feature} --host 203.0.113.9`,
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
        SMTP_HOST: "smtp-relay.brevo.com",
        SMTP_PORT: "587",
        SMTP_USER: "me@example.com",
        SMTP_PASS: secret,
        EMAIL_FROM: "hello@example.com",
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
    /npx veolms-deploy settings google_sign_in --host 203\.0\.113\.9/,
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
        GOOGLE_CLIENT_ID: "1-a.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "x",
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
        RAZORPAY_KEY_ID: "rzp_test_abc",
        RAZORPAY_KEY_SECRET: "s",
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
    context(ssh, { collectSettings: async () => ((asked = true), {}) }),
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

test("storage recommends VeoLMS Media first and offers an own bucket instead", () => {
  const media = FEATURES.storage;
  assert.match(media.title, /VeoLMS Media/);
  assert.match(media.title, /recommended/);
  assert.ok(media.menu?.options.some((o) => o.id === "storage_own"));
  assert.equal(media.menu?.default, 1);
  const keys = (id: "storage" | "storage_own") =>
    FEATURES[id].fields.map((field) => field.key);
  // VeoLMS Media also needs its encoding endpoint; an own bucket has none.
  assert.ok(keys("storage").includes("MEDIACONVERT_ENDPOINT"));
  assert.ok(!keys("storage_own").includes("MEDIACONVERT_ENDPOINT"));
  const endpoint = media.fields.find((f) => f.key === "STORAGE_ENDPOINT")!;
  assert.equal(
    endpoint.defaultValue?.("x.test"),
    "https://storage.media.veolms.org",
  );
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
