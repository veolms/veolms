/**
 * Staff change a learner's email or number while the learner has pages open:
 * the window says so before saving, and the learner's tabs go to the sign-in
 * page without anything of the account left on them.
 */
import { API } from "./support/chatFiles";
import { expect, openSecondBrowser, test } from "./support/test";

test("the learner's open tab goes to the sign-in page when staff change their number", async ({
  page,
  academy,
  browser,
}) => {
  const learner = await academy.signedInLearner("contactmoved");
  await page.goto("/settings/profile");
  await expect(
    page.getByRole("textbox", { name: "Email address" }),
  ).toHaveValue(learner.email);
  const second = await page.context().newPage();
  await second.goto("/purchase-history");
  await expect(second.getByRole("main").first()).toBeVisible();

  const admin = await openSecondBrowser(browser, await academy.adminSession());
  await admin.page.goto(`/students/${learner.username}`);
  await admin.page.getByRole("button", { name: "More actions" }).click();
  await admin.page.getByText("Edit contact", { exact: true }).click();
  const box = admin.page.getByRole("dialog", { name: "Edit contact details" });
  await expect(box.getByText(/out on every device at once/u)).toBeVisible();
  await box
    .getByRole("textbox", { name: "Phone number" })
    .fill(`+9198${String(Date.now()).slice(-8)}`);
  await box.getByRole("button", { name: "Save changes" }).click();
  await expect(box).toBeHidden();

  for (const tab of [page, second]) {
    // The tab is sent away at once. The sign-in page then loads whole again,
    // which on a slow server takes longer than being sent there.
    await expect(tab).toHaveURL(/\blogin\b.*returnTo=/u);
    await expect(
      tab.getByRole("dialog").getByRole("textbox", { name: "Email" }),
    ).toBeVisible({
      timeout: 60_000,
    });
    // Nothing of the account is left: neither its details nor its name.
    await expect(
      tab.getByRole("textbox", { name: "Email address" }),
    ).toHaveCount(0);
    await expect(tab.getByText(learner.displayName)).toHaveCount(0);
  }
  await admin.context.close();
  const me = await page.request.get(`${API}/auth/me`);
  expect(((await me.json()) as { data: unknown }).data).toBeNull();
});
