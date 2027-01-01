/**
 * Campaign tracking (docs/campaign-tracking.md), from a link to an order: a
 * campaign link with a coupon, the visit its page reports, signing up and
 * buying, and the later email and WhatsApp messages that take the next
 * orders. A visit is reported here as the web app does it: from the address
 * the person landed on.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { sql } from "kysely";

import { grantPlatformRole } from "@veolms/database";
import type { LinkOffer, MarketingSources, ShortLink } from "@veolms/contracts";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
  type FlowResponse,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";
import { createTrackingToken } from "../../src/modules/marketing/marketing-tracking.ts";
import { courseUrl } from "../../src/modules/marketing/marketing-render.ts";
import { createLinkToken } from "../../src/modules/whatsapp-marketing/campaign-links.ts";
import { purgeOldVisits } from "../../src/modules/campaign-tracking/index.ts";
import { SURPLUS_CAPTURE_ERROR_CODE } from "../../src/modules/commerce/payments/surplus-payment.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const instructorAccount = await signedUpLearner(flow, "ct_instructor");
await grantPlatformRole(flow.database, {
  userId: instructorAccount.userId,
  roleId: SYSTEM_ROLES.instructor.id,
});
const instructor = flow.visitor();
await instructor.signIn(instructorAccount.learner.email);

test.after(async () => {
  await flow.close();
});

const DAY = 24 * 60 * 60 * 1000;
const run = randomUUID().slice(0, 8);
const BOT = { "user-agent": "WhatsApp/2.23.20 A" };
const buyers: string[] = [];

function ok<T>(response: FlowResponse<T>): T {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data as T;
}

let couponCount = 0;
async function createCoupon(options: {
  startsAt?: Date;
  expiresAt?: Date;
  perUserLimit?: number;
  globalUsageLimit?: number;
}) {
  couponCount += 1;
  return ok(
    await admin.post<{ id: string; code: string }>("/v1/coupons", {
      code: `CT${run}${couponCount}`.toUpperCase(),
      discountType: "percentage",
      discountValue: 10,
      perUserLimit: options.perUserLimit,
      globalUsageLimit: options.globalUsageLimit,
      startsAt: (
        options.startsAt ?? new Date(Date.now() - 2 * DAY)
      ).toISOString(),
      expiresAt: (
        options.expiresAt ?? new Date(Date.now() + 30 * DAY)
      ).toISOString(),
    }),
  );
}

let linkCount = 0;
async function createLink(fields: Record<string, unknown>) {
  linkCount += 1;
  return ok(
    await admin.post<ShortLink>("/v1/links", {
      path: `/ct-${run}-${linkCount}`,
      destination: "/courses",
      ...fields,
    }),
  );
}

/** Where the website would send someone who opens the link. */
async function destinationOf(link: ShortLink): Promise<string> {
  const response = await flow
    .visitor()
    .get<{ link: { destination: string } }>(
      `/v1/links/resolve?path=${encodeURIComponent(link.path)}`,
    );
  return ok(response).link.destination;
}

/** The page at this address reporting how it was opened. */
function arrive(
  client: FlowClient,
  address: string,
  headers: Record<string, string> = {},
  visitId?: string,
) {
  const url = new URL(address, "https://site.invalid");
  const get = (name: string) => url.searchParams.get(name);
  return client.request<{ offer: LinkOffer | null }>(
    "POST",
    "/v1/visits",
    {
      visitId,
      path: url.pathname,
      utm: {
        source: get("utm_source"),
        medium: get("utm_medium"),
        campaign: get("utm_campaign"),
        content: get("utm_content"),
      },
      linkId: get("vl"),
      message: get("vm"),
    },
    headers,
  );
}

const followLink = async (client: FlowClient, link: ShortLink) =>
  ok(await arrive(client, await destinationOf(link))).offer;

/** Opens a message's tracked address and returns where it leads. */
async function open(
  path: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const response = await flow
    .visitor()
    .request("GET", path, undefined, headers);
  assert.equal(response.status, 302);
  return String(response.headers.location);
}

/** A guest's browser signing up, and the page tying its visits to them. */
async function signUp(client: FlowClient) {
  const learner = newLearner("ct_buyer");
  const made = await client.signUp(learner);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  ok(await client.post("/v1/visits/claim"));
  const userId = made.body.data!.user.id;
  buyers.push(userId);
  return { learner, userId };
}

/** "Buy now", paid at the gateway when there is something to pay. */
async function buy(
  client: FlowClient,
  course: FlowCourse,
  couponCode?: string,
) {
  const { order, gateway } = ok(
    await client.post<{
      order: { id: string; status: string };
      gateway: { gatewayOrderId: string; amount: number } | null;
    }>("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
      couponCode,
    }),
  );
  if (gateway) {
    ok(
      await client.post("/v1/payments/verify", {
        orderId: order.id,
        gatewayOrderId: gateway.gatewayOrderId,
        ...flow.gateway.pay(gateway.gatewayOrderId),
      }),
    );
  }
  return { orderId: order.id, amount: gateway?.amount ?? 0 };
}

const sourceOf = (orderId: string) =>
  flow.database
    .selectFrom("order_sources")
    .selectAll()
    .where("order_id", "=", orderId)
    .executeTakeFirst();

const visitCount = async () =>
  Number(
    (
      await flow.database
        .selectFrom("site_visits")
        .select((eb) => eb.fn.countAll().as("count"))
        .executeTakeFirstOrThrow()
    ).count,
  );

async function eventually(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("the click was not saved in time");
}

// An email that was sent, and a WhatsApp campaign, each with a button to a
// course. The rows stand in for sends that have their own flow tests.
const emailCourse = await createCourse(flow, { price: 500 });
const whatsappCourse = await createCourse(flow, { price: 600 });
const emailId = randomUUID();
const templateId = randomUUID();
const campaignId = randomUUID();
await flow.database
  .insertInto("marketing_emails")
  .values({
    id: emailId,
    name: `Offer ${run}`,
    kind: "broadcast",
    status: "sent",
    subject: "Hi",
    blocks: JSON.stringify([
      {
        id: "b1",
        type: "button",
        label: "Go",
        url: courseUrl(emailCourse.slug),
      },
    ]),
  } as never)
  .execute();
await flow.database
  .insertInto("whatsapp_templates")
  .values({
    id: templateId,
    name: `ct_${run}`,
    language: "en",
    category: "marketing",
    kind: "standard",
    status: "approved",
    draft: "{}",
  } as never)
  .execute();
await flow.database
  .insertInto("whatsapp_campaigns")
  .values({
    id: campaignId,
    name: "Winter Sale",
    template_id: templateId,
    status: "sent",
    variables: JSON.stringify({
      values: {},
      links: {
        "button.0": {
          to: "course",
          courseId: whatsappCourse.id,
          checkout: false,
        },
      },
    }),
    audience: "{}",
  } as never)
  .execute();

/** This person's copy of the email, and the path of its button. */
async function emailCopy(userId: string) {
  const id = randomUUID();
  await flow.database
    .insertInto("marketing_email_recipients")
    .values({
      id,
      email_id: emailId,
      user_id: userId,
      email: `${id}@flow.test`,
      status: "sent",
      sent_at: new Date(),
    } as never)
    .execute();
  const token = createTrackingToken({
    version: 2,
    kind: "click",
    recipientId: id,
    blockIndex: 0,
  });
  return { id, path: `/v1/email/c/${token}` };
}

let phoneCount = 0;
/** This person's copy of the campaign, and the path of its button. */
async function whatsappCopy(userId: string) {
  const id = randomUUID();
  phoneCount += 1;
  await flow.database
    .insertInto("whatsapp_campaign_recipients")
    .values({
      id,
      campaign_id: campaignId,
      user_id: userId,
      phone_no: `+9193${String(process.pid % 100_000).padStart(5, "0")}${String(phoneCount).padStart(3, "0")}`,
      status: "delivered",
      sent_at: new Date(),
      due_at: new Date(),
    } as never)
    .execute();
  const token = createLinkToken({ kind: "recipient", id, place: 0 });
  return { id, path: `/v1/whatsapp/c/${token}` };
}

const offerCoupon = await createCoupon({});
const offerLink = await createLink({
  name: "Diwali Offer",
  channel: "youtube",
  couponCode: offerCoupon.code,
});

test("a campaign link's address says where it came from", async () => {
  const address = new URL(await destinationOf(offerLink), "https://x.invalid");
  assert.equal(address.pathname, "/courses");
  assert.deepEqual(Object.fromEntries(address.searchParams), {
    utm_source: "youtube",
    utm_medium: "video",
    utm_campaign: "diwali-offer",
    vl: offerLink.id,
  });
});

test("a visit by it answers the offer and remembers the browser in signed cookies", async () => {
  const guest = flow.visitor();
  const answered = await arrive(guest, await destinationOf(offerLink));
  const { offer } = ok(answered);
  assert.equal(offer?.linkId, offerLink.id);
  assert.equal(offer?.coupon?.code, offerCoupon.code);
  assert.equal(offer?.coupon?.state, "active");
  assert.equal(answered.headers["cache-control"], "private, no-store");

  const cookies = [answered.headers["set-cookie"]].flat() as string[];
  for (const name of ["veo_visit", "veo_offer"]) {
    const cookie = cookies.find((value) => value.startsWith(`${name}=`));
    assert.match(cookie ?? "", /HttpOnly/iu, name);
    assert.match(cookie ?? "", /SameSite=Lax/iu, name);
  }
  // Each value carries its signature.
  assert.match(guest.cookies.get("veo_visit")!, /^[0-9a-f-]{36}\..+/u);
  assert.match(
    guest.cookies.get("veo_offer")!,
    new RegExp(`^${offerCoupon.code}\\..+`, "u"),
  );
});

test("a guest may apply the offered code again and again, but not guess others", async () => {
  const course = await createCourse(flow, { price: 700 });
  const guest = flow.visitor();
  await followLink(guest, offerLink);
  const preview = (couponCode: string) =>
    guest.post("/v1/checkout/preview", {
      items: [{ itemType: "course", courseId: course.id }],
      couponCode,
    });
  for (let attempt = 1; attempt <= 35; attempt += 1) {
    ok(await preview(offerCoupon.code));
  }
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    assert.notEqual((await preview(`GUESS${attempt}`)).status, 429);
  }
  assert.equal((await preview("GUESS31")).status, 429);
  ok(await preview(offerCoupon.code));
});

/** A new buyer who came by the offer's link and bought with its coupon. */
async function linkBuyer() {
  const client = flow.visitor();
  const course = await createCourse(flow, { price: 1_000 });
  await followLink(client, offerLink);
  const { userId } = await signUp(client);
  const { orderId, amount } = await buy(client, course, offerCoupon.code);
  return { client, userId, orderId, amount };
}

test("signing up, claiming and buying credits the order to the link", async () => {
  const { orderId, amount } = await linkBuyer();
  assert.equal(amount, 90_000);

  const source = await sourceOf(orderId);
  assert.equal(source?.channel, "youtube");
  assert.equal(source?.short_link_id, offerLink.id);
  assert.equal(source?.utm_campaign, "diwali-offer");
  assert.ok(source?.visited_at);
});

test("coming back directly changes nothing", async () => {
  const { client } = await linkBuyer();
  const course = await createCourse(flow, { price: 800 });
  ok(await arrive(client, "/courses"));
  const { orderId } = await buy(client, course);
  assert.equal((await sourceOf(orderId))?.short_link_id, offerLink.id);
});

test("a later email click takes the next order", async () => {
  const { client, userId } = await linkBuyer();
  const address = await open((await emailCopy(userId)).path);
  assert.match(address, /utm_source=email/u);
  assert.match(address, /[?&]vm=e\./u);
  ok(await arrive(client, address));
  const { orderId } = await buy(client, emailCourse);
  const source = await sourceOf(orderId);
  assert.equal(source?.channel, "email");
  assert.equal(source?.marketing_email_id, emailId);
  assert.equal(source?.short_link_id, null);
});

test("a later WhatsApp campaign button takes the order after that, with its template", async () => {
  const { client, userId, orderId: firstOrder } = await linkBuyer();
  const address = await open((await whatsappCopy(userId)).path);
  assert.match(address, /utm_campaign=winter-sale/u);
  assert.match(address, /[?&]vm=w\./u);
  ok(await arrive(client, address));
  const { orderId } = await buy(client, whatsappCourse);
  const source = await sourceOf(orderId);
  assert.equal(source?.channel, "whatsapp");
  assert.equal(source?.whatsapp_campaign_id, campaignId);
  assert.equal(source?.whatsapp_template_id, templateId);
  // What came later did not move the first order.
  assert.equal((await sourceOf(firstOrder))?.short_link_id, offerLink.id);
});

test("a campaign's test message is not counted", async () => {
  const token = createLinkToken({ kind: "test", id: campaignId, place: 0 });
  const address = await open(`/v1/whatsapp/c/${token}`);
  assert.doesNotMatch(address, /utm_|vm=/u);
  const before = await visitCount();
  const staff = flow.visitor();
  ok(await arrive(staff, `${address}?vm=w.${token}`));
  assert.equal(await visitCount(), before);
  assert.equal(staff.cookies.has("veo_visit"), false);
});

test("a template sent by itself is credited to the template", async () => {
  const token = createLinkToken({ kind: "test", id: templateId, place: 0 });
  const guest = flow.visitor();
  ok(await arrive(guest, await open(`/v1/whatsapp/c/${token}`)));
  await signUp(guest);
  const free = await createCourse(flow, { pricing: "free" });
  const { orderId } = await buy(guest, free);
  const source = await sourceOf(orderId);
  assert.equal(source?.channel, "whatsapp");
  assert.equal(source?.whatsapp_template_id, templateId);
  assert.equal(source?.whatsapp_campaign_id, null);
});

test("a visit asked again after its answer was lost counts once", async () => {
  const address = await destinationOf(offerLink);
  const visitId = randomUUID();
  const before = await visitCount();
  // The first answer never arrives, so the retry has no cookie either.
  const lost = flow.visitor();
  ok(await arrive(lost, address, {}, visitId));
  const buyer = flow.visitor();
  ok(await arrive(buyer, address, {}, visitId));
  assert.equal(await visitCount(), before + 1);
  assert.equal(buyer.cookies.get("veo_visit"), lost.cookies.get("veo_visit"));
  assert.doesNotMatch(
    buyer.cookies.get("veo_visit")!,
    new RegExp(visitId, "u"),
  );

  await signUp(buyer);
  const { orderId } = await buy(
    buyer,
    await createCourse(flow, { price: 300 }),
    offerCoupon.code,
  );
  assert.equal((await sourceOf(orderId))?.short_link_id, offerLink.id);

  // A page opened before the release sends no id.
  ok(await arrive(flow.visitor(), address));
  assert.equal(await visitCount(), before + 2);
});

test("a visit asked again after another tab got the cookie follows that cookie", async () => {
  const visitId = randomUUID();
  const before = await visitCount();
  const linked = await destinationOf(offerLink);
  // Its answer never arrives, and another tab's visit sets the cookie first.
  ok(await arrive(flow.visitor(), linked, {}, visitId));
  const buyer = flow.visitor();
  ok(await arrive(buyer, "/courses", {}, randomUUID()));
  ok(await arrive(buyer, linked, {}, visitId));
  assert.equal(await visitCount(), before + 2);

  await signUp(buyer);
  const { orderId } = await buy(
    buyer,
    await createCourse(flow, { price: 300 }),
    offerCoupon.code,
  );
  assert.equal((await sourceOf(orderId))?.short_link_id, offerLink.id);
});

test("two tries of one visit saved together count once", async () => {
  const visitId = randomUUID();
  const before = await visitCount();
  const linked = await destinationOf(offerLink);
  await Promise.all(
    [flow.visitor(), flow.visitor()].map(async (client) =>
      ok(await arrive(client, linked, {}, visitId)),
    ),
  );
  assert.equal(await visitCount(), before + 1);
});

test("a link preview counts nowhere", async () => {
  const before = await visitCount();
  const bot = flow.visitor();
  const visit = await arrive(bot, await destinationOf(offerLink), BOT);
  assert.equal(ok(visit).offer, null);
  assert.equal(bot.cookies.size, 0);
  assert.equal(await visitCount(), before);

  // A preview opens one person's buttons, then another person taps theirs:
  // once the tap is saved, the preview's would have been too.
  const previewed = await signedUpLearner(flow, "ct_previewed");
  const tapped = await signedUpLearner(flow, "ct_tapped");
  for (const [table, copy] of [
    ["marketing_email_recipients", emailCopy],
    ["whatsapp_campaign_recipients", whatsappCopy],
  ] as const) {
    const unseen = await copy(previewed.userId);
    const seen = await copy(tapped.userId);
    await open(unseen.path, BOT);
    await open(seen.path);
    const clickedAt = async (id: string) =>
      (
        await flow.database
          .selectFrom(table)
          .select("clicked_at")
          .where("id", "=", id)
          .executeTakeFirstOrThrow()
      ).clicked_at;
    await eventually(async () => (await clickedAt(seen.id)) !== null);
    assert.equal(await clickedAt(unseen.id), null, table);
  }
});

test("a coupon that has ended, not started, been used or been switched off says so", async () => {
  const user = flow.visitor();
  await signUp(user);
  const used = await createCoupon({ perUserLimit: 1 });
  await buy(
    user,
    await createCourse(flow, { price: 400 }),
    used.code.toLowerCase(),
  );
  const off = await createCoupon({});
  const cases = [
    [await createCoupon({ expiresAt: new Date(Date.now() - DAY) }), "ended"],
    [
      await createCoupon({ startsAt: new Date(Date.now() + DAY) }),
      "not_started",
    ],
    [used, "used"],
    [off, "ended"],
  ] as const;
  for (const [coupon, state] of cases) {
    const link = await createLink({ couponCode: coupon.code });
    if (coupon === off) {
      ok(await admin.patch(`/v1/coupons/${off.id}`, { isActive: false }));
    }
    const offer = await followLink(user, link);
    assert.equal(offer?.coupon?.state, state, coupon.code);
  }
  // Only a code that works is remembered for the limit's sake.
  assert.equal(user.cookies.has("veo_offer"), false);
});

test("an unpaid order holds a limited coupon against everyone else", async () => {
  const coupon = await createCoupon({ globalUsageLimit: 1 });
  const link = await createLink({ couponCode: coupon.code });
  const holder = flow.visitor();
  await signUp(holder);
  const course = await createCourse(flow, { price: 400 });
  ok(
    await holder.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
      couponCode: coupon.code,
    }),
  );
  const stateFor = async (client: FlowClient) =>
    (await followLink(client, link))?.coupon?.state;
  assert.equal(await stateFor(flow.visitor()), "ended");
  assert.equal(await stateFor(holder), "active");
});

test("a coupon goes only on a link to this site, by someone who may manage it", async () => {
  const theirs = await instructor.post("/v1/links", {
    destination: "/courses",
    couponCode: offerCoupon.code,
  });
  assert.equal(theirs.status, 400, JSON.stringify(theirs.body));
  assert.equal(theirs.body.error?.code, "LINK_COUPON_UNKNOWN");

  const elsewhere = await admin.post("/v1/links", {
    destination: "https://example.com/offer",
    couponCode: offerCoupon.code,
  });
  assert.equal(elsewhere.status, 400);
  assert.equal(elsewhere.body.error?.code, "LINK_OFFER_NEEDS_PAGE");
  const moved = await admin.patch(`/v1/links/${offerLink.id}`, {
    destination: "https://example.com/offer",
  });
  assert.equal(moved.body.error?.code, "LINK_OFFER_NEEDS_PAGE");
});

test("two changes at once cannot put a coupon on a link to another site", async () => {
  for (let round = 0; round < 8; round += 1) {
    const link = await createLink({});
    const answers = await Promise.all([
      admin.patch(`/v1/links/${link.id}`, {
        destination: "https://example.com/offer",
      }),
      admin.patch(`/v1/links/${link.id}`, { couponCode: offerCoupon.code }),
    ]);
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 400]);
    const { destination, coupon_id: couponId } = await flow.database
      .selectFrom("short_links")
      .select(["destination", "coupon_id"])
      .where("id", "=", link.id)
      .executeTakeFirstOrThrow();
    assert.ok(destination === "/courses" || couponId === null, destination);
  }
});

test("a buyer who saw the link on another device is credited after the claim", async () => {
  const phone = flow.visitor();
  await followLink(phone, offerLink);
  const { learner } = await signUp(phone);
  const laptop = flow.visitor();
  ok(await laptop.signIn(learner.email));
  const { orderId } = await buy(
    laptop,
    await createCourse(flow, { price: 300 }),
  );
  assert.equal((await sourceOf(orderId))?.short_link_id, offerLink.id);
});

test("sales are for marketers, and refunds are taken off them", async () => {
  const link = await createLink({ channel: "instagram" });
  const guest = flow.visitor();
  await followLink(guest, link);
  await signUp(guest);
  const { orderId } = await buy(
    guest,
    await createCourse(flow, { price: 1_000 }),
  );

  const resultsFor = async (client: FlowClient) =>
    ok(await client.get<{ links: ShortLink[] }>("/v1/links")).links.find(
      (item) => item.id === link.id,
    )!.results;
  const sourceRow = async () =>
    ok(
      await admin.get<MarketingSources>("/v1/marketing/sources?days=30"),
    ).links.find((item) => item.id === link.id)!;
  const sold = {
    visitors: 1,
    orders: 1,
    freeOrders: 0,
    amount: 100_000,
    currency: "INR",
  };
  assert.deepEqual(await resultsFor(admin), sold);
  assert.deepEqual(await resultsFor(instructor), { ...sold, amount: null });
  assert.equal((await instructor.get("/v1/marketing/sources")).status, 403);

  ok(await admin.post("/v1/refunds", { orderId, amount: 25_000 }));
  assert.equal((await resultsFor(admin)).amount, 75_000);
  assert.equal((await sourceRow()).sales.amount, 75_000);
  ok(await admin.post("/v1/refunds", { orderId }));
  assert.deepEqual(await resultsFor(admin), {
    ...sold,
    orders: 0,
    amount: 0,
  });
  assert.equal((await sourceRow()).sales.orders, 0);
});

test("every order is in exactly one channel", async () => {
  // Its own order, so that it has one to look at when run alone.
  await linkBuyer();
  const unsourced = await flow.database
    .selectFrom("orders")
    .leftJoin("order_sources", "order_sources.order_id", "orders.id")
    .select("orders.id")
    .where("orders.user_id", "in", buyers)
    .where("order_sources.order_id", "is", null)
    .execute();
  assert.deepEqual(unsourced, []);

  // Other files put orders straight into the table, without a source: one
  // made since counting began is in the "direct" channel.
  const counted = await sql<{ count: string }>`
    select count(*) as count from orders o
    where o.status in ('paid', 'partially_refunded')
      and o.paid_at >= now() - interval '30 days'
      and (
        exists (select 1 from order_sources s where s.order_id = o.id)
        or o.created_at >= least(
          (select min(created_at) from site_visits),
          (select min(created_at) from order_sources)
        )
      )
  `.execute(flow.database);
  const { channels } = ok(
    await admin.get<MarketingSources>("/v1/marketing/sources?days=30"),
  );
  assert.equal(
    channels.reduce((sum, row) => sum + row.sales.orders + row.freeOrders, 0),
    Number(counted.rows[0]!.count),
  );
});

test("an order is made even when its source cannot be written", async () => {
  const buyer = flow.visitor();
  await followLink(buyer, offerLink);
  await signUp(buyer);
  const course = await createCourse(flow, { price: 900 });
  await sql`alter table order_sources rename to order_sources_away`.execute(
    flow.database,
  );
  let orderId: string;
  try {
    ({ orderId } = await buy(buyer, course));
  } finally {
    await sql`alter table order_sources_away rename to order_sources`.execute(
      flow.database,
    );
  }
  const order = await flow.database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  assert.equal(order.status, "paid");
  assert.equal(await sourceOf(orderId), undefined);
});

test("an unpaid order takes the source that brought the buyer back, until it is paid", async () => {
  const [first, second, third, later] = await Promise.all(
    (["youtube", "instagram", "telegram", "facebook"] as const).map((channel) =>
      createLink({ channel }),
    ),
  );
  const course = await createCourse(flow, { price: 500 });
  const buyer = flow.visitor();
  await followLink(buyer, first!);
  await signUp(buyer);
  const idempotencyKey = randomUUID();
  const checkout = async (key?: string) =>
    ok(
      await buyer.post<{
        order: { id: string; status: string };
        gateway: { gatewayOrderId: string } | null;
      }>("/v1/checkout/orders", {
        items: [{ itemType: "course", courseId: course.id }],
        idempotencyKey: key,
      }),
    );
  const { order } = await checkout(idempotencyKey);
  const linkOf = async () => (await sourceOf(order.id))?.short_link_id;
  assert.equal(await linkOf(), first!.id);

  // Continued as the same items, then as the same request.
  await followLink(buyer, second!);
  assert.equal((await checkout()).order.id, order.id);
  assert.equal(await linkOf(), second!.id);
  await followLink(buyer, third!);
  const resumed = await checkout(idempotencyKey);
  assert.equal(resumed.order.id, order.id);
  assert.equal(await linkOf(), third!.id);

  const { gatewayOrderId } = resumed.gateway!;
  ok(
    await buyer.post("/v1/payments/verify", {
      orderId: order.id,
      gatewayOrderId,
      ...flow.gateway.pay(gatewayOrderId),
    }),
  );
  const paid = await sourceOf(order.id);
  await followLink(buyer, later!);
  const repeated = await checkout(idempotencyKey);
  assert.equal(repeated.order.id, order.id);
  assert.equal(repeated.order.status, "paid");
  assert.deepEqual(await sourceOf(order.id), paid);
});

test("someone who has the course gets no offer from its link", async () => {
  const course = await createCourse(flow, { price: 500 });
  const link = await createLink({
    destination: `/courses/${course.slug}`,
    couponCode: offerCoupon.code,
  });
  const owner = flow.visitor();
  await signUp(owner);
  assert.equal((await followLink(owner, link))?.linkId, link.id);
  await buy(owner, course);
  assert.equal(await followLink(owner, link), null);
  assert.equal((await followLink(flow.visitor(), link))?.linkId, link.id);
});

test("a link with the effect 'none' and nothing else gives no offer", async () => {
  const link = await createLink({ celebration: "none" });
  const address = await destinationOf(link);
  assert.equal(address, "/courses");
  // Even a visit that names the link is offered nothing.
  const answered = await arrive(flow.visitor(), `${address}?vl=${link.id}`);
  assert.equal(ok(answered).offer, null);
});

test("a template's row has its visitors and orders", async () => {
  const id = randomUUID();
  const name = `ct_row_${run}`;
  await flow.database
    .insertInto("whatsapp_templates")
    .values({
      id,
      name,
      language: "en",
      category: "marketing",
      kind: "standard",
      status: "approved",
      draft: "{}",
    } as never)
    .execute();
  const token = createLinkToken({ kind: "test", id, place: 0 });
  const guest = flow.visitor();
  ok(await arrive(guest, await open(`/v1/whatsapp/c/${token}`)));
  await signUp(guest);
  await buy(guest, await createCourse(flow, { price: 450 }));

  const { templates } = ok(
    await admin.get<MarketingSources>("/v1/marketing/sources?days=30"),
  );
  assert.deepEqual(
    templates.find((row) => row.id === id),
    {
      id,
      name,
      language: "en",
      visitors: 1,
      sales: { orders: 1, amount: 45_000, currency: "INR" },
      freeOrders: 0,
    },
  );
});

test("two people on one phone keep their own visits and orders", async () => {
  const linkA = await createLink({ channel: "youtube" });
  const linkB = await createLink({ channel: "instagram" });
  const phone = flow.visitor();
  await followLink(phone, linkA);
  const a = await signUp(phone);
  ok(await phone.post("/v1/auth/logout"));

  await followLink(phone, linkB);
  const b = await signUp(phone);
  const { orderId } = await buy(
    phone,
    await createCourse(flow, { price: 350 }),
  );
  assert.equal((await sourceOf(orderId))?.short_link_id, linkB.id);

  const visits = await flow.database
    .selectFrom("site_visits")
    .select(["user_id", "short_link_id", "visitor_id"])
    .where("short_link_id", "in", [linkA.id, linkB.id])
    .orderBy("created_at")
    .execute();
  assert.notEqual(visits[0]!.visitor_id, visits[1]!.visitor_id);
  assert.deepEqual(
    visits.map((visit) => [visit.short_link_id, visit.user_id]),
    [
      [linkA.id, a.userId],
      [linkB.id, b.userId],
    ],
  );

  // A is back on the phone after B: the order is still A's own link's.
  ok(await phone.post("/v1/auth/logout"));
  ok(await phone.signIn(a.learner.email));
  const later = await buy(phone, await createCourse(flow, { price: 360 }));
  assert.equal((await sourceOf(later.orderId))?.short_link_id, linkA.id);
});

test("a link without a channel still gets its order", async () => {
  const link = await createLink({});
  const guest = flow.visitor();
  ok(await arrive(guest, `/courses?vl=${link.id}`));
  await signUp(guest);
  const { orderId } = await buy(
    guest,
    await createCourse(flow, { price: 300 }),
  );
  const source = await sourceOf(orderId);
  assert.equal(source?.short_link_id, link.id);
  assert.equal(source?.channel, "other");
});

test("a returned extra payment and foreign money leave the sales right", async () => {
  const link = await createLink({ channel: "facebook" });
  const amountOf = async () =>
    ok(await admin.get<{ links: ShortLink[] }>("/v1/links")).links.find(
      (item) => item.id === link.id,
    )!.results;
  const guest = flow.visitor();
  await followLink(guest, link);
  await signUp(guest);
  const first = await buy(guest, await createCourse(flow, { price: 700 }));
  assert.equal((await amountOf()).amount, 70_000);

  // Paid twice: the second payment went back by itself.
  const paymentId = randomUUID();
  await flow.database
    .insertInto("payments")
    .values({
      id: paymentId,
      order_id: first.orderId,
      gateway_provider: "razorpay",
      gateway_order_id: `order_${paymentId}`,
      amount: 70_000,
      status: "failed",
      error_code: SURPLUS_CAPTURE_ERROR_CODE,
    } as never)
    .execute();
  await flow.database
    .insertInto("refunds")
    .values({
      id: randomUUID(),
      order_id: first.orderId,
      payment_id: paymentId,
      amount: 70_000,
      status: "processed",
    } as never)
    .execute();
  assert.equal((await amountOf()).amount, 70_000);

  // Dollars are an order, never so many rupees.
  const second = await buy(guest, await createCourse(flow, { price: 800 }));
  await sql`
    update orders set currency = 'USD', settlement_currency = null,
      settlement_amount = null
    where id = ${second.orderId}
  `.execute(flow.database);
  const { orders, amount, currency } = await amountOf();
  assert.deepEqual([orders, amount, currency], [2, 70_000, "INR"]);
});

test("the page kept with a visit has no secret in it", async () => {
  const guest = flow.visitor();
  ok(await arrive(guest, "/invite/very-secret-token?utm_source=newsletter"));
  const { landing_path: page } = await flow.database
    .selectFrom("site_visits")
    .select("landing_path")
    .where("visitor_id", "=", guest.cookies.get("veo_visit")!.split(".")[0]!)
    .executeTakeFirstOrThrow();
  assert.equal(page, "/invite");
});

test("the clean-up deletes visits older than 13 months and keeps order sources", async () => {
  const buyer = flow.visitor();
  await followLink(buyer, offerLink);
  await signUp(buyer);
  const { orderId } = await buy(
    buyer,
    await createCourse(flow, { price: 250 }),
  );
  const source = await sourceOf(orderId);
  const visitorId = buyer.cookies.get("veo_visit")!.split(".")[0]!;
  // The visit behind the order grows old, beside one just inside the limit.
  await sql`
    update site_visits
    set created_at = now() - interval '13 months' - interval '1 day'
    where visitor_id = ${visitorId}
  `.execute(flow.database);
  const kept = randomUUID();
  await sql`
    insert into site_visits (visitor_id, channel, landing_path, created_at)
    values (${kept}, 'direct', '/courses',
      now() - interval '13 months' + interval '1 day')
  `.execute(flow.database);
  const before = await visitCount();
  const sources = () =>
    flow.database
      .selectFrom("order_sources")
      .selectAll()
      .orderBy("order_id")
      .execute();
  const sourcesBefore = await sources();

  assert.equal(await purgeOldVisits(flow.database, 100), 1);
  assert.equal(await visitCount(), before - 1);
  const left = await flow.database
    .selectFrom("site_visits")
    .select("visitor_id")
    .where("visitor_id", "in", [visitorId, kept])
    .execute();
  assert.deepEqual(left, [{ visitor_id: kept }]);
  assert.deepEqual(await sources(), sourcesBefore);
  assert.deepEqual(await sourceOf(orderId), source);
});

test("a deleted link keeps the credit of its paid orders", async () => {
  const link = await createLink({ name: "Gone Offer", channel: "youtube" });
  const guest = flow.visitor();
  await followLink(guest, link);
  await signUp(guest);
  const { orderId } = await buy(
    guest,
    await createCourse(flow, { price: 550 }),
  );
  ok(await admin.delete(`/v1/links/${link.id}`));

  assert.equal((await sourceOf(orderId))?.short_link_id, link.id);
  const { links } = ok(
    await admin.get<MarketingSources>("/v1/marketing/sources?days=30"),
  );
  const row = links.find((item) => item.id === link.id);
  assert.equal(row?.name, "Gone Offer");
  assert.deepEqual(row?.sales, {
    orders: 1,
    amount: 55_000,
    currency: "INR",
  });
});

test("analytics lists the top links of every channel", async () => {
  // Fifty-one links of one channel, each with more visitors than another's one.
  const links = await flow.database
    .insertInto("short_links")
    .values(
      Array.from({ length: 52 }, (_, index) => ({
        path: `/ct-${run}-top-${index}`,
        destination: "/courses",
        channel: index < 51 ? "x" : "linkedin",
      })) as never,
    )
    .returning(["id", "channel"])
    .execute();
  await flow.database
    .insertInto("site_visits")
    .values(
      links.flatMap((link) =>
        Array.from({ length: link.channel === "x" ? 2 : 1 }, () => ({
          visitor_id: randomUUID(),
          channel: link.channel!,
          landing_path: "/courses",
          short_link_id: link.id,
        })),
      ),
    )
    .execute();

  const listed = ok(
    await admin.get<MarketingSources>("/v1/marketing/sources?days=30"),
  ).links;
  assert.equal(listed.filter((row) => row.channel === "x").length, 50);
  assert.deepEqual(
    listed.filter((row) => row.channel === "linkedin").map((row) => row.id),
    links.filter((link) => link.channel === "linkedin").map((link) => link.id),
  );
});

test("a paid order without a source is direct, unless made before counting", async () => {
  const direct = async () => {
    const { channels } = ok(
      await admin.get<MarketingSources>("/v1/marketing/sources?days=30"),
    );
    const row = channels.find((item) => item.channel === "direct");
    return [row?.sales.orders ?? 0, row?.sales.amount ?? 0] as const;
  };
  const buyer = flow.visitor();
  await signUp(buyer);
  const { orderId } = await buy(
    buyer,
    await createCourse(flow, { price: 650 }),
  );
  const [orders, amount] = await direct();

  await flow.database
    .deleteFrom("order_sources")
    .where("order_id", "=", orderId)
    .execute();
  assert.deepEqual(await direct(), [orders, amount]);

  await sql`
    update orders set created_at = now() - interval '2 years'
    where id = ${orderId}
  `.execute(flow.database);
  assert.deepEqual(await direct(), [orders - 1, amount - 65_000]);
});
