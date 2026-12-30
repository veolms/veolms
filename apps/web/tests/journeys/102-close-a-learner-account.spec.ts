/**
 * Staff close a learner's account from the Students page: deactivated, the
 * learner is out and found under "Deactivated", and Restore gives the same
 * access back; deleted for good only after the username is typed, and then
 * the student is gone from every list.
 */
import { API } from "./support/chatFiles";
import { expect, openSecondBrowser, test } from "./support/test";

test("a learner is deactivated, found again and restored with the same course", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createCourse({
    title: `Kept through closing ${Date.now()}`,
  });
  const learner = await academy.signedInLearner("closedlearner");
  await academy.giveCourse(learner, course);

  const admin = await openSecondBrowser(browser, await academy.adminSession());
  await admin.page.goto(`/students/${learner.username}`);
  await admin.page.getByRole("button", { name: "More actions" }).click();
  await admin.page.getByText("Deactivate account", { exact: true }).click();
  const box = admin.page.getByRole("dialog", { name: "Deactivate account" });
  await box.getByRole("textbox", { name: /Reason/u }).fill("Asked by phone");
  await box.getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(box).toBeHidden();
  await expect(admin.page.getByText("Asked by phone")).toBeVisible();

  const me = await page.request.get(`${API}/auth/me`);
  expect(((await me.json()) as { data: unknown }).data).toBeNull();

  // Gone from the usual list, and in the list of deactivated students.
  await admin.page.goto(`/students?q=${learner.username}`);
  await expect(admin.page.getByText("No students found")).toBeVisible();
  await admin.page.getByRole("button", { name: /Student type/u }).click();
  await admin.page.getByText("Deactivated", { exact: true }).click();
  await admin.page.getByRole("button", { name: "Done" }).click();
  await admin.page.getByRole("row", { name: /^View profile of/u }).click();
  await admin.page.getByRole("button", { name: "Restore account" }).click();
  await expect(
    admin.page.getByRole("button", { name: "Restore account" }),
  ).toBeHidden();
  await expect(admin.page.getByText(course.title)).toBeVisible();
  await admin.page.goto(`/students?q=${learner.username}`);
  await expect(admin.page.getByText(learner.displayName).first()).toBeVisible();
  await admin.context.close();
});

test("a learner is deleted only after their username is typed, and is gone", async ({
  academy,
  browser,
}) => {
  const learner = await academy.signedInLearner("erasedlearner");
  const admin = await openSecondBrowser(browser, await academy.adminSession());
  await admin.page.goto(`/students/${learner.username}`);
  await admin.page.getByRole("button", { name: "More actions" }).click();
  await admin.page.getByText("Delete permanently", { exact: true }).click();
  const box = admin.page.getByRole("dialog", { name: "Delete permanently" });
  await expect(box.getByText("This will be erased")).toBeVisible();
  const remove = box.getByRole("button", { name: "Delete permanently" });
  await expect(remove).toBeDisabled();
  await box.getByRole("textbox").fill(`${learner.username}x`);
  await expect(remove).toBeDisabled();
  await box.getByRole("textbox").fill(learner.username);
  await remove.click();
  await expect(box).toBeHidden();
  await expect(admin.page).toHaveURL(/\/students(\?|$)/u);

  await admin.page.goto(`/students?q=${learner.username}`);
  await expect(admin.page.getByText("No students found")).toBeVisible();
  await admin.page.goto(`/students/${learner.username}`);
  await expect(
    admin.page.getByText("This student could not be loaded."),
  ).toBeVisible();
  await admin.context.close();
});
