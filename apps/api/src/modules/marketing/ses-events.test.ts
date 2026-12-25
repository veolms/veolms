import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import {
  createSnsReader,
  readSesEvent,
  readSnsMessage,
  sesTrackingHeaders,
  snsSignedText,
  type SnsMessage,
} from "./ses-events.ts";

const topicArn = "arn:aws:sns:ap-south-1:123456789012:emails";
const recipientId = "6f1b2f0a-2b1c-4d3e-8f4a-5b6c7d8e9f00";
const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicKey = keys.publicKey
  .export({ type: "spki", format: "pem" })
  .toString();

function signed(
  message: Partial<SnsMessage> = {},
  version: "1" | "2" = "2",
): SnsMessage {
  const unsigned: SnsMessage = {
    Type: "Notification",
    MessageId: "m1",
    TopicArn: topicArn,
    Message: "{}",
    Timestamp: "2026-12-23T10:00:00.000Z",
    SignatureVersion: version,
    Signature: "",
    SigningCertURL: "https://sns.ap-south-1.amazonaws.com/cert.pem",
    ...message,
  };
  return {
    ...unsigned,
    Signature: crypto
      .createSign(version === "2" ? "RSA-SHA256" : "RSA-SHA1")
      .update(snsSignedText(unsigned))
      .sign(keys.privateKey, "base64"),
  };
}

function reader() {
  const fetched: string[] = [];
  return {
    fetched,
    ...createSnsReader({
      topicArn,
      fetch: (async (url: URL) => {
        fetched.push(String(url));
        return new Response(publicKey);
      }) as typeof fetch,
    }),
  };
}

await test("only our topic, signed by Amazon, is believed", async () => {
  const sns = reader();
  assert.equal(await sns.isGenuine(signed()), true);
  assert.equal(
    await sns.isGenuine(signed({ Subject: "Amazon SES" }, "1")),
    true,
  );
  assert.equal(sns.fetched.length, 1, "the certificate is kept");

  assert.equal(
    await sns.isGenuine({ ...signed(), Message: '{"changed":true}' }),
    false,
  );
  // Properly signed, but from a topic someone else made.
  assert.equal(
    await sns.isGenuine(signed({ TopicArn: `${topicArn}-other` })),
    false,
  );
  for (const url of [
    "https://sns.ap-south-1.amazonaws.com.evil.com/cert.pem",
    "http://sns.ap-south-1.amazonaws.com/cert.pem",
    "https://evil.com/sns.ap-south-1.amazonaws.com/cert.pem",
    "https://sns.ap-south-1.amazonaws.com:8443/cert.pem",
  ]) {
    assert.equal(await sns.isGenuine(signed({ SigningCertURL: url })), false);
  }
  assert.equal(sns.fetched.length, 1, "nothing outside Amazon was asked");
});

await test("a subscription is confirmed only at Amazon", async () => {
  const sns = reader();
  const message = signed({
    Type: "SubscriptionConfirmation",
    Token: "t",
    SubscribeURL: "https://sns.ap-south-1.amazonaws.com/?Action=Confirm",
  });
  assert.equal(await sns.isGenuine(message), true);
  assert.equal(await sns.confirm(message), true);
  assert.equal(
    await sns.confirm({ ...message, SubscribeURL: "https://evil.com/" }),
    false,
  );
});

await test("Amazon's JSON is read from plain text; anything else is not", () => {
  assert.ok(readSnsMessage(JSON.stringify(signed())));
  assert.equal(readSnsMessage("not json"), null);
  assert.equal(readSnsMessage({ Type: "Notification" }), null);
});

const mail = {
  timestamp: "2026-12-23T10:00:00.000Z",
  tags: { recipient: [recipientId], "ses:source-ip": ["10.0.0.1"] },
};
const read = (event: object) =>
  readSesEvent(JSON.stringify({ mail, ...event }));

await test("delivered, bounced, spam and refused are told apart", () => {
  const at = "2026-12-23T10:00:05.000Z";
  assert.deepEqual(
    read({ eventType: "Delivery", delivery: { timestamp: at } }),
    {
      kind: "delivered",
      ref: { recipientId },
      at: new Date(at),
    },
  );
  const bounce = (bounceType: string) =>
    read({
      eventType: "Bounce",
      bounce: {
        timestamp: at,
        bounceType,
        bounceSubType: "General",
        bouncedRecipients: [
          {
            emailAddress: "Asha <Asha@Example.com>",
            diagnosticCode: "550 5.1.1",
          },
        ],
      },
    });
  assert.deepEqual(bounce("Permanent"), {
    kind: "bounce",
    ref: { recipientId },
    at: new Date(at),
    hard: true,
    address: "asha@example.com",
    detail: "550 5.1.1",
  });
  const soft = bounce("Transient");
  assert.ok(soft?.kind === "bounce" && !soft.hard);
  const complaint = (type: string) =>
    read({
      eventType: "Complaint",
      complaint: {
        timestamp: at,
        complaintFeedbackType: type,
        complainedRecipients: [{ emailAddress: "asha@example.com" }],
      },
    });
  assert.equal(complaint("abuse")?.kind, "complaint");
  assert.equal(complaint("not-spam"), null);
  assert.equal(
    read({ eventType: "Reject", reject: { reason: "Bad content" } })?.kind,
    "rejected",
  );
});

await test("an email that is not one of ours is left alone", () => {
  const delivery = { timestamp: mail.timestamp };
  assert.equal(
    readSesEvent(
      JSON.stringify({
        eventType: "Delivery",
        mail: { timestamp: mail.timestamp, tags: {} },
        delivery,
      }),
    ),
    null,
  );
  assert.equal(readSesEvent("Successfully validated SNS topic"), null);
  assert.deepEqual(sesTrackingHeaders(undefined, recipientId), {});
  assert.equal(
    sesTrackingHeaders("marketing", recipientId)["X-SES-MESSAGE-TAGS"],
    `recipient=${recipientId}`,
  );
});
