import assert from "node:assert/strict";
import { test } from "node:test";

import { utmWord, withSource } from "./tracked-address.ts";

const site = "https://academy.test";
const source = {
  source: "whatsapp",
  medium: "message",
  campaign: "diwali",
  message: "w.abc",
};

void test("our own address says where it came from", () => {
  assert.equal(
    withSource(
      "https://www.academy.test/courses/a?coupon=A%20B#buy",
      source,
      site,
    ),
    "https://www.academy.test/courses/a?coupon=A%20B&utm_source=whatsapp&utm_medium=message&utm_campaign=diwali&vm=w.abc#buy",
  );
});

void test("a parameter already there is not replaced", () => {
  assert.equal(
    withSource(`${site}?utm_source=poster`, source, site),
    `${site}?utm_source=poster&utm_medium=message&utm_campaign=diwali&vm=w.abc`,
  );
});

void test("other addresses are returned as they were", () => {
  for (const url of [
    "https://youtube.com/watch?v=a%20b",
    "https://academy.test.example.com/x",
    "mailto:hello@academy.test",
    "not an address",
  ]) {
    assert.equal(withSource(url, source, site), url);
  }
});

void test("a name becomes a tidy word", () => {
  assert.equal(utmWord("Diwali Offer!"), "diwali-offer");
  assert.equal(utmWord("  दीवाली ऑफ़र  "), "दीवाली-ऑफ़र");
  assert.equal(utmWord("🎉"), "");
  assert.equal(utmWord(`${"a".repeat(119)} b`), "a".repeat(119));
});
