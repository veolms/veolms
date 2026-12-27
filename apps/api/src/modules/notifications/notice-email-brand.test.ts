import assert from "node:assert/strict";
import { test } from "node:test";

import { buildNotificationDigestEmail } from "./notification-digest.ts";
import { renderNotificationTemplate } from "./notifications.templates.ts";

const logo = "https://cdn.example.com/public/academy/logo/acme.png";
const brand = { name: "Acme Academy", logoUrl: logo };
const logoImage =
  /<img src="https:\/\/cdn\.example\.com\/[^"]+acme\.png" alt="Acme Academy"/u;

const purchase = {
  orderNumber: "ORD-1",
  totalAmount: 100,
  currency: "USD",
  itemTitles: ["TypeScript"],
};
const workshop = {
  workshopTitle: "Closures",
  startsAt: "2026-12-30T13:30:00.000Z",
  endsAt: "2026-12-30T14:30:00.000Z",
  sessionCount: 1,
  window: "now",
};

await test("every plain notification email shows the academy's logo", () => {
  for (const [key, data] of [
    ["purchase.completed", purchase],
    ["workshop.registered", workshop],
    ["workshop.reminder", workshop],
    ["workshop.announced", workshop],
  ] as const) {
    const { email } = renderNotificationTemplate(key, data, "/x", brand);
    assert.match(email.html, logoImage, key);
    assert.doesNotMatch(email.html, /ProCodrr|VeoLMS/u, key);
  }
});

await test("the quiet-hours digest shows the academy's logo", () => {
  const { html } = buildNotificationDigestEmail(
    [
      {
        id: "1",
        type: "course.published",
        title: "New course",
        body: "It is here.",
        deepLink: "/x",
        createdAt: new Date(),
      },
    ],
    brand,
  );
  assert.match(html, logoImage);
});

await test("an academy without a logo is named in its place", () => {
  const { email } = renderNotificationTemplate(
    "purchase.completed",
    purchase,
    "/x",
    { name: "Acme Academy", logoUrl: null },
  );
  assert.doesNotMatch(email.html, /<img/u);
  assert.match(email.html, />A<\/span>cme Academy</u);
});
