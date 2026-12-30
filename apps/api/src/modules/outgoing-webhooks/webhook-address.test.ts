import assert from "node:assert/strict";
import { networkInterfaces } from "node:os";
import { test } from "node:test";

import { checkedLookup } from "../../lib/public-address.ts";
import {
  checkWebhookHost,
  parseWebhookAddress,
  webhookAddressCheck,
  WebhookAddressError,
} from "./webhook-address.ts";

const strict = webhookAddressCheck(false);
const relaxed = webhookAddressCheck(true);

const PRIVATE = [
  "0.0.0.0",
  "10.1.2.3",
  "100.64.0.1",
  "127.0.0.1",
  "172.16.0.1",
  "192.0.0.1",
  "192.0.2.1",
  "192.168.1.1",
  "198.18.0.1",
  "198.51.100.1",
  "203.0.113.1",
  "224.0.0.1",
  "255.255.255.255",
  "::",
  "::1",
  "2001:db8::1",
  "2001::1",
  "3fff::1",
  "5f00::1",
  "100::1",
  "fc00::1",
  "fd12:3456::1",
  "ff02::1",
];
const METADATA = [
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "192.0.0.192",
  "168.63.129.16",
  "fd00:ec2::254",
  "fd20:ce::254",
  "fe80::1",
  // The same IPv4 addresses, inside IPv6 ones.
  "::ffff:169.254.169.254",
  "::ffff:a9fe:a9fe",
  "::169.254.169.254",
  "64:ff9b::a9fe:a9fe",
  "64:ff9b:1::a9fe:a9fe",
  "2002:a9fe:a9fe::1",
];

await test("private and special addresses are refused, public ones are not", () => {
  for (const address of [
    ...PRIVATE,
    ...METADATA,
    "::ffff:10.0.0.1",
    "nonsense",
  ])
    assert.ok(strict.isBlocked(address), address);
  for (const address of ["1.1.1.1", "8.8.8.8", "2606:4700::1111"])
    assert.ok(!strict.isBlocked(address), address);
});

await test("the server's own addresses are refused", () => {
  for (const entry of Object.values(networkInterfaces()).flat())
    assert.ok(strict.isBlocked(entry!.address), entry!.address);
});

await test("allowing a private network never allows metadata addresses", () => {
  for (const address of METADATA)
    assert.ok(relaxed.isBlocked(address), address);
  for (const address of [
    "10.1.2.3",
    "192.168.1.1",
    "127.0.0.1",
    "::1",
    "fd12::1",
  ])
    assert.ok(!relaxed.isBlocked(address), address);
});

await test("what may be typed", () => {
  for (const address of [
    "https://hooks.zapier.com/hooks/catch/1/abc/",
    "https://example.com:443/a",
    "https://example.com:8443/a?b=c",
    "https://1.1.1.1/hook",
  ])
    assert.ok(parseWebhookAddress(address, false), address);
  for (const address of [
    "hooks.zapier.com/hooks",
    "http://example.com/a",
    "ftp://example.com/a",
    "https://example.com:8080/a",
    "https://user:secret@example.com/a",
    "https://localhost/a",
    "https://x.localhost./a",
    "https://printer.local/a",
    "https://metadata.google.internal/a",
    "https://127.0.0.1/a",
    "https://2130706433/a",
    "https://0x7f.1/a",
    "https://[::1]/a",
    "https://[::ffff:10.0.0.1]/a",
  ])
    assert.throws(
      () => parseWebhookAddress(address, false),
      WebhookAddressError,
      address,
    );
});

await test("with a private network: http and other ports, never metadata", () => {
  assert.ok(parseWebhookAddress("http://n8n:5678/webhook/a", true));
  assert.ok(parseWebhookAddress("http://192.168.1.20:5678/a", true));
  for (const address of [
    "http://169.254.169.254/latest",
    "http://[fd00:ec2::254]/latest",
    "ftp://n8n/a",
    "http://user:secret@n8n/a",
  ])
    assert.throws(
      () => parseWebhookAddress(address, true),
      WebhookAddressError,
      address,
    );
});

const answers = (...addresses: string[]) =>
  webhookAddressCheck(false, async () =>
    addresses.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    })),
  );
const url = new URL("https://hooks.test/a");

await test("a name with one private address among its answers is refused", async () => {
  await checkWebhookHost(url, answers("1.1.1.1", "2606:4700::1111"));
  await assert.rejects(
    checkWebhookHost(url, answers("1.1.1.1", "10.0.0.1")),
    WebhookAddressError,
  );
});

await test("a name that does not exist is refused; a lookup that fails is not", async () => {
  const failing = (code: string) =>
    webhookAddressCheck(false, () =>
      Promise.reject(Object.assign(new Error(code), { code })),
    );
  await assert.rejects(
    checkWebhookHost(url, failing("ENOTFOUND")),
    /does not exist/,
  );
  await checkWebhookHost(url, failing("EAI_AGAIN"));
});

await test("a name that changes its address after it was saved is not connected to", async () => {
  let answer = "1.1.1.1";
  const check = webhookAddressCheck(false, async () => [
    { address: answer, family: 4 },
  ]);
  await checkWebhookHost(url, check);
  const connect = () =>
    new Promise<string>((resolve, reject) => {
      checkedLookup(check)("hooks.test", {}, (error, address) =>
        error ? reject(error) : resolve(address as string),
      );
    });
  assert.equal(await connect(), "1.1.1.1");
  answer = "127.0.0.1";
  await assert.rejects(connect(), /Blocked address/);
});
