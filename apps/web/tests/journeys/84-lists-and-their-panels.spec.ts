/**
 * A list, its filter and the panel beside it keep in step: with the address,
 * with a slow answer, with a question still open and with a saved link.
 * The lists a test needs more of than the academy has are padded in the
 * browser; everything saved goes to the real API.
 */
import type { Page, Route } from "@playwright/test";

import { shortId } from "../../src/components/addressIds";
import { API } from "./support/chatFiles";
import { expect, test, type Academy, type TestLearner } from "./support/test";

const unique = () => Date.now().toString(36);
/** An id no row of the database has. */
const FAR_ID = "00000000-0000-4000-8000-00000000fa00";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

/** Answers a list request with the real answer, changed by `change`. */
async function changed(route: Route, change: (data: any) => void) {
  const response = await route.fetch();
  const body = await response.json();
  change(body.data);
  await route.fulfill({ response, json: body });
}

async function post(page: Page, path: string, data: unknown) {
  const response = await page.request.post(`${API}${path}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

/** Orders started at the checkout and not paid, one for each course. */
async function startOrders(page: Page, academy: Academy, titles: string[]) {
  const courses = [];
  for (const title of titles)
    courses.push(await academy.createCourse({ title, price: 499 }));
  const learner = await academy.signedInLearner("ordered");
  for (const course of courses)
    await post(page, "/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
    });
  return learner;
}

async function makeRole(page: Page, name: string): Promise<string> {
  return (
    await post(page, "/team/roles", { name, permissions: ["course.read"] })
  ).id;
}

/** A learner who is also on the team, with one role of their own. */
async function teamMember(page: Page, academy: Academy, label: string) {
  const member = await academy.createLearner(label);
  const roleId = await makeRole(page, `Role of ${member.username}`);
  const put = await page.request.put(
    `${API}/team/members/${member.userId}/roles`,
    { data: { roleIds: [roleId] } },
  );
  expect(put.ok(), await put.text()).toBe(true);
  return { member, roleId };
}

test("Back brings the analytics course filter back with the address", async ({
  page,
  academy,
}) => {
  const run = unique();
  const one = await academy.createCourse({ title: `Figures one ${run}` });
  const two = await academy.createCourse({ title: `Figures two ${run}` });
  await academy.signInAsAdmin();
  const filter = (title: string) =>
    page.getByRole("button", { name: `Course: ${title}` });

  await page.goto(`/analytics?course=${one.id}`);
  await expect(filter(one.title)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "Revenue" }).click();
  await expect(page).toHaveURL(/\/analytics\/revenue\?/u);
  await filter(one.title).click();
  await page.getByRole("option", { name: two.title }).click();
  await expect(filter(two.title)).toBeVisible();

  await expect(page).toHaveURL(new RegExp(`course=${two.id}`, "u"));

  // Whichever section Back lands on, filter and address name one course.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`course=${one.id}`, "u"));
  await expect(filter(one.title)).toBeVisible();
});

test("stepping through orders scrolls the list to the open one", async ({
  page,
  academy,
}) => {
  const run = unique();
  const titles = Array.from({ length: 8 }, (_, i) => `Step ${i + 1} ${run}`);
  await startOrders(page, academy, titles);
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 420 });

  await page.goto("/orders?status=all");
  // Newest first: the last course's order is at the top.
  await page.getByText(titles[7]!).first().click({ timeout: 60_000 });
  const next = page.getByRole("button", { name: "Next order" });
  const open = page
    .locator('tr[aria-selected="true"], button[aria-current="true"]')
    .filter({ visible: true });
  for (const title of titles.slice(0, 7).reverse()) {
    await next.click();
    await expect(open).toContainText(title);
  }
  await expect(open).toBeInViewport();
});

test("a file that could not be deleted says so over its preview", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("keeps_file");
  await page.route(/\/v1\/storage\/me\/files\?/u, (route) =>
    changed(route, (data) => {
      data.files = [
        {
          source: "chat",
          id: FAR_ID,
          kind: "image",
          name: "stuck.png",
          mimeType: "image/png",
          size: 1000,
          createdAt: new Date().toISOString(),
          place: null,
          unsent: true,
          url: null,
          durationMs: null,
        },
      ];
      data.total = 1;
      data.totalBytes = 1000;
    }),
  );
  await page.route(/\/v1\/storage\/me\/files\/delete$/u, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: "INTERNAL", message: "That did not delete." } },
    }),
  );

  await page.goto("/settings/learning");
  await page
    .getByRole("button", { name: "Manage files" })
    .click({ timeout: 60_000 });
  await page.getByRole("button", { name: /stuck\.png/u }).click();
  const preview = page.getByRole("dialog", { name: "stuck.png" });
  await preview.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog")
    .filter({ has: page.getByRole("button", { name: "Cancel" }) })
    .getByRole("button", { name: "Hold to Delete" })
    // Held down, as the button asks.
    .click({ delay: 3_000 });

  // A trial click fails while anything lies over the button.
  await page
    .getByRole("button", { name: "Dismiss notification" })
    .click({ trial: true, timeout: 3_000 });
});

test("files that could not all be selected are told in the window that is open", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("selects_all");
  await page.route(/\/v1\/storage\/me\/files\?/u, (route) => {
    const from = new URL(route.request().url()).searchParams.get("offset");
    if (Number(from) > 0)
      return route.fulfill({
        status: 500,
        json: { error: { code: "INTERNAL", message: "No more files." } },
      });
    return changed(route, (data) => {
      data.files = [
        {
          source: "chat",
          id: FAR_ID,
          kind: "file",
          name: "first.pdf",
          mimeType: "application/pdf",
          size: 1000,
          createdAt: new Date().toISOString(),
          place: null,
          unsent: true,
          url: null,
          durationMs: null,
        },
      ];
      data.total = 2;
      data.totalBytes = 2000;
    });
  });

  await page.goto("/settings/learning");
  await page
    .getByRole("button", { name: "Manage files" })
    .click({ timeout: 60_000 });
  const sheet = page.getByRole("dialog", { name: "Manage storage" });
  await sheet.getByRole("button", { name: "Select", exact: true }).click();
  await sheet.getByRole("button", { name: "Select all" }).click();
  await expect(
    page.getByText("Couldn't load all your files, so not all are selected."),
  ).toBeVisible({ timeout: 15_000 });
  // The keyboard stays in the open window: what it can reach is in there.
  await expect(
    sheet.getByRole("button", { name: "Dismiss notification" }),
  ).toBeVisible({ timeout: 2_000 });
});

for (const closes of [true, false]) {
  test(
    closes
      ? "a student panel closed while the next page loads stays closed"
      : "Next past the last loaded student opens the first of the next page",
    async ({ page, academy }) => {
      const last = await academy.createLearner("lastloaded");
      const after = await academy.createLearner("nextpage");
      await academy.signInAsAdmin();
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let asked = false;
      await page.route(/\/v1\/students\?/u, async (route) => {
        const url = new URL(route.request().url());
        const second = url.searchParams.get("cursor") === "more";
        const wanted = second ? after : last;
        url.searchParams.delete("cursor");
        url.searchParams.set("search", wanted.username);
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        const [student] = body.data.students;
        if (second) {
          asked = true;
          await held;
          body.data.nextCursor = null;
        } else {
          // Enough rows that the end of the list is far below the screen.
          body.data.students = [
            ...Array.from({ length: 49 }, (_, i) => ({
              ...student,
              id: `${FAR_ID.slice(0, -2)}${String(i).padStart(2, "0")}`,
              userId: `${FAR_ID.slice(0, -2)}${String(i).padStart(2, "0")}`,
              username: `padding${i}`,
              email: `padding${i}@flow.test`,
            })),
            student,
          ];
          body.data.nextCursor = "more";
        }
        await route.fulfill({ response, json: body });
      });

      await page.goto(`/students/${last.username}`);
      const next = page.getByRole("button", { name: "Next student" });
      await next.click({ timeout: 60_000 });
      await expect.poll(() => asked).toBe(true);
      if (closes) {
        await page.getByRole("button", { name: "Close panel" }).click();
        await expect(page).toHaveURL(/\/students(\?|$)/u);
        await expect(next).toHaveCount(0);
      }
      const answered = page.waitForResponse(/cursor=more/u);
      release();
      await answered;

      if (closes) {
        await page.waitForTimeout(1_000);
        await expect(page).toHaveURL(/\/students(\?|$)/u);
      } else {
        await expect(page).toHaveURL(
          new RegExp(`/students/${after.username}(\\?|$)`, "u"),
        );
      }
    },
  );
}

test("Invite people opens although the invitations did not load", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.route(/\/v1\/team\/invitations(\?|$)/u, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: "INTERNAL", message: "Not today." } },
    }),
  );
  await page.goto("/team/invitations");
  await expect(page.getByText("Unable to load invitations")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Invite people" }).click();
  await expect(page.getByPlaceholder(/Paste or type/u)).toBeVisible();
});

test("Activity on a TA account with unsaved edits asks before dropping them", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const main = await academy.createLearner("tamain");
  const { account } = await post(page, "/team/ta-accounts", {
    mainUserId: main.userId,
    email: `ta-${unique()}@flow.test`,
  });

  await page.goto(`/team/ta-accounts?account=${account.userId}`);
  const panel = page.getByRole("complementary", { name: "Account details" });
  await panel
    .getByRole("button", { name: /Edit/u })
    .first()
    .click({ timeout: 60_000 });
  const title = panel.getByRole("textbox", { name: "Title" });
  await title.fill("Typed and not saved");

  const chooseActivity = async () => {
    await page
      .getByRole("button", { name: `Actions for ${account.displayName}` })
      .click();
    await page.getByRole("menuitem", { name: "Activity" }).click();
  };
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await chooseActivity();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();
  await expect(title).toHaveValue("Typed and not saved");

  await chooseActivity();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(
    panel.getByRole("tab", { name: "Activity", selected: true }),
  ).toBeVisible();
});

test("the same when the account is named by its short id, as after a click", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const main = await academy.createLearner("tamain");
  const { account } = await post(page, "/team/ta-accounts", {
    mainUserId: main.userId,
    email: `ta-${unique()}@flow.test`,
  });

  await page.goto(`/team/ta-accounts?account=${shortId(account.userId)}`);
  const panel = page.getByRole("complementary", { name: "Account details" });
  await panel
    .getByRole("button", { name: /Edit/u })
    .first()
    .click({ timeout: 60_000 });
  const title = panel.getByRole("textbox", { name: "Title" });
  await title.fill("Typed and not saved");

  const chooseActivity = async () => {
    await page
      .getByRole("button", { name: `Actions for ${account.displayName}` })
      .click();
    await page.getByRole("menuitem", { name: "Activity" }).click();
  };
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await chooseActivity();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();
  await expect(title).toHaveValue("Typed and not saved");

  await chooseActivity();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(
    panel.getByRole("tab", { name: "Activity", selected: true }),
  ).toBeVisible();
});

test("a View member that was not confirmed is not carried out later", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { member, roleId } = await teamMember(page, academy, "viewed");
  const invited = `pending-${unique()}@flow.test`;
  await post(page, "/team/invitations", {
    emails: [invited],
    roleIds: [roleId],
    kind: "invite",
  });
  await page.route(/\/v1\/team\/invitations(\?|$)/u, (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return changed(route, (data) => {
      data.invitations.push({
        ...data.invitations[0],
        id: FAR_ID,
        email: member.email,
        status: "accepted",
        acceptedAt: new Date().toISOString(),
      });
    });
  });

  await page.goto("/team/invitations");
  const viewMember = async () => {
    await page
      .getByRole("button", {
        name: `Actions for the invitation to ${member.email}`,
      })
      .click();
    await page.getByRole("menuitem", { name: "View member" }).click();
  };
  await page
    .getByRole("button", { name: new RegExp(invited, "u") })
    .first()
    .click({ timeout: 60_000 });
  const panel = page.getByRole("complementary", {
    name: "Invitation details",
  });
  // Takes the only role away: an edit, not saved.
  await panel.getByText(`Role of ${member.username}`).click();

  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await viewMember();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();

  await page.getByRole("tab", { name: "Members" }).click();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(page.getByText(member.email).first()).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(page).toHaveURL(/\/team\/members$/u);

  // Asked for and gone through, the member opens.
  await page.getByRole("tab", { name: "Invitations" }).click();
  await viewMember();
  await expect
    .poll(() => new URL(page.url()).href)
    .toMatch(
      new RegExp(`/team/members\\?person=${shortId(member.userId)}$`, "u"),
    );
});

test("saving a title leaves the roles another admin just gave", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { member, roleId } = await teamMember(page, academy, "retitled");
  const added = await makeRole(page, `Added for ${member.username}`);

  await page.goto(`/team/members?person=${member.userId}`);
  const panel = page.getByRole("complementary", { name: "Person details" });
  const title = panel.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible({ timeout: 60_000 });
  const put = await page.request.put(
    `${API}/team/members/${member.userId}/roles`,
    { data: { roleIds: [roleId, added] } },
  );
  expect(put.ok(), await put.text()).toBe(true);
  // A search reads the list afresh, the open person with it.
  const reread = page.waitForResponse(/\/team\/members\?.*search=/u);
  await page
    .getByRole("textbox", { name: "Search team members" })
    .or(page.getByRole("searchbox", { name: "Search team members" }))
    .fill(member.email);
  await reread;
  await page.waitForTimeout(500);

  await title.fill("Mentor");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/saved\./u).first()).toBeVisible();
  const listed = await page.request.get(
    `${API}/team/members?search=${encodeURIComponent(member.email)}`,
  );
  const [saved] = (await listed.json()).data.members;
  expect(saved.title).toBe("Mentor");
  expect(saved.roles.map((role: { id: string }) => role.id).sort()).toEqual(
    [roleId, added].sort(),
  );
});

test("a saved link opens a person further down the team than is loaded", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.route(/\/v1\/team\/members(\?|$)/u, (route) => {
    const second = route.request().url().includes("cursor=more");
    const url = route.request().url().replace("cursor=more", "");
    return route.fetch({ url }).then(async (response) => {
      const body = await response.json();
      if (second) {
        body.data.members = [
          {
            ...body.data.members[0],
            userId: FAR_ID,
            name: "Further Down",
            email: "further.down@flow.test",
          },
        ];
      }
      body.data.nextCursor = second ? null : "more";
      await route.fulfill({ response, json: body });
    });
  });
  await page.goto(`/team/members?person=${FAR_ID}`);
  await expect(
    page
      .getByRole("complementary", { name: "Person details" })
      .getByText("Further Down")
      .first(),
  ).toBeVisible({ timeout: 60_000 });
});

test("a saved link opens a purchase further down than is loaded", async ({
  page,
  academy,
}) => {
  const learner: TestLearner = await startOrders(page, academy, [
    `Bought ${unique()}`,
  ]);
  await academy.signInAs(learner);
  await page.route(/\/v1\/orders\?/u, async (route) => {
    const second = route.request().url().includes("cursor=more");
    const url = route.request().url().replace("cursor=more", "");
    const response = await route.fetch({ url });
    const body = await response.json();
    if (second) {
      body.data.orders = [
        { ...body.data.orders[0], id: FAR_ID, orderNumber: "FAR-DOWN-1" },
      ];
    }
    body.data.nextCursor = second ? null : "more";
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/purchase-history?order=${FAR_ID}`);
  await expect(
    page
      .getByRole("complementary", { name: "Purchase details" })
      .getByText("FAR-DOWN-1")
      .first(),
  ).toBeVisible({ timeout: 60_000 });
});

test("a second press on the open task closes it", async ({ page, academy }) => {
  await academy.signInAsAdmin();
  const title = `Pressed twice ${unique()}`;
  await post(page, "/tasks", { title });
  await page.goto("/tasks");
  const row = page.getByRole("button", { name: title, exact: true });
  const close = page.getByRole("button", { name: "Close panel" });
  await row.click({ timeout: 60_000 });
  await expect(close).toBeVisible();
  await row.click();
  await expect(close).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks(\?|$)/u);
});

test("Escape leaves a comment being written first, and closes the task next", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `Escape twice ${unique()}`;
  await post(page, "/tasks", { title });
  await page.goto("/tasks");
  const row = page.getByRole("button", { name: title, exact: true });
  const close = page.getByRole("button", { name: "Close panel" });
  await row.click({ timeout: 60_000 });
  const comment = page
    .getByRole("complementary", { name: "Task details" })
    .getByRole("textbox")
    .last();
  await comment.click();
  await page.keyboard.type("Half a comment");
  await page.keyboard.press("Escape");
  await expect(comment).not.toBeFocused();
  await expect(comment).toContainText("Half a comment");
  await expect(close).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(close).toHaveCount(0);
});

for (const { device, viewport } of [
  { device: "a laptop", viewport: { width: 1440, height: 900 } },
  { device: "a phone", viewport: { width: 390, height: 844 } },
]) {
  test(`on ${device} a task's row pressed right after closing opens it again`, async ({
    page,
    academy,
  }) => {
    await page.setViewportSize(viewport);
    await academy.signInAsAdmin();
    const title = `Opened again ${unique()}`;
    await post(page, "/tasks", { title });
    await page.goto("/tasks");
    const row = page.getByRole("button", { name: title, exact: true });
    const close = page.getByRole("button", { name: "Close panel" });
    await row.click({ timeout: 60_000 });
    await expect(close).toBeVisible();
    const task = page.url();

    // Both in one go, before the list is drawn without the open task.
    await close.evaluate((button: HTMLElement, name) => {
      const list = [...document.querySelectorAll("button")];
      const pressed = list.find(
        (one) => (one.ariaLabel ?? one.textContent)?.trim() === name,
      );
      button.click();
      pressed?.click();
    }, title);
    // The first closing has ended by now, so it is not the old panel.
    await page.waitForTimeout(1_000);
    await expect(close).toBeVisible();
    expect(page.url()).toBe(task);

    await page.goBack();
    await expect(close).toHaveCount(0);
    await expect(page).toHaveURL(/\/tasks(\?|$)/u);
  });
}
