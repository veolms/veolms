# Webhooks: connect Zapier, Pabbly Connect, Make, n8n or your own server

When something happens in your academy, such as a new student or a payment, VeoLMS can tell another tool about it.
That tool then does the rest: adds a row to a sheet, sends a WhatsApp message, puts the student on your email list.

You need the permission **Manage webhooks** (`webhook.manage`). Administrators have it.

- [Set it up](#set-it-up): [Zapier](#zapier), [Pabbly Connect](#pabbly-connect), [Make](#make), [n8n](#n8n)
- [What is sent](#what-is-sent)
- [When a message does not arrive](#when-a-message-does-not-arrive)
- [For developers](#for-developers): headers, signature, repeats, order, limits
- [Running your own server](#running-your-own-server)

## Set it up

1. In the tool, start with a webhook. It gives you an address. [Steps for each tool](#zapier) are below.
2. In VeoLMS open **Platform → Webhooks → Add webhook**. Paste the address, choose what to tell it about, and save.
3. Press **Send test**. The tool receives an example with a made-up student, so you can choose which detail goes where.

![The list, and one webhook with its test and messages](images/webhooks/laptop-light.jpg)

**Keep the address to yourself.** Most tools accept a message from anyone who knows it.

The tools change their pages now and then. If a name below differs a little, look for the nearest one.

### Zapier

Webhooks by Zapier needs a paid Zapier plan.

1. Create a Zap. As its trigger choose **Webhooks by Zapier**, and as the event **Catch Hook**. Press **Continue**.
2. On the **Test** tab copy the webhook URL, and add it in VeoLMS.
3. Press **Send test** in VeoLMS, then **Test trigger** in Zapier. The example shows up.
4. Add your action, such as Google Sheets, and publish the Zap.

**Signature:** Catch Hook does not show the text exactly as it was sent, so it cannot be checked there. _Catch Raw
Hook_ gives the raw text and the headers, for a code step. Otherwise the secret address is your protection.

### Pabbly Connect

1. Create a workflow. As its trigger choose **Webhook by Pabbly**, and as the event **Catch Webhook**.
2. Copy the webhook URL, and add it in VeoLMS.
3. Press **Capture Webhook Response** in Pabbly if it is not waiting already, then **Send test** in VeoLMS.
4. Add your action step and save the workflow.

**Signature:** Pabbly's documentation does not say how to check one. Take it that you cannot, and keep the address
secret.

### Make

1. Create a scenario. As its first module choose **Webhooks → Custom webhook**.
2. Press **Add**, give it a name, save, and copy the address. Add it in VeoLMS.
3. While Make waits for the data, press **Send test** in VeoLMS.
4. Add your next modules and switch the scenario on.

Make stops answering for a webhook that has had no active scenario for 5 days. VeoLMS then stops sending, tells you, and
keeps collecting. Switch the scenario on and turn the webhook on again.

**Signature:** there is no ready-made check. Keep the address secret.

### n8n

1. Add a **Webhook** node and set **HTTP Method** to `POST`.
2. Publish the workflow and copy the **Production URL**. The Test URL works only while the editor listens.
3. Add it in VeoLMS and press **Send test**. The message is under `body`: `{{ $json.body.data.user.email }}`.

An n8n on a private network needs a setting: see [Running your own server](#running-your-own-server).

**Signature:** the node has no ready-made check. Switch on its **Raw Body** option and compare with a Crypto node (HMAC,
SHA256, Base64), or check it in front of n8n.

## What is sent

Every message is JSON with the same outside; `data` depends on the event.

```json
{
  "id": "evt_9b2f0c1d3e4f45a6b7c8d9e0f1a2b3c4",
  "type": "payment.completed",
  "version": 1,
  "occurredAt": "2026-12-29T10:15:31.120Z",
  "test": false,
  "academy": { "name": "Your Academy", "url": "https://academy.example" },
  "data": {
    "user": {
      "id": "7b0c1c52-3a5e-4c0e-9a39-0d6f4f2b8a11",
      "name": "Asha Example",
      "email": "asha@example.com",
      "phone": "+910000000000"
    },
    "order": {
      "id": "c1a7e6d4-90b2-4f3c-a1d8-6e5f4b3a2c33",
      "number": "ORD-EXAMPLE-1"
    },
    "payment": {
      "id": "a9c8b7d6-5e4f-4a3b-9c2d-1e0f9a8b7c55",
      "amount": 49900,
      "amountDecimal": "499.00",
      "currency": "INR",
      "provider": "razorpay",
      "items": [{ "type": "course", "title": "Example course" }]
    }
  }
}
```

- `test` is `true` for a message from **Send test**.
- What is not known is `null`, never left out. New fields may be added at any time.
- With **Send email and phone number** off, `email` and `phone` are `null`.
- `amount` is in the currency's smallest unit (49900 is ₹499.00). `amountDecimal` is the same as text.

### The events

| Event           | `type`               | When                                                                                                                                              | `data` besides `user`                       |
| --------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| New student     | `user.registered`    | Someone creates an account, or staff add a student                                                                                                | `source`                                    |
| Course access   | `enrollment.created` | A student gets a course they did not have: bought, given, joined, or again after it ended. Also when they had some sections and now get all of it | `course`, `enrollment`, `order` (or `null`) |
| Payment         | `payment.completed`  | An order is paid, also one that costs nothing                                                                                                     | `order`, `payment`                          |
| Course finished | `course.completed`   | A student finishes every lesson of a course. Once ever for a student and a course                                                                 | `course`, `completedAt`                     |
| Certificate     | `certificate.issued` | A student gets a certificate                                                                                                                      | `course`, `certificate`                     |

**For a reward, use Certificate, not Course finished.** Progress is reported by the student's browser, so "finished" is
their word; a certificate follows your own rules. A certificate may also come first, when it needs less than 100%.

Extending access that still runs, or buying a course they already have, sends no `enrollment.created`. Nor does opening
other sections, as long as it is not the whole course. Refunds and quizzes send nothing yet.

<details>
<summary>The other parts of <code>data</code></summary>

```json
{
  "source": "self_signup",
  "course": {
    "id": "2f4d8f0a-6a0b-4d7f-8f0e-5a1d3c9b7e22",
    "title": "Example course",
    "slug": "example-course",
    "url": "https://academy.example/courses/example-course/overview"
  },
  "enrollment": {
    "id": "e5b9d3f7-1c2a-4b6d-8e4f-7a6b5c4d3e44",
    "kind": "new",
    "source": "direct_purchase",
    "startsAt": "2026-12-29T10:15:30.000Z",
    "endsAt": null,
    "wholeCourse": true,
    "sections": []
  },
  "completedAt": "2026-12-29T10:15:30.000Z",
  "certificate": {
    "id": "f1e2d3c4-b5a6-4798-8a9b-0c1d2e3f4a66",
    "code": "EXAMPLE0CODE0000",
    "verifyUrl": "https://academy.example/verify/EXAMPLE0CODE0000",
    "issuedOn": "2026-12-29",
    "nameOnCertificate": "Asha Example"
  }
}
```

- `source` of a new student: `self_signup`, `google`, `github` or `added_by_staff`.
- `enrollment.kind`: `new`; `reactivated` when they had the course before and it had ended; `upgraded` when they had
  some sections and now have the whole course.
- `enrollment.endsAt`: `null` for life. `sections` has titles when only those are open to them.

</details>

The page shows a full example of each under **For developers**.

## When a message does not arrive

- It is **tried 8 times** in about two days: after 1 and 5 minutes, half an hour, then 2, 6, 12 and 24 hours. If the
  tool asks for a longer wait (`Retry-After`), it gets it.
- After 5 failures in a row the webhook **rests**, 1 minute at first and up to 30. Then one message goes out to see
  whether the tool answers again. The waiting ones use up no tries meanwhile.
- After **5 days** without an answer, or at once when the tool answers 410 ("gone"), the webhook **stops** and those who
  look after webhooks are told. New events are still collected. When you turn it on again you choose: send what waits,
  or skip it.
- Everything is in the webhook's **Messages**, with each try and what the tool answered. **Send again** sends one message
  once more; **Send all failed again** sends up to 1,000 at a time.
- Messages are kept for **30 days**, then deleted, also those that still wait.

| The page says                        | What to do                                                  |
| ------------------------------------ | ----------------------------------------------------------- |
| The address does not exist           | Copy it from the tool once more, whole                      |
| No answer within 15 seconds          | The tool is slow or down. It is tried again by itself       |
| It redirects to another address      | Use the address it redirects to                             |
| Nobody listens at this address       | Check that the Zap, workflow or scenario is switched on     |
| This address is on a private network | See [Running your own server](#running-your-own-server)     |
| No valid security certificate        | The receiving server needs a valid certificate for its name |

## For developers

Messages are `POST` requests with `Content-Type: application/json`. Any answer from 200 to 299 within **15 seconds**
counts as received. Redirects are not followed. Answer first and do slow work afterwards.

### Headers

| Header              | What it is                                                                         |
| ------------------- | ---------------------------------------------------------------------------------- |
| `webhook-id`        | The message's `id`. The same on every try and when it is sent again                |
| `webhook-timestamp` | When this try was sent, in seconds since 1970                                      |
| `webhook-signature` | `v1,<signature>`; two of them with a space between while a secret is being renewed |
| `x-veolms-event`    | The `type`                                                                         |

### Check the signature

Signing follows [Standard Webhooks](https://www.standardwebhooks.com), which has ready libraries for many languages. By
hand it is an HMAC-SHA256 of `id.timestamp.body` with your secret. Three things matter:

- use the body **exactly as it arrived**, before any JSON parsing;
- compare in constant time;
- refuse a timestamp more than **5 minutes** away, so nobody can send an old message again.

Node.js:

```js
import crypto from "node:crypto";

/** `rawBody` is the text as it arrived; `secret` is the whole "whsec_…". */
export function isFromVeoLMS(headers, rawBody, secret) {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const signatures = headers["webhook-signature"];
  if (!id || !timestamp || !signatures) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!(age <= 5 * 60)) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = crypto
    .createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest();
  return signatures.split(" ").some((item) => {
    const [version, value = ""] = item.split(",");
    const given = Buffer.from(value, "base64");
    return (
      version === "v1" &&
      given.length === expected.length &&
      crypto.timingSafeEqual(given, expected)
    );
  });
}
```

In Express, `express.raw({ type: "application/json" })` gives the raw body.

Python:

```python
import base64
import hashlib
import hmac
import time


def is_from_veolms(headers, raw_body: bytes, secret: str) -> bool:
    """`raw_body` is the bytes as they arrived; `secret` is the whole "whsec_..."."""
    message_id = headers.get("webhook-id")
    timestamp = headers.get("webhook-timestamp")
    signatures = headers.get("webhook-signature")
    if not (message_id and timestamp and signatures):
        return False
    try:
        if abs(time.time() - int(timestamp)) > 5 * 60:
            return False
    except ValueError:
        return False

    key = base64.b64decode(secret.removeprefix("whsec_"))
    signed = f"{message_id}.{timestamp}.".encode() + raw_body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest())
    return any(
        hmac.compare_digest(b"v1," + expected, item.encode())
        for item in signatures.split(" ")
    )
```

In Flask, `request.get_data()` gives the raw body.

### Skip repeats

A message can arrive twice, for example when your answer got lost on the way. Keep the `webhook-id`s you have handled
for a few days and skip one you know. **Send again** uses the same id too, so a receiver that skips known ids skips it.

### Order

Messages usually arrive in order, but a retry can come after a newer one. Go by `occurredAt`.

### Renew the secret

**For developers → New secret.** For 24 hours both secrets sign every message, so nothing is refused while you change
yours. If the old one leaked, press **Stop the old one**.

### Limits

|                         |                                                       |
| ----------------------- | ----------------------------------------------------- |
| Webhooks                | 20                                                    |
| Messages to one webhook | 50 in 10 seconds, 5 at the same time; the others wait |
| Size of a message       | 256 KB                                                |
| Time to answer          | 15 seconds                                            |
| Tests and resends       | 10 a minute for one person                            |
| Address                 | `https` on port 443 or 8443, on the public internet   |

## Running your own server

Nothing has to be installed: the API processes send the messages.

| Setting                                   | Default | What it does                                                                                                                                                                                |
| ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OUTGOING_WEBHOOKS_ENABLED`               | `true`  | `false`: nothing is recorded or sent. What happens meanwhile is not sent later                                                                                                              |
| `OUTGOING_WEBHOOKS_INTERVAL_SECONDS`      | `5`     | How often a process looks for messages. `0`: this process sends none; at least one other must                                                                                               |
| `OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK` | `false` | `true`: addresses on a private network, `http` and other ports are allowed, for an n8n of your own. Then whoever manages webhooks can reach your private network. Cloud metadata stays shut |

Addresses and secrets are stored encrypted with `MFA_ENCRYPTION_KEY`; `encryption-key:rotate` changes them too. If the
key is lost, those webhooks stop. To repair one, paste its address again, make a new secret and turn it on.

What to do when messages pile up: [operations.md](operations.md#outgoing-webhooks). How it is built:
[webhooks-architecture.md](webhooks-architecture.md).
