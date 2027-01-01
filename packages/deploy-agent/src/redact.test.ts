import assert from "node:assert/strict";
import { test } from "node:test";
import { findSetupLink, redact, tail } from "./redact.ts";
import { DEPLOY_TOOLS, toolJsonSchema } from "./tools.ts";

test("hides .env values, keys, URLs with passwords and the setup key", () => {
  const text = [
    "POSTGRES_PASSWORD=abc123XYZ",
    'SESSION_SECRET="long secret"',
    "SMTP_PASS=hunter2",
    "STORAGE_SECRET_ACCESS_KEY=AKIAxxxx",
    "DATABASE_URL=postgres://veolms:pw@postgres:5432/veolms",
    "VEOLMS_DOMAIN=learn.example.com",
    "https://learn.example.com/setup#key=veo_setup_AbCdEf123",
    "token in log veo_setup_ZZZ999",
    "key sk-ant-api03-abcdefghijklmnop and AIzaSyA1234567890123456789012345678901",
    '{"password":"x","name":"ok"}',
    "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----",
    "\u001b[32m✓\u001b[0m Docker ready",
  ].join("\n");
  const out = redact(text);
  for (const secret of [
    "abc123XYZ",
    "long secret",
    "hunter2",
    "AKIAxxxx",
    ":pw@",
    "AbCdEf123",
    "ZZZ999",
    "abcdefghijklmnop",
    "AIzaSyA",
    '"x"',
    "abc\n",
  ])
    assert.ok(!out.includes(secret), `still shows ${secret}:\n${out}`);
  assert.ok(out.includes("VEOLMS_DOMAIN=learn.example.com"));
  assert.ok(out.includes('"name":"ok"'));
  assert.ok(out.includes("✓ Docker ready"));
  assert.ok(
    out.includes("https://learn.example.com/setup#key=[hidden]\n"),
    out,
  );
});

test("finds the setup link in installer output with colours", () => {
  const log =
    "\u001b[1m    https://learn.example.com/setup#key=veo_setup_Abc123\u001b[0m\n";
  assert.equal(
    findSetupLink(log),
    "https://learn.example.com/setup#key=veo_setup_Abc123",
  );
  assert.equal(findSetupLink("nothing here"), null);
});

test("tail keeps the end", () => {
  assert.equal(tail("short"), "short");
  const long = tail("a".repeat(50) + "END", 10);
  assert.ok(long.endsWith("aaaaaaaEND"));
  assert.ok(long.startsWith("[… 43 earlier"));
});

test("every tool has a plain JSON schema object for the AI", () => {
  for (const tool of DEPLOY_TOOLS) {
    const schema = toolJsonSchema(tool);
    assert.equal(schema.type, "object", tool.name);
    assert.ok(!("$schema" in schema), tool.name);
  }
  const install = toolJsonSchema(
    DEPLOY_TOOLS.find((tool) => tool.name === "install_veolms")!,
  );
  assert.deepEqual((install.required as string[]).sort(), [
    "academy_name",
    "domain",
  ]);
});
