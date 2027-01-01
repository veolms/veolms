/**
 * Changes to a workshop wait for Save: a new time of a published one is
 * emailed to its learners, and a price is live at once. What is typed is not
 * lost, and what someone else saved meanwhile stays.
 */
import type { Page } from "@playwright/test";
import type { WorkshopAdmin } from "@veolms/contracts";
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1/workshops/admin`;

/** A workshop of one hour, as the server has it. */
async function makeWorkshop(page: Page, title: string, more: object = {}) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const startsAt = new Date(Date.now() + 9 * 24 * 60 * 60_000);
  startsAt.setUTCHours(10, 0, 0, 0);
  const made = await page.request.post(API, {
    data: {
      title,
      summary: "A live session.",
      sessions: [
        {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          timeZone: "Asia/Kolkata",
          delivery: "live",
        },
      ],
      ...more,
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()).data as WorkshopAdmin;
  const address = `${API}/${id}`;
  const read = async () =>
    (await (await page.request.get(address)).json()).data as WorkshopAdmin;
  return {
    id,
    read,
    change: async (data: object) => {
      const answer = await page.request.patch(address, { data });
      expect(answer.ok(), await answer.text()).toBe(true);
    },
    publish: async () => {
      const answer = await page.request.post(`${address}/publish`, {
        data: { announce: false },
      });
      expect(answer.ok(), await answer.text()).toBe(true);
    },
    lengths: async () =>
      (await read()).sessions.map(
        ({ startsAt: from, endsAt }) =>
          (Date.parse(endsAt) - Date.parse(from)) / 60_000,
      ),
    onServer: async () => {
      const { title: name, priceMinor, capacity } = await read();
      return { title: name, priceMinor, capacity };
    },
  };
}
const PRICED = { priceMinor: 49_900, capacity: 10 };

async function openForm(page: Page, id: string) {
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(titleField(page)).toBeVisible();
}
const titleField = (page: Page) => page.getByLabel(/^Title/u);
const saveButton = (page: Page) => page.getByRole("button", { name: /^Save/u });
const price = (page: Page) =>
  page.getByRole("spinbutton", { name: "Price in ₹" });
const moreOptions = (page: Page) =>
  page.getByRole("button", { name: /^More options/u });

async function pickLength(page: Page, length: string) {
  await page
    .getByRole("button", { name: /^Length/u })
    .first()
    .click();
  await page.getByRole("menuitem", { name: length, exact: true }).click();
}

test("a published workshop's new time goes out only with Save", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, read, lengths } = await makeWorkshop(
    page,
    "Waits for Save",
  );
  await publish();
  await openForm(page, id);
  await pickLength(page, "2 hours");
  await expect(page.getByText(/1 hour becomes 2 hours\./u)).toBeVisible();

  // Nothing goes out by itself, the title neither.
  await titleField(page).fill("Waits for Save, renamed");
  await page.waitForTimeout(3_000);
  expect((await read()).title).toBe("Waits for Save");
  expect(await lengths()).toEqual([60]);

  // Leaving asks; staying keeps what waits.
  await page.getByRole("link", { name: "Students", exact: true }).click();
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();
  await expect(page).toHaveURL(/\/edit\?/u);
  await expect(titleField(page)).toHaveValue("Waits for Save, renamed");

  // Put back by hand, no new time waits and nobody is told.
  await pickLength(page, "1 hour");
  await expect(page.getByText(/becomes/u)).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeVisible();

  await pickLength(page, "2 hours");
  const { invitedCount } = await read();
  expect(invitedCount).toBeGreaterThan(0);
  await page
    .getByRole("button", { name: `Save and tell ${invitedCount}`, exact: true })
    .click();
  await expect.poll(lengths, { timeout: 30_000 }).toEqual([120]);
  expect((await read()).title).toBe("Waits for Save, renamed");
  // Saved: the form makes room for the workshop.
  await expect(titleField(page)).toBeHidden();
});

test("a time typed before the workshop was published waits for Save, not lost", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, lengths } = await makeWorkshop(
    page,
    "Typed before publishing",
  );
  await openForm(page, id);
  await pickLength(page, "2 hours");
  await publish();
  page.on("dialog", (dialog) => void dialog.accept());
  await page.reload();

  await expect(page.getByText(/1 hour becomes 2 hours\./u)).toBeVisible();
  expect(await lengths()).toEqual([60]);
  await page.getByRole("button", { name: /^Save and tell/u }).click();
  await expect.poll(lengths, { timeout: 30_000 }).toEqual([120]);
});

test("a title typed and not saved is there after signing out and in again, and leaving drops it", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, change, read } = await makeWorkshop(page, "Named at first");
  await openForm(page, id);
  await titleField(page).fill("Named in this browser");
  page.on("dialog", (dialog) => void dialog.accept());

  await page.goto("/settings/account");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  const ask = page.getByRole("dialog", { name: "Sign out?" });
  await ask.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: /^Login/u })).toBeVisible();

  // Saved elsewhere meanwhile: what was typed here still waits for Save.
  await academy.signInAsAdmin();
  await change({ title: "Named elsewhere" });
  await page.goto(`/workshops/${id}/edit?tab=edit`);
  await expect(titleField(page)).toHaveValue("Named in this browser");
  expect((await read()).title).toBe("Named elsewhere");

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Leave without saving?" })
    .getByRole("button", { name: "Leave" })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(titleField(page)).toHaveValue("Named elsewhere");
});

test("a seat limit typed again while another admin sets a price is the one that is saved", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, change, onServer } = await makeWorkshop(
    page,
    "Gets a price",
  );
  await publish();
  await openForm(page, id);
  await moreOptions(page).click();
  await page.getByRole("switch", { name: "Learners pay for it" }).click();
  const seats = page.getByRole("spinbutton", { name: "Seats" });
  await price(page).fill("499");
  await seats.fill("10");
  await expect(page.getByText(/Free becomes .*499/u)).toBeVisible();

  // Someone else sets a price; the page reads the workshop again.
  await change({ priceMinor: 29_900 });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(page.getByText(/299.* becomes .*499/u)).toBeVisible();
  expect((await onServer()).priceMinor).toBe(29_900);

  await moreOptions(page).click();
  await seats.fill("25");
  await expect(seats).toHaveValue("25");
  await saveButton(page).click();
  await expect
    .poll(onServer, { timeout: 30_000 })
    .toMatchObject({ capacity: 25, priceMinor: 49_900 });
});

test("saving only a new time keeps the price and seats another admin set meanwhile", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, change, onServer, lengths } = await makeWorkshop(
    page,
    "Priced elsewhere",
    PRICED,
  );
  await publish();
  await openForm(page, id);
  await pickLength(page, "2 hours");

  await change({ priceMinor: 29_900, capacity: 30 });
  await saveButton(page).click();
  await expect.poll(lengths, { timeout: 30_000 }).toEqual([120]);
  expect(await onServer()).toMatchObject({ priceMinor: 29_900, capacity: 30 });
});

for (const published of [true, false])
  test(`a new title of a ${published ? "published workshop" : "draft"} keeps the price another admin set meanwhile`, async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { id, publish, change, onServer } = await makeWorkshop(
      page,
      "Titled here",
      PRICED,
    );
    if (published) await publish();
    await openForm(page, id);

    await change({ priceMinor: 29_900, capacity: 30 });
    await titleField(page).fill("Titled here, again");
    await saveButton(page).click();
    await expect.poll(onServer, { timeout: 30_000 }).toEqual({
      title: "Titled here, again",
      priceMinor: 29_900,
      capacity: 30,
    });
  });

for (const reloads of [true, false])
  test(`a price typed before someone else published the workshop waits for Save${reloads ? ", over a reload too" : ""}`, async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { id, publish, onServer } = await makeWorkshop(
      page,
      "Priced before publishing",
      PRICED,
    );
    await openForm(page, id);
    await moreOptions(page).click();
    await price(page).fill("799");
    await publish();
    if (reloads) {
      page.on("dialog", (dialog) => void dialog.accept());
      await page.reload();
      await expect(page.getByText(/499.* becomes .*799/u)).toBeVisible();
    }
    await page.waitForTimeout(2_000);
    expect((await onServer()).priceMinor).toBe(49_900);
    await saveButton(page).click();
    await expect
      .poll(onServer, { timeout: 30_000 })
      .toMatchObject({ priceMinor: 79_900, capacity: 10 });
  });

/** The first day as it is, and a second one of half an hour. */
async function withSecondDay(
  read: () => Promise<WorkshopAdmin>,
  title?: string,
) {
  const [first] = (await read()).sessions;
  const nextDay = Date.parse(first!.startsAt) + 24 * 60 * 60_000;
  const { id, startsAt, endsAt, timeZone } = first!;
  return {
    sessions: [
      { id, startsAt, endsAt, timeZone, delivery: "live", title },
      {
        startsAt: new Date(nextDay).toISOString(),
        endsAt: new Date(nextDay + 30 * 60_000).toISOString(),
        timeZone: "Asia/Kolkata",
        delivery: "live",
      },
    ],
  };
}

test("a new time that waited keeps a day someone else added meanwhile", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, change, read, lengths } = await makeWorkshop(
    page,
    "Second day",
    PRICED,
  );
  await publish();
  await openForm(page, id);
  await pickLength(page, "2 hours");
  await change(await withSecondDay(read, "Named by someone else"));

  await saveButton(page).click();
  await expect(
    page.getByText("Someone else changed the days meanwhile."),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "Day 2" })).toBeVisible();
  expect(await lengths()).toEqual([60, 30]);
  await saveButton(page).click();
  await expect.poll(lengths, { timeout: 30_000 }).toEqual([120, 30]);
  expect((await read()).sessions[0]!.title).toBe("Named by someone else");
});

test("a price typed while someone else adds a day and publishes does not remove that day", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, change, read, onServer } = await makeWorkshop(
    page,
    "Added and published",
    PRICED,
  );
  await openForm(page, id);
  await moreOptions(page).click();
  await price(page).fill("799");
  await change(await withSecondDay(read));
  await publish();
  await saveButton(page).click();
  await expect
    .poll(onServer, { timeout: 30_000 })
    .toMatchObject({ priceMinor: 79_900 });
  expect((await read()).sessions).toHaveLength(2);
});

test("a new day whose answer got lost is not added twice", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, read } = await makeWorkshop(page, "Lost answer", PRICED);
  await publish();
  await openForm(page, id);
  await page.getByRole("button", { name: "Add a day" }).click();
  await expect(page.getByText(/1 day is added\./u)).toBeVisible();

  // The server saves it, but its answer never arrives.
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await saveButton(page).click();
  const count = async () => (await read()).sessions.length;
  await expect.poll(count, { timeout: 30_000 }).toBe(2);
  await expect(page.getByRole("alert").filter({ hasText: /./u })).toBeVisible();
  // Only now: taken away while it still held the answer, it broke itself.
  await page.unroute(saves);
  // Pressed again: it finds the day there already.
  await saveButton(page).click();
  await expect(page.getByText(/is added\./u)).toBeHidden();
  await expect(page.getByRole("group", { name: "Day 2" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Day 3" })).toHaveCount(0);
  await saveButton(page).click();
  await expect(titleField(page)).toBeHidden();
  expect(await count()).toBe(2);
});
