/**
 * A published workshop is seen by learners: a new time is emailed to them. It
 * waits for Save, while everything else saves by itself.
 */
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
  const { id } = (await made.json()).data as { id: string };
  const address = `${API}/${id}`;
  const published = await page.request.post(`${address}/publish`, {
    data: { announce: false },
  });
  expect(published.ok(), await published.text()).toBe(true);
  const onServer = async () =>
    (await (await page.request.get(address)).json()).data as {
      title: string;
      invitedCount: number;
      sessions: { startsAt: string; endsAt: string }[];
    };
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
