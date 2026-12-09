/**
 * Joining a live class held in our own room: Join on the workshop page
 * opens the class in a tab of its own, with nothing of the app around
 * it, and the workshop page stays where it was. The class waits for the
 * host and lets the learner in, without a refresh, once the host starts.
 * On a phone the class opens in the same tab instead.
 *
 * The room runs on a stand-in LiveKit (the flow tests' fake), so these
 * tests stop at the lobby: the call itself is checked by hand against the
 * real server.
 */
import { devices } from "@playwright/test";

import { expect, test } from "./support/test";

test("Join opens the class in its own tab, which lets the learner in once the host starts", async ({
  page,
  academy,
  context,
}) => {
  const live = await academy.createLiveClass("livewindow");
  await academy.signInAs(live.learner);

  await page.goto(`/workshops/${live.workshopSlug}`);
  const [classTab] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("button", { name: /^Join/ }).first().click(),
  ]);

  // The class, on its own: no app menus around it.
  await expect(classTab).toHaveURL(
    new RegExp(`/workshops/${live.workshopSlug}/live/${live.sessionId}$`, "u"),
  );
  await expect(
    classTab.getByRole("heading", { name: "Waiting for the host" }),
  ).toBeVisible();
  await expect(
    classTab.getByRole("button", { name: "Join now" }),
  ).toBeDisabled();
  await expect(classTab.getByRole("navigation")).toHaveCount(0);
  await expect(classTab.getByRole("button", { name: "Leave" })).toBeVisible();

  // The workshop page stays open in its own tab.
  await expect(page).toHaveURL(new RegExp(`/workshops/${live.workshopSlug}$`));

  // The host starts: the waiting page lets the learner in by itself.
  await academy.startLiveClass(live);
  await expect(
    classTab.getByRole("heading", { name: "Ready to join?" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    classTab.getByRole("button", { name: "Join now" }),
  ).toBeEnabled();
});

test.describe("on a phone", () => {
  const { defaultBrowserType: _browser, ...iPhone } = devices["iPhone 13"];
  test.use(iPhone);

  test("Join opens the class in the same tab", async ({
    page,
    academy,
    context,
  }) => {
    const live = await academy.createLiveClass("livephone");
    await academy.startLiveClass(live);
    await academy.signInAs(live.learner);

    await page.goto(`/workshops/${live.workshopSlug}`);
    await page.getByRole("button", { name: /^Join/ }).first().click();

    await expect(page).toHaveURL(
      new RegExp(
        `/workshops/${live.workshopSlug}/live/${live.sessionId}$`,
        "u",
      ),
    );
    await expect(
      page.getByRole("heading", { name: "Ready to join?" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Back to the workshop" }),
    ).toBeVisible();
    expect(context.pages()).toHaveLength(1);
  });
});
