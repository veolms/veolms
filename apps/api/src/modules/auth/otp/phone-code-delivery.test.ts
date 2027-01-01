import assert from "node:assert/strict";
import { test } from "node:test";

import type { SmsDeliveryResult, WhatsAppSendResult } from "@veolms/services";

import {
  createPhoneCodeDelivery,
  phoneCodeChannels,
  type PhoneCodeRouting,
} from "./phone-code-delivery.ts";

const routing = (
  overrides: Partial<PhoneCodeRouting> = {},
): PhoneCodeRouting => ({
  whatsappEnabled: true,
  smsAllowedCountryCodes: ["+91"],
  whatsappBlockedCountryCodes: [],
  smsFirstCountryCodes: ["+91"],
  ...overrides,
});

await test("an Indian number gets SMS first, then WhatsApp; others get WhatsApp", () => {
  assert.deepEqual(phoneCodeChannels("+919876543210", routing()), [
    "sms",
    "whatsapp",
  ]);
  assert.deepEqual(phoneCodeChannels("+14155550123", routing()), ["whatsapp"]);
  assert.deepEqual(phoneCodeChannels("+971501234567", routing()), ["whatsapp"]);
});

await test("with WhatsApp for every country, an Indian number gets WhatsApp and no SMS", () => {
  const everywhere = routing({ smsFirstCountryCodes: [] });
  assert.deepEqual(phoneCodeChannels("+919876543210", everywhere), [
    "whatsapp",
  ]);
  assert.deepEqual(phoneCodeChannels("+14155550123", everywhere), ["whatsapp"]);
});

await test("with WhatsApp off, codes go by SMS as before, limited by the SMS list", () => {
  const off = routing({ whatsappEnabled: false });
  assert.deepEqual(phoneCodeChannels("+919876543210", off), ["sms"]);
  assert.deepEqual(phoneCodeChannels("+14155550123", off), []);
  const everyCountry = routing({
    whatsappEnabled: false,
    smsAllowedCountryCodes: [],
  });
  assert.deepEqual(phoneCodeChannels("+14155550123", everyCountry), ["sms"]);
});

await test("a blocked country gets no WhatsApp code", () => {
  const blocked = routing({ whatsappBlockedCountryCodes: ["+1"] });
  assert.deepEqual(phoneCodeChannels("+14155550123", blocked), []);
  assert.deepEqual(phoneCodeChannels("+447700900123", blocked), ["whatsapp"]);
});

function fakes(sms: SmsDeliveryResult["status"], whatsapp: WhatsAppSendResult) {
  const calls: string[] = [];
  const delivery = createPhoneCodeDelivery({
    routing: () => routing(),
    services: {
      sms: {
        async send(to) {
          calls.push(`sms:${to}`);
          return sms === "failed"
            ? { status: "failed", error: new Error("down") }
            : sms === "sent"
              ? { status: "sent", provider: "msg91" }
              : { status: "logged" };
        },
        async sendOtp() {
          throw new Error("not used");
        },
      },
    },
    whatsapp: {
      async sendVerificationCode(message) {
        calls.push(`whatsapp:${message.phoneNo}:${message.purpose}`);
        return whatsapp;
      },
    },
  });
  return { delivery, calls };
}

const message = {
  code: "123456",
  academyName: "ProCodrr",
  expiresInMinutes: 10,
};

await test("an Indian number whose SMS works never touches WhatsApp", async () => {
  const { delivery, calls } = fakes("sent", { status: "sent", messageId: "x" });
  const result = await delivery.deliver(
    { phoneNo: "+919876543210", purpose: "phone_verification" },
    message,
  );
  assert.deepEqual(result, { status: "delivered", channel: "sms" });
  assert.deepEqual(calls, ["sms:+919876543210"]);
});

await test("an Indian number whose SMS fails gets the code on WhatsApp", async () => {
  const { delivery, calls } = fakes("failed", {
    status: "sent",
    messageId: "wamid.1",
  });
  const result = await delivery.deliver(
    { phoneNo: "+919876543210", purpose: "phone_verification" },
    message,
  );
  assert.deepEqual(result, { status: "delivered", channel: "whatsapp" });
  assert.deepEqual(calls, [
    "sms:+919876543210",
    "whatsapp:+919876543210:phone_verification",
  ]);
});

await test("a foreign number not on WhatsApp fails with the reason, and no SMS is sent", async () => {
  const { delivery, calls } = fakes("sent", {
    status: "failed",
    code: "NOT_ON_WHATSAPP",
    message: "undeliverable",
  });
  const result = await delivery.deliver(
    { phoneNo: "+14155550123", purpose: "phone_verification" },
    message,
  );
  assert.deepEqual(result, {
    status: "failed",
    channel: "whatsapp",
    whatsappError: "NOT_ON_WHATSAPP",
  });
  assert.deepEqual(calls, ["whatsapp:+14155550123:phone_verification"]);
});

await test("without a WhatsApp service every code stays on SMS", () => {
  const delivery = createPhoneCodeDelivery({
    routing: () => routing(),
    services: {
      sms: {
        send: async () => ({ status: "logged" }),
        sendOtp: async () => ({ status: "logged" }),
      },
    },
  });
  assert.deepEqual(delivery.channelsFor("+919876543210"), ["sms"]);
  assert.deepEqual(delivery.channelsFor("+14155550123"), []);
});
