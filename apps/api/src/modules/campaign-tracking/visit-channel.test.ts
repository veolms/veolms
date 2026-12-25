import assert from "node:assert/strict";
import { test } from "node:test";

import { channelOf, isPreviewBot, outsideReferrer } from "./visit-channel.ts";

void test("the message wins over the link, the tags and the referrer", () => {
  const all = {
    messageChannel: "email",
    linkChannel: "youtube",
    utmSource: "instagram",
    referrerHost: "t.me",
  } as const;
  assert.equal(channelOf(all), "email");
  assert.equal(channelOf({ ...all, messageChannel: null }), "youtube");
  assert.equal(
    channelOf({ ...all, messageChannel: null, linkChannel: null }),
    "instagram",
  );
  assert.equal(channelOf({ referrerHost: "t.me" }), "telegram");
  assert.equal(channelOf({}), "direct");
});

void test("unknown tags are other, unless the medium says email", () => {
  assert.equal(
    channelOf({ utmSource: "poster", referrerHost: "youtu.be" }),
    "other",
  );
  assert.equal(channelOf({ utmSource: "ses", utmMedium: "email" }), "email");
});

void test("referrers are matched by whole host or subdomain", () => {
  for (const [host, channel] of [
    ["m.youtube.com", "youtube"],
    ["l.instagram.com", "instagram"],
    ["lm.facebook.com", "facebook"],
    ["web.telegram.org", "telegram"],
    ["lnkd.in", "linkedin"],
    ["t.co", "x"],
    ["web.whatsapp.com", "whatsapp"],
    ["mail.google.com", "email"],
    ["www.google.co.in", "search"],
    ["duckduckgo.com", "search"],
    ["com.google.android.youtube", "youtube"],
    ["com.whatsapp.w4b", "whatsapp"],
    ["com.google.android.gm", "email"],
    ["com.google.android.googlequicksearchbox", "search"],
    ["com.linkedin.android", "linkedin"],
    ["com.facebook.katana", "facebook"],
    ["com.twitter.android", "x"],
    ["notyoutube.com", "other"],
    ["youtube.com.example.net", "other"],
    ["google.example.net", "other"],
  ] as const) {
    assert.equal(channelOf({ referrerHost: host }), channel, host);
  }
});

void test("a link or a tag with nothing to name it is other, not direct", () => {
  assert.equal(channelOf({ tagged: true }), "other");
  assert.equal(channelOf({ tagged: true, referrerHost: "t.me" }), "telegram");
  assert.equal(channelOf({ tagged: false }), "direct");
});

void test("our own, payment and sign-in pages are no referrer", () => {
  for (const host of [
    "api.razorpay.com",
    "accounts.google.com",
    "appleid.apple.com",
    "checkout.dodopayments.com",
  ]) {
    assert.equal(channelOf({ referrerHost: host }), "direct", host);
  }
  assert.equal(outsideReferrer("Academy.test", ["academy.test"]), null);
  assert.equal(outsideReferrer("t.me", ["academy.test"]), "t.me");
});

void test("previews and robots are told apart from people", () => {
  for (const agent of [
    "WhatsApp/2.23.20.0 A",
    "facebookexternalhit/1.1",
    "TelegramBot (like TwitterBot)",
    "Slackbot-LinkExpanding 1.0",
    "Mozilla/5.0 (compatible; Googlebot/2.1)",
    "Mozilla/5.0 HeadlessChrome/120.0",
    "curl/8.4.0",
    "python-requests/2.31",
  ]) {
    assert.equal(isPreviewBot(agent), true, agent);
  }
  for (const agent of [
    "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 WhatsApp/2.24",
    "Mozilla/5.0 (Linux; Android 11; CUBOT NOTE 20) Chrome/120 Mobile Safari/537.36",
    undefined,
  ]) {
    assert.equal(isPreviewBot(agent), false, agent);
  }
});
