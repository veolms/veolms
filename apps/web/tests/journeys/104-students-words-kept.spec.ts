/**
 * What staff type or pick in a box over an open student is not lost without a
 * question, a red word goes once its field is changed, and an address of a
 * student or coupon that does not exist says so.
 */
import { expect, test } from "./support/test";

test("typed contact details and picked courses are asked about before they go", async ({
  page,
  academy,
}) => {
  const label = `kept${Date.now().toString(36)}`;
  await academy.createCourse({ title: `Course ${label}` });
  await academy.createLearner(`${label}a`);
  await academy.createLearner(`${label}b`);
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/students?q=${label}`);
  await page
    .getByRole("row", { name: /^Open /u })
    .first()
    .click({ position: { x: 8, y: 8 }, timeout: 90_000 });
  await expect(page).toHaveURL(/\/students\/[^?]+/u);
  const first = page.url();
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  const stay = question.getByRole("button", { name: "Stay" });
  const leave = question.getByRole("button", { name: "Leave" });

  const more = page.getByRole("button", { name: "More actions" });
  await more.click();
  await page.getByRole("menuitem", { name: "Edit contact" }).click();
  const contact = page.getByRole("dialog", { name: "Edit contact details" });
  const email = contact.getByRole("textbox", { name: "Email" });
  await email.fill("half.typed@example.com");

  await test.step("Escape asks, and Stay keeps the words", async () => {
    await page.keyboard.press("Escape");
    await stay.click();
    await expect(email).toHaveValue("half.typed@example.com");
    await page.waitForTimeout(600);
  });

  await test.step("the next arrow asks too", async () => {
    await page.getByRole("button", { name: "Next student" }).click();
    await stay.click();
    await expect(email).toHaveValue("half.typed@example.com");
    expect(page.url()).toBe(first);
    // The question just closed still takes its Back entry away for a moment:
    // a press within that moment, faster than a person, is undone with it.
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Next student" }).click();
    await leave.click();
    await expect(contact).toBeHidden();
    await expect.poll(() => page.url()).not.toBe(first);
  });

  await test.step("an empty second box does not drop the first one's words", async () => {
    const now = page.url();
    // Three times: the question was sometimes there once and then never again.
    for (let round = 0; round < 3; round++) {
      await more.click();
      await page.getByRole("menuitem", { name: "Edit contact" }).click();
      await email.fill("half.typed@example.com");
      await page.getByRole("button", { name: "Grant course" }).click();
      await page.getByRole("button", { name: "Previous student" }).click();
      // It must still be there a moment later: it used to shut by itself.
      await expect(stay).toBeVisible();
      await page.waitForTimeout(600);
      await stay.click();
      await expect(email).toHaveValue("half.typed@example.com");
      expect(page.url()).toBe(now);
      await page.waitForTimeout(600);
      await contact.getByRole("button", { name: "Cancel" }).click();
      await expect(contact).toBeHidden();
    }
  });

  await test.step("a cancelled second box leaves the first one's words guarded", async () => {
    await more.click();
    await page.getByRole("menuitem", { name: "Edit contact" }).click();
    await email.fill("half.typed@example.com");
    await page.getByRole("button", { name: "Grant course" }).click();
    const grant = page.getByRole("dialog", { name: "Grant course access" });
    await grant.getByRole("checkbox", { name: `Course ${label}` }).check();
    await grant.getByRole("button", { name: "Cancel" }).click();
    await expect(grant).toBeHidden();
    await more.click();
    await page.getByRole("menuitem", { name: "Make team member" }).click();
    await stay.click();
    await expect(email).toHaveValue("half.typed@example.com");
    await page.waitForTimeout(600);
    await contact.getByRole("button", { name: "Cancel" }).click();
    await expect(contact).toBeHidden();
  });

  await test.step("a picked course in Grant course asks on Escape", async () => {
    await page.getByRole("button", { name: "Grant course" }).click();
    const grant = page.getByRole("dialog", { name: "Grant course access" });
    await grant.getByRole("checkbox", { name: `Course ${label}` }).check();
    await page.keyboard.press("Escape");
    await leave.click();
    await expect(grant).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Grant course" }),
    ).toBeFocused();
  });

  await test.step("nothing typed, nothing asked", async () => {
    await more.click();
    await page.getByRole("menuitem", { name: "Edit contact" }).click();
    await expect(contact).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(contact).toBeHidden();
    await expect(more).toBeFocused();
  });
});

test("red words go once their field is changed, and a wrong address says so", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/students");
  await page
    .getByRole("button", { name: "Add student" })
    .first()
    .click({ timeout: 90_000 });
  const panel = page.getByRole("complementary", { name: /student/iu });
  await panel.getByRole("button", { name: "Add student" }).click();
  const word = panel.getByText("Write the name of the student");
  await expect(word).toBeVisible();
  await panel.getByRole("textbox", { name: /^Name/u }).fill("Asha Rao");
  await expect(word).toBeHidden();

  await page.goto("/students/nobody_by_this_name");
  await expect(page.getByText("This student does not exist.")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page).toHaveURL(/\/students$/u);

  await page.goto("/coupons/zzzzzzzzzzzz");
  await expect(page.getByText("This coupon does not exist.")).toBeVisible({
    timeout: 60_000,
  });
});
