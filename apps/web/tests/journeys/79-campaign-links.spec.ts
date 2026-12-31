/**
 * Campaign links (docs/campaign-tracking.md): changing one leaves what someone
 * else changed on it meanwhile, a coupon outside the loaded list still shows
 * in its preview, and a guest who opens one and then signs in keeps the visit,
 * and is told when their account cannot use its coupon. One link to the courses
 * page shows every course with its coupon taken off.
 */
import type { Page } from "@playwright/test";

import { PORTS, WEB_URL } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const DAY = 24 * 60 * 60 * 1000;

// A headless browser is taken for a robot, whose visits are not counted.
test.use({
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
});

async function send<T>(
  page: Page,
  method: "GET" | "POST" | "PATCH",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(`${API}${path}`, {
    method,
    headers: { origin: WEB_URL },
    data,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

let made = 0;
async function createCoupon(page: Page, more: object = {}) {
  made += 1;
  return await send<{ id: string; code: string }>(page, "POST", "/coupons", {
    code: `L${Date.now().toString(36)}${made}`.toUpperCase(),
    discountType: "percentage",
    discountValue: 20,
    startsAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
    ...more,
  });
}

interface MadeLink {
  id: string;
  path: string;
  name: string | null;
  couponCode: string | null;
}
const createLink = (page: Page, fields: object) =>
  send<MadeLink>(page, "POST", "/links", fields);

async function openLinkForm(page: Page, link: MadeLink) {
  await page.goto(`/marketing/links?link=${link.id}`);
  await page
    .getByRole("button", { name: "Edit", exact: true })
    .click({ timeout: 60_000 });
  return page.getByRole("form", { name: `Edit ${link.path}` });
}

/**
 * The course list loads a page at a time, oldest first: a course is found by
 * searching for a word of its own. "Flow Course 12" would find them all.
 */
const ownWord = () => `sale${Date.now().toString(36)}`;
const searchCourses = (page: Page, text: string) =>
  page.getByPlaceholder("Search courses...").fill(text);

async function signInOnPage(page: Page, academy: Academy, email: string) {
  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  // Until it says so, the code in the mailbox can be an older one.
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(email));
}

test("renaming a link keeps the coupon someone else added meanwhile", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const link = await createLink(page, { destination: "/courses", name: "Old" });
  const coupon = await createCoupon(page);

  const form = await openLinkForm(page, link);
  await form.getByRole("textbox", { name: /^Name/u }).fill("New name");
  await send(page, "PATCH", `/links/${link.id}`, { couponCode: coupon.code });
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toBeHidden();

  const { links } = await send<{ links: MadeLink[] }>(page, "GET", "/links");
  const saved = links.find(({ id }) => id === link.id);
  expect(saved?.name).toBe("New name");
  expect(saved?.couponCode).toBe(coupon.code);
});

test("the preview shows the discount of a coupon outside the loaded list", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const coupon = await createCoupon(page, { discountValue: 37 });
  const link = await createLink(page, {
    destination: "/courses",
    couponCode: coupon.code,
  });
  // As with more than a hundred newer coupons: only a search finds this one.
  await page.route(
    (url) =>
      url.pathname.endsWith("/v1/coupons") && !url.searchParams.get("search"),
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.data.items = body.data.items.filter(
        (item: { code: string }) => item.code !== coupon.code,
      );
      body.data.nextCursor = "more";
      await route.fulfill({ response, json: body });
    },
  );
  const form = await openLinkForm(page, link);
  await form.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    page.getByLabel("Preview of the message").getByText(/37%/u),
  ).toBeVisible();
});

test("a guest who signs in before the visit is answered still gets it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ price: 900 });
  const learner = await academy.createLearner("late");
  let answer = () => {};
  const signedIn = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/v1/visits", async (route) => {
    const response = await route.fetch();
    await signedIn;
    await route.fulfill({ response });
  });

  await page.goto(
    `/courses/${course.slug}/overview?login=1&utm_source=youtube`,
  );
  await signInOnPage(page, academy, learner.email);
  await expect(page.getByRole("dialog")).toBeHidden();
  const claim = page.waitForResponse("**/v1/visits/claim");
  answer();
  expect((await claim).ok()).toBe(true);
});

test("a link's coupon the account has used up stops the purchase and says so", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const coupon = await createCoupon(page, {
    discountValue: 100,
    perUserLimit: 1,
  });
  const link = await createLink(page, {
    destination: "/courses",
    couponCode: coupon.code,
  });
  const [first, second] = [
    await academy.createCourse({ price: 900 }),
    await academy.createCourse({ price: 700 }),
  ];
  // Everything off, so the order is done and the coupon used.
  const learner = await academy.signedInLearner("used");
  await send(page, "POST", "/checkout/orders", {
    items: [{ itemType: "course", courseId: first.id }],
    couponCode: coupon.code,
  });
  await page.context().clearCookies();

  let orders = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/checkout/orders")
    )
      orders += 1;
  });
  await page.goto(`/courses/${second.slug}/overview?vl=${link.id}`);
  await page
    .getByRole("button", { name: "Enroll for Free" })
    .first()
    .click({ timeout: 60_000 });
  await signInOnPage(page, academy, learner.email);

  await expect(page.getByText(/coupon/iu).first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Pay Now" }).first(),
  ).toBeEnabled();
  expect(orders).toBe(0);
});

test("no other coupon can be entered while Pay waits for the link's one", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const coupon = await createCoupon(page);
  const link = await createLink(page, {
    destination: "/courses",
    couponCode: coupon.code,
  });
  const course = await academy.createCourse({ price: 900 });
  await academy.signedInLearner("pays_early");

  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let asked = 0;
  await page.route(/\/v1\/checkout\/preview$/u, async (route) => {
    asked += 1;
    await held;
    await route.continue();
  });
  const order = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/checkout/orders"),
  );
  await page.goto(`/courses/${course.slug}/overview?vl=${link.id}`);
  const pay = page
    .getByRole("region", { name: "Course pricing and enrollment" })
    .getByRole("button", { name: "Pay Now" });
  await expect(pay).toBeEnabled({ timeout: 60_000 });
  await expect.poll(() => asked).toBeGreaterThan(0);
  await pay.click();
  await page.getByRole("button", { name: "Have a coupon?" }).first().click();
  await expect(
    page.getByRole("textbox", { name: "Coupon code" }).first(),
  ).toBeDisabled();

  answer();
  expect((await order).postDataJSON()).toMatchObject({
    couponCode: coupon.code,
  });
});

test("one link shows every course's price with its coupon", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  // A tag of their own in the titles, to find these three by searching.
  const tag = ownWord();
  const [most, usual, free] = [
    await academy.createCourse({ title: `Most off ${tag}`, price: 1000 }),
    await academy.createCourse({ title: `Usual off ${tag}`, price: 800 }),
    await academy.createCourse({ title: `No charge ${tag}`, pricing: "free" }),
  ];
  const coupon = await createCoupon(page, {
    discountRules: [
      {
        targetType: "course",
        targetId: most.id,
        discountType: "percentage",
        discountValue: 55,
      },
    ],
  });
  const link = await createLink(page, {
    destination: "/courses",
    couponCode: coupon.code,
    offerTitle: "The sale is on!",
    celebration: "poppers",
  });
  await page.context().clearCookies();

  await page.goto(`/courses?vl=${link.id}`);
  const offer = page.locator("[data-link-offer-banner]");
  await expect(offer).toContainText("The sale is on!", { timeout: 60_000 });
  await expect(offer).toContainText("Up to 55% off");
  await searchCourses(page, tag);
  const cardOf = (title: string) =>
    page.locator("[data-course-card]").filter({ hasText: title });
  await expect(cardOf(most.title)).toContainText("₹450");
  await expect(cardOf(most.title)).toContainText(
    `You save ₹550 with ${coupon.code}`,
  );
  await expect(cardOf(usual.title)).toContainText("₹640");
  await expect(cardOf(free.title)).toBeVisible();
  await expect(cardOf(free.title)).not.toContainText(coupon.code);

  // A later load, without the link's id, keeps the prices.
  await page.goto("/courses");
  await searchCourses(page, tag);
  await expect(cardOf(most.title)).toContainText("₹450", { timeout: 60_000 });
});

test("a link's changed coupon is followed, also where nothing can be stored", async ({
  page,
  academy,
  browser,
}) => {
  await academy.signInAsAdmin();
  const course = await academy.createCourse({
    title: `Changed coupon ${ownWord()}`,
    price: 1000,
  });
  const [before, after] = [
    await createCoupon(page),
    await createCoupon(page, { discountValue: 30 }),
  ];
  const link = await createLink(page, {
    destination: "/courses",
    couponCode: before.code,
    offerTitle: "The sale is on!",
  });
  // The visitor has a browser of their own, which refuses to store the offer.
  const visitor = await browser.newContext({ baseURL: WEB_URL });
  await visitor.addInitScript(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith("veolms-link-offer")) throw new Error("full");
      save.call(this, key, value);
    };
  });
  const theirs = await visitor.newPage();
  const cardOf = (on: Page) =>
    on.locator("[data-course-card]").filter({ hasText: course.title });
  await theirs.goto(`/courses?vl=${link.id}`);
  await expect(theirs.locator("[data-link-offer-banner]")).toContainText(
    "The sale is on!",
    { timeout: 60_000 },
  );
  await searchCourses(theirs, course.title);
  await expect(cardOf(theirs)).toContainText("₹800");
  await visitor.close();

  // This one stores it, and comes back after staff changed the coupon.
  await page.goto(`/courses?vl=${link.id}`);
  const kept = () =>
    page.evaluate(() => localStorage.getItem("veolms-link-offer-v1"));
  await expect.poll(kept, { timeout: 60_000 }).toContain(before.code);
  await send(page, "PATCH", `/links/${link.id}`, { couponCode: after.code });
  await page.goto("/courses");
  // What a course page applies is what the list shows.
  await expect.poll(kept, { timeout: 60_000 }).toContain(after.code);
});

test("a course's link shows the bar with what that course gets", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const course = await academy.createCourse({
    title: `Own link ${ownWord()}`,
    price: 1000,
  });
  const coupon = await createCoupon(page, {
    discountRules: [
      {
        targetType: "course",
        targetId: course.id,
        discountType: "percentage",
        discountValue: 55,
      },
    ],
  });
  const link = await createLink(page, {
    destination: `/courses/${course.slug}/overview`,
    couponCode: coupon.code,
    offerTitle: "The sale is on!",
    offerMessage: "Our biggest discounts of the year.",
  });
  await page.context().clearCookies();

  await page.goto(`/courses/${course.slug}/overview?vl=${link.id}`);
  const bar = page.locator("[data-link-offer-banner]");
  await expect(bar).toContainText("The sale is on!", { timeout: 60_000 });
  await expect(bar).toContainText("₹550 off");
  await expect(bar).toContainText(`${coupon.code} applied`);
  await expect(bar).not.toContainText(/ends/iu);
  // No floating card beside it.
  await expect(page.getByText("The sale is on!")).toHaveCount(1);

  // Closed here, it stays away on the course list too; the prices do not.
  await bar.getByRole("button", { name: "Close" }).click();
  await expect(bar).toHaveCount(0);
  await page.goto("/courses");
  await searchCourses(page, course.title);
  await expect(
    page.locator("[data-course-card]").filter({ hasText: course.title }),
  ).toContainText("₹450", { timeout: 60_000 });
  await expect(bar).toHaveCount(0);
});
