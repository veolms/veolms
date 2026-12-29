/**
 * From a student to another page: from the open student on a phone, and from
 * the pop-up on a name. Escape closes both, also after copying the email.
 */
import { expect, test } from "./support/test";

for (const [device, width, height] of [
  ["a phone", 390, 844],
  ["a laptop", 1440, 900],
] as const) {
  test(`on ${device}, a student's course and message open, and Back returns to the list`, async ({
    page,
    academy,
  }) => {
    const label = `leave${Date.now().toString(36)}`;
    const course = await academy.createCourse({ title: `Course ${label}` });
    const learner = await academy.createLearner(label);
    await academy.giveCourse(learner, course);
    await academy.signInAsAdmin();
    await page.setViewportSize({ width, height });
    const list = `/students?q=${label}`;
    const backToList = async () => {
      // On a phone the first Back goes from the chat to the list of chats.
      if (width < 600 && page.url().includes("/chat?")) {
        await page.goBack();
        await expect(page).toHaveURL(/\/chat$/u);
      }
      await page.goBack();
      await expect(page).toHaveURL(
        new RegExp(`/students(/[^?]+)?\\?q=${label}`),
      );
    };
    const name = page.getByRole("button", { name: /^Profile of/u });

    await test.step("Message in the open student", async () => {
      await page.goto(list);
      await page
        .getByRole("row", { name: /^View profile of/u })
        .first()
        .click({ position: { x: 8, y: 8 }, timeout: 90_000 });
      await expect(page).toHaveURL(/\/students\/[^?]+/u);
      await page
        .getByRole("button", { name: "Message", exact: true })
        .last()
        .click();
      await expect(page).toHaveURL(/\/chat|\/messages/u);
      // It stays there: the closing sheet does not bring the list back.
      await page.waitForTimeout(1_000);
      await expect(page).toHaveURL(/\/chat|\/messages/u);
      await backToList();
    });

    await test.step("View profile and Message in the pop-up on the name", async () => {
      for (const [press, opens] of [
        ["View profile", new RegExp(`:\\d+/${learner.username}$`, "iu")],
        ["Message", /\/chat|\/messages/u],
      ] as const) {
        await page.goto(list);
        await name.first().click({ timeout: 90_000 });
        const popup = page.getByRole("dialog", { name: /^Profile of/u });
        await popup.getByRole("button", { name: press }).click();
        await expect(page).toHaveURL(opens);
        await backToList();
      }
    });

    await test.step("Escape closes the pop-up", async () => {
      await page.goto(list);
      await name.first().click({ timeout: 90_000 });
      const popup = page.getByRole("dialog", { name: /^Profile of/u });
      await popup.getByRole("button", { name: /^Copy email/u }).focus();
      await page.keyboard.press("Escape");
      await expect(popup).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`q=${label}`));
    });
  });
}
