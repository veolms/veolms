/**
 * A published workshop is seen by learners: a new time is emailed to them. It
 * waits for Save, while everything else saves by itself.
 */
import type { Page } from "@playwright/test";
import type { WorkshopAdmin } from "@veolms/contracts";
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1/workshops/admin`;

test("a published workshop's new time goes out only with Save", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const startsAt = new Date(Date.now() + 5 * 24 * 60 * 60_000);
  startsAt.setUTCHours(10, 0, 0, 0);
  const made = await page.request.post(API, {
    data: {
      title: "Waits for Save",
      summary: "A live session.",
      sessions: [
        {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          timeZone: "Asia/Kolkata",
          delivery: "live",
        },
      ],
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()).data as WorkshopAdmin;
  const address = `${API}/${id}`;
  const published = await page.request.post(`${address}/publish`, {
    data: { announce: false },
  });
  expect(published.ok(), await published.text()).toBe(true);
  const onServer = async () =>
    (await (await page.request.get(address)).json()).data as WorkshopAdmin;
  const minutes = async () => {
    const [session] = (await onServer()).sessions;
    return (
      (Date.parse(session!.endsAt) - Date.parse(session!.startsAt)) / 60_000
    );
  };

  await page.goto(`/workshops/${id}/edit`);
  const longer = async () => {
    await page.getByRole("button", { name: /^Session 1 duration/u }).click();
    await page.getByRole("option", { name: "2 hours", exact: true }).click();
  };
  await longer();
  await expect(page.getByText("The new time is not out yet")).toBeVisible();
  await expect(page.getByText(/1 hour becomes 2 hours\./u)).toBeVisible();

  // The title still saves by itself; the new time does not go with it.
  await page.getByLabel(/^Title/u).fill("Waits for Save, renamed");
  await expect
    .poll(async () => (await onServer()).title, { timeout: 30_000 })
    .toBe("Waits for Save, renamed");
  expect(await minutes()).toBe(60);

  // Leaving asks; staying keeps what waits.
  await page.getByRole("link", { name: "Students", exact: true }).click();
  await expect(page.getByText("Leave without saving?")).toBeVisible();
  await page.getByRole("button", { name: "Stay" }).click();
  await expect(page).toHaveURL(/\/edit$/u);

  await page.getByRole("button", { name: "Put it back" }).click();
  await expect(page.getByText("The new time is not out yet")).toBeHidden();
  expect(await minutes()).toBe(60);

  // Put back by hand, it holds nothing against a time saved elsewhere.
  await longer();
  await page.getByRole("button", { name: /^Session 1 duration/u }).click();
  await page.getByRole("option", { name: "1 hour", exact: true }).click();
  await expect(page.getByText("The new time is not out yet")).toBeHidden();

  await longer();
  const { invitedCount } = await onServer();
  expect(invitedCount).toBeGreaterThan(0);
  await page
    .getByRole("button", {
      name: `Save and tell ${invitedCount} ${invitedCount === 1 ? "learner" : "learners"}`,
    })
    .click();
  await expect.poll(minutes, { timeout: 30_000 }).toBe(120);
  await expect(page.getByText("The new time is not out yet")).toBeHidden();
});

test("a time typed before the workshop was published waits for Save, not lost", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const startsAt = new Date(Date.now() + 6 * 24 * 60 * 60_000);
  startsAt.setUTCHours(10, 0, 0, 0);
  const made = await page.request.post(API, {
    data: {
      title: "Typed before publishing",
      summary: "A live session.",
      sessions: [
        {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          timeZone: "Asia/Kolkata",
          delivery: "live",
        },
      ],
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()).data as WorkshopAdmin;
  const address = `${API}/${id}`;
  const minutes = async () => {
    const { sessions } = (await (await page.request.get(address)).json())
      .data as WorkshopAdmin;
    return (
      (Date.parse(sessions[0]!.endsAt) - Date.parse(sessions[0]!.startsAt)) /
      60_000
    );
  };

  // Typed while nothing reaches the server: kept in this browser only.
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: /^Session 1 duration/u }).click();
  await page.getByRole("option", { name: "2 hours", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Session 1 duration.*2 hours/u }),
  ).toBeVisible();

  const published = await page.request.post(`${address}/publish`, {
    data: { announce: false },
  });
  expect(published.ok(), await published.text()).toBe(true);
  await page.unroute(saves);
  await page.goto(`/workshops/${id}/edit`);

  await page.getByRole("button", { name: "Save my copy" }).click();
  await expect(page.getByText("The new time is not out yet")).toBeVisible();
  await expect(page.getByText(/1 hour becomes 2 hours\./u)).toBeVisible();
  expect(await minutes()).toBe(60);
  await page.getByRole("button", { name: /^Save and tell/u }).click();
  await expect.poll(minutes, { timeout: 30_000 }).toBe(120);
  await expect(page.getByText("The new time is not out yet")).toBeHidden();
});

test("an old copy waiting for a choice does not stop signing out, unsaved work does", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const startsAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
  const made = await page.request.post(API, {
    data: {
      title: "Named at first",
      summary: "A live session.",
      sessions: [
        {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          timeZone: "Asia/Kolkata",
          delivery: "live",
        },
      ],
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()).data as WorkshopAdmin;
  const address = `${API}/${id}`;
  const title = page.getByLabel(/^Title/u);
  const signOutButton = page.getByRole("button", {
    name: "Sign out",
    exact: true,
  });
  const signOut = async () => {
    await page.goto("/settings/account");
    await signOutButton.click();
    const ask = page.getByRole("dialog", { name: "Sign out?" });
    await ask.getByRole("button", { name: "Sign out" }).click();
    await expect(ask).toBeHidden();
  };

  // Typed while nothing reaches the server: kept in this browser only.
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/workshops/${id}/edit`);
  await expect(title).toHaveValue("Named at first");
  await title.fill("Named in this browser");
  await expect
    .poll(() =>
      page.evaluate(() => JSON.stringify(Object.entries(localStorage))),
    )
    .toContain("Named in this browser");

  // Real unsaved work: signing out waits for it.
  await signOut();
  await page.goto("/settings/account");
  await expect(signOutButton).toBeVisible();
  await expect(page.getByRole("button", { name: /^Login/u })).toHaveCount(0);

  // Saved over elsewhere: the copy is now an old one, and waits for a choice.
  await page.unroute(saves);
  const renamed = await page.request.patch(address, {
    data: { title: "Named elsewhere" },
  });
  expect(renamed.ok(), await renamed.text()).toBe(true);
  await page.goto(`/workshops/${id}/edit`);
  const saveMyCopy = page.getByRole("button", { name: "Save my copy" });
  await expect(saveMyCopy).toBeVisible();
  // The description editor arrives after the form. Going offline while it is
  // on its way fails the screen, which reloads once the connection is back.
  // It sits in the closed "More options", so it is there but not on show.
  await expect(page.getByLabel("Workshop description")).toBeAttached();

  // It is not being saved, whatever the connection does.
  await page.context().setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.context().setOffline(false);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.getByText("Saving…")).toHaveCount(0);

  await signOut();
  await expect(page.getByRole("button", { name: /^Login/u })).toBeVisible();

  // Signed in again, the copy is still there to choose.
  await academy.signInAsAdmin();
  await page.goto(`/workshops/${id}/edit`);
  await expect(saveMyCopy).toBeVisible();
  await expect(title).toHaveValue("Named in this browser");
});

test("a seat limit typed again while another admin sets a price is the one that is saved", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const learner = await academy.createLearner("seated");
  await academy.signInAsAdmin();
  const startsAt = new Date(Date.now() + 8 * 24 * 60 * 60_000);
  const made = await page.request.post(API, {
    data: {
      title: "Gets a price",
      summary: "A live session.",
      sessions: [
        {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          timeZone: "Asia/Kolkata",
          delivery: "live",
        },
      ],
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()).data as WorkshopAdmin;
  const address = `${API}/${id}`;
  const published = await page.request.post(`${address}/publish`, {
    data: { announce: false },
  });
  expect(published.ok(), await published.text()).toBe(true);

  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: /^More options/u }).click();
  await page.getByRole("switch", { name: "Paid workshop" }).click();
  const seats = page.getByRole("spinbutton", { name: "Number of seats" });
  await page.getByRole("spinbutton", { name: "Price in rupees" }).fill("499");
  await seats.fill("10");
  await expect(page.getByText("The new price is not out yet")).toBeVisible();

  // Someone else sets a price; adding a person here reads the workshop again.
  const priced = await page.request.patch(address, {
    data: { priceMinor: 29_900 },
  });
  expect(priced.ok(), await priced.text()).toBe(true);
  await page.getByRole("tab", { name: "People" }).click();
  await page
    .getByRole("textbox", { name: "Email of the account to add" })
    .fill(learner.email);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("1 person")).toBeVisible();
  await page.getByRole("tab", { name: "Setup" }).click();
  await expect(page.getByText(/299.* becomes .*499/u)).toBeVisible();

  await seats.fill("25");
  await expect(seats).toHaveValue("25");
  await page.getByRole("button", { name: /^Save/u }).click();
  await expect
    .poll(
      async () => {
        const { capacity, priceMinor } = (
          await (await page.request.get(address)).json()
        ).data as WorkshopAdmin;
        return { capacity, priceMinor };
      },
      { timeout: 30_000 },
    )
    .toEqual({ capacity: 25, priceMinor: 49_900 });
});

/** A workshop at 499 rupees with 10 seats, as the server has it. */
async function pricedWorkshop(page: Page, title: string, published: boolean) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const startsAt = new Date(Date.now() + 9 * 24 * 60 * 60_000);
  startsAt.setUTCHours(10, 0, 0, 0);
  const made = await page.request.post(API, {
    data: {
      title,
      summary: "A live session.",
      priceMinor: 49_900,
      capacity: 10,
      sessions: [
        {
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          timeZone: "Asia/Kolkata",
          delivery: "live",
        },
      ],
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = (await made.json()).data as WorkshopAdmin;
  const address = `${API}/${id}`;
  const change = async (data: object) => {
    const answer = await page.request.patch(address, { data });
    expect(answer.ok(), await answer.text()).toBe(true);
  };
  const publish = async () => {
    const answer = await page.request.post(`${address}/publish`, {
      data: { announce: false },
    });
    expect(answer.ok(), await answer.text()).toBe(true);
  };
  if (published) await publish();
  const onServer = async () => {
    const workshop = (await (await page.request.get(address)).json())
      .data as WorkshopAdmin;
    const { title: name, priceMinor, capacity } = workshop;
    const [session] = workshop.sessions;
    const minutes =
      (Date.parse(session!.endsAt) - Date.parse(session!.startsAt)) / 60_000;
    return { title: name, priceMinor, capacity, minutes };
  };
  return { id, change, publish, onServer };
}

test("saving only a new time keeps the price and seats another admin set meanwhile", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, change, onServer } = await pricedWorkshop(
    page,
    "Priced elsewhere",
    true,
  );
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: /^Session 1 duration/u }).click();
  await page.getByRole("option", { name: "2 hours", exact: true }).click();
  await expect(page.getByText("The new time is not out yet")).toBeVisible();

  await change({ priceMinor: 29_900, capacity: 30 });
  await page.getByRole("button", { name: /^Save/u }).click();
  await expect
    .poll(async () => (await onServer()).minutes, { timeout: 30_000 })
    .toBe(120);
  expect(await onServer()).toMatchObject({ priceMinor: 29_900, capacity: 30 });
});

for (const published of [true, false])
  test(`a new title of a ${published ? "published workshop" : "draft"} keeps the price another admin set meanwhile`, async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { id, change, onServer } = await pricedWorkshop(
      page,
      "Titled here",
      published,
    );
    await page.goto(`/workshops/${id}/edit`);
    await expect(page.getByLabel(/^Title/u)).toHaveValue("Titled here");

    await change({ priceMinor: 29_900, capacity: 30 });
    await page.getByLabel(/^Title/u).fill("Titled here, again");
    await expect
      .poll(async () => (await onServer()).title, { timeout: 30_000 })
      .toBe("Titled here, again");
    expect(await onServer()).toMatchObject({
      priceMinor: 29_900,
      capacity: 30,
    });
  });

test("a price typed before the workshop was published waits for Save", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, publish, onServer } = await pricedWorkshop(
    page,
    "Priced before publishing",
    false,
  );
  // Typed while nothing reaches the server: kept in this browser only.
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/workshops/${id}/edit`);
  const price = page.getByRole("spinbutton", { name: "Price in rupees" });
  const moreOptions = page.getByRole("button", { name: /^More options/u });
  await moreOptions.click();
  await price.fill("799");
  await expect
    .poll(() =>
      page.evaluate(() => JSON.stringify(Object.entries(localStorage))),
    )
    .toContain("799");
  await publish();
  await page.unroute(saves);
  await page.goto(`/workshops/${id}/edit`);

  await page.getByRole("button", { name: "Save my copy" }).click();
  await expect(page.getByText(/499.* becomes .*799/u)).toBeVisible();
  expect((await onServer()).priceMinor).toBe(49_900);
  await page.getByRole("button", { name: /^Save/u }).click();
  await expect
    .poll(async () => (await onServer()).priceMinor, { timeout: 30_000 })
    .toBe(79_900);
  expect((await onServer()).capacity).toBe(10);
});

test("a price typed while someone else publishes the open workshop waits for Save", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("publishedmeanwhile");
  await academy.signInAsAdmin();
  const { id, publish, onServer } = await pricedWorkshop(
    page,
    "Published meanwhile",
    false,
  );
  // Typed while nothing reaches the server.
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: /^More options/u }).click();
  const price = page.getByRole("spinbutton", { name: "Price in rupees" });
  await price.fill("799");
  await publish();
  // Adding a person here reads the workshop again.
  await page.getByRole("tab", { name: "People" }).click();
  await page
    .getByRole("textbox", { name: "Email of the account to add" })
    .fill(learner.email);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("1 person")).toBeVisible();
  await page.getByRole("tab", { name: "Setup" }).click();
  await expect(page.getByText(/499.* becomes .*799/u)).toBeVisible({
    timeout: 30_000,
  });
  await page.unroute(saves);

  expect((await onServer()).priceMinor).toBe(49_900);
  await page.getByRole("button", { name: /^Save/u }).click();
  await expect
    .poll(async () => (await onServer()).priceMinor, { timeout: 30_000 })
    .toBe(79_900);
});

test("a new time that waited keeps a session someone else added meanwhile", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, change } = await pricedWorkshop(page, "Second day", true);
  const lengths = async () => {
    const { sessions } = (await (await page.request.get(`${API}/${id}`)).json())
      .data as WorkshopAdmin;
    return sessions.map(
      ({ startsAt, endsAt }) =>
        (Date.parse(endsAt) - Date.parse(startsAt)) / 60_000,
    );
  };
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: /^Session 1 duration/u }).click();
  await page.getByRole("option", { name: "2 hours", exact: true }).click();
  await expect(page.getByText("The new time is not out yet")).toBeVisible();

  const { sessions } = (await (await page.request.get(`${API}/${id}`)).json())
    .data as WorkshopAdmin;
  const [first] = sessions;
  const nextDay = Date.parse(first!.startsAt) + 24 * 60 * 60_000;
  await change({
    sessions: [
      {
        id: first!.id,
        startsAt: first!.startsAt,
        endsAt: first!.endsAt,
        timeZone: first!.timeZone,
        delivery: "live",
        title: "Named by someone else",
      },
      {
        startsAt: new Date(nextDay).toISOString(),
        endsAt: new Date(nextDay + 30 * 60_000).toISOString(),
        timeZone: "Asia/Kolkata",
        delivery: "live",
      },
    ],
  });

  const save = page.getByRole("button", { name: /^Save/u });
  await save.click();
  await expect(
    page.getByText("Someone else changed the sessions meanwhile."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Session 2 duration/u }),
  ).toBeVisible();
  expect(await lengths()).toEqual([60, 30]);
  await save.click();
  await expect.poll(lengths, { timeout: 30_000 }).toEqual([120, 30]);
  const after = (await (await page.request.get(`${API}/${id}`)).json())
    .data as WorkshopAdmin;
  expect(after.sessions[0]!.title).toBe("Named by someone else");
});

test("a price typed while someone else adds a session and publishes does not remove that session", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("addedandpublished");
  await academy.signInAsAdmin();
  const { id, change, publish, onServer } = await pricedWorkshop(
    page,
    "Added and published",
    false,
  );
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: /^More options/u }).click();
  await page.getByRole("spinbutton", { name: "Price in rupees" }).fill("799");

  const sessions = async () =>
    (
      (await (await page.request.get(`${API}/${id}`)).json())
        .data as WorkshopAdmin
    ).sessions;
  const [first] = await sessions();
  const nextDay = Date.parse(first!.startsAt) + 24 * 60 * 60_000;
  await change({
    sessions: [
      {
        id: first!.id,
        startsAt: first!.startsAt,
        endsAt: first!.endsAt,
        timeZone: first!.timeZone,
        delivery: "live",
      },
      {
        startsAt: new Date(nextDay).toISOString(),
        endsAt: new Date(nextDay + 30 * 60_000).toISOString(),
        timeZone: "Asia/Kolkata",
        delivery: "live",
      },
    ],
  });
  await publish();
  // Adding a person here reads the workshop again.
  await page.getByRole("tab", { name: "People" }).click();
  await page
    .getByRole("textbox", { name: "Email of the account to add" })
    .fill(learner.email);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("1 person")).toBeVisible();
  await page.getByRole("tab", { name: "Setup" }).click();
  await expect(page.getByText(/499.* becomes .*799/u)).toBeVisible({
    timeout: 30_000,
  });
  await page.unroute(saves);
  await page.getByRole("button", { name: /^Save/u }).click();
  await expect
    .poll(async () => (await onServer()).priceMinor, { timeout: 30_000 })
    .toBe(79_900);
  expect(await sessions()).toHaveLength(2);
});

test("a new session whose answer got lost is not added twice", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id } = await pricedWorkshop(page, "Lost answer", true);
  await page.goto(`/workshops/${id}/edit`);
  await page.getByRole("button", { name: "Add a day" }).click();
  await expect(page.getByText("The new session is not out yet")).toBeVisible();

  // The server saves it, but its answer never arrives.
  const saves = `**/v1/workshops/admin/${id}`;
  await page.route(saves, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await route.fetch();
    await route.abort();
  });
  const save = page.getByRole("button", { name: /^Save/u });
  await save.click();
  const count = async () =>
    (
      (await (await page.request.get(`${API}/${id}`)).json())
        .data as WorkshopAdmin
    ).sessions.length;
  await expect.poll(count, { timeout: 30_000 }).toBe(2);
  await page.unroute(saves);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText("The new session is not out yet")).toBeHidden();
  await expect(
    page.getByRole("button", { name: /^Session 2 duration/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Session 3 duration/u }),
  ).toBeHidden();
  expect(await count()).toBe(2);
});
