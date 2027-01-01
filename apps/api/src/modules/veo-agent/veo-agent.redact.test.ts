import assert from "node:assert/strict";
import test from "node:test";

import { redact } from "./veo-agent.redact.ts";

const cases = (label: string, table: ReadonlyArray<[string, string]>) =>
  void test(label, () => {
    for (const [from, to] of table) assert.equal(redact(from), to);
  });

cases("e-mails and UPI ids", [
  ["write to asha.k+1@mail.example.co please", "write to [EMAIL] please"],
  ["I paid from asha@okaxis", "I paid from [PAYMENT]"],
  ["ask @rahul about it", "ask @rahul about it"],
]);

cases("phone numbers, however they are written", [
  ["call 9876543210", "call [PHONE]"],
  ["call +91 98765-43210 now", "call [PHONE] now"],
  ["(022) 2345 6789", "[PHONE]"],
  ["मेरा नंबर ९८७६५४३२१० है", "मेरा नंबर [PHONE] है"],
  ["98765\n43210", "[PHONE]"],
  ["+1 (415) 555-0132", "[PHONE]"],
  ["98\u200b76543210", "[PHONE]"],
]);

cases("payment numbers", [
  ["card 4111 1111 1111 1111 failed", "card [PAYMENT] failed"],
  ["UTR 412345678901", "UTR [PAYMENT]"],
  ["utr: AXIS12345", "utr: [PAYMENT]"],
  ["order id #A1234", "order id #[PAYMENT]"],
  ["payment pay_N8fKq2LmZx1 is stuck", "payment [PAYMENT] is stuck"],
  ["card ending 4242", "card ending [PAYMENT]"],
  ["account number is 12345678", "account number is [PAYMENT]"],
]);

cases("a number that is all of the answer", [
  ["It is 123456", "It is [CODE]"],
  ["ye 4821 hai", "ye [CODE] hai"],
  ["yes, 482 913.", "yes, [CODE]."],
  ["I saw it in 2026", "I saw it in 2026"],
]);

cases("sign-in codes and passwords", [
  ["my OTP is 482913", "my OTP is [CODE]"],
  ["otp 4 8 2 9 1 3 nahi chal raha", "otp [CODE] nahi chal raha"],
  ["ओटीपी ४८२९१३ गलत बता रहा है", "ओटीपी [CODE] गलत बता रहा है"],
  ["482913 is the code", "[CODE] is the code"],
  ["123 456 is my OTP and login failed", "[CODE] is my OTP and login failed"],
  ["4-8-2-9 is the pin", "[CODE] is the pin"],
  ["482\u200d913 is my OTP", "[CODE] is my OTP"],
  ["the code\n482913", "the code\n[CODE]"],
  ["482913", "[CODE]"],
  ["password: hunter2", "password: [CODE]"],
  [
    "open https://a.example/login?token=abc#x and see",
    "open https://a.example/login and see",
  ],
]);

cases("what says what the problem is stays", [
  ["I was charged ₹4999 twice", "I was charged ₹4999 twice"],
  ["₹12,50,000 for lesson 12", "₹12,50,000 for lesson 12"],
  ["error code 500 on lesson 3", "error code 500 on lesson 3"],
  ["by 2026-12-30 or 30-12-2026", "by 2026-12-30 or 30-12-2026"],
  ["it stops at 10:30 in 1080p", "it stops at 10:30 in 1080p"],
  ["my password is not working", "my password is not working"],
  ["OTP nahi aaya", "OTP nahi aaya"],
  ["I want to order 1500 mugs", "I want to order 1500 mugs"],
]);
