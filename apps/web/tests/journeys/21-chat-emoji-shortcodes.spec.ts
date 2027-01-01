import type { Locator, Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { Academy, expect, test, type TestLearner } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

/**
 * Puts the caret at `position` and waits for the browser to tell the page,
 * which it does a moment later. A person's next key never comes before that.
 */
async function setCaret(box: Locator, position: number) {
  await box.evaluate(async (element, at) => {
    const area = element as HTMLTextAreaElement;
    area.focus();
    if (area.selectionStart === at && area.selectionEnd === at) return;
    const told = new Promise((resolve) =>
      area.addEventListener("select", resolve, { once: true }),
    );
    area.setSelectionRange(at, at);
    await told;
  }, position);
}

async function openChat(page: Page, academy: Academy, labels: string[] = []) {
  const course = await academy.createCourse({
    title: "Emoji Shortcode Course",
    pricing: "free",
  });
  const learners = await Promise.all(
    labels.map((label) => academy.createLearner(label)),
  );
  await Promise.all(
    learners.map((learner) => academy.giveCourse(learner, course)),
  );

  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const body = await created.text();
  expect(created.ok(), body).toBe(true);
  const roomId = (JSON.parse(body) as { data: { room: { id: string } } }).data
    .room.id;

  for (const learner of learners) {
    const opened = await page.request.get(`${API}/chat/rooms/${roomId}`, {
      headers: { cookie: `${learner.session.name}=${learner.session.value}` },
    });
    const openedBody = await opened.text();
    expect(opened.ok(), openedBody).toBe(true);
  }

  await page.goto(`/chat/${roomId}`);
  const box = page.getByRole("textbox", { name: "Type a message" });
  await expect(box).toBeVisible();
  return { box, learners };
}

function emojiListbox(page: Page) {
  return page.getByRole("listbox", { name: "Emoji suggestions" });
}

function emojiOptions(page: Page) {
  return emojiListbox(page).getByRole("option");
}

/** A sent message with nothing after `body` but its time ("10:45"). */
function sentMessage(page: Page, body: string) {
  return page
    .getByRole("log", { name: "Messages" })
    .getByText(new RegExp(`^${body}\\s*\\d{1,2}:\\d{2}`, "u"));
}

/** The full emoji panel above the message box, and the button that opens it. */
function emojiPanel(page: Page) {
  return {
    panel: page.getByRole("dialog", { name: "Emoji" }),
    toggle: page.getByRole("button", { name: "Emoji", exact: true }),
  };
}

async function optionEmoji(option: Locator) {
  const emoji = (await option.textContent())?.trim();
  expect(Boolean(emoji)).toBe(true);
  return emoji!;
}

test("Tab inserts the highlighted emoji and keeps writing", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.pressSequentially(":funny", { delay: 10 });

  const options = emojiOptions(page);
  await expect(options.first()).toBeVisible();
  const emoji = await optionEmoji(options.first());

  await box.press("Tab");
  await expect(box).toHaveValue(emoji);
  await expect(options).toHaveCount(0);

  await box.pressSequentially(" great");
  await expect(box).toHaveValue(`${emoji} great`);
});

test("Enter sends while untouched suggestions are open", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.pressSequentially(":funny", { delay: 10 });

  const options = emojiOptions(page);
  await expect(options.first()).toBeVisible();
  await expect(box).toHaveAttribute(
    "aria-controls",
    (await emojiListbox(page).getAttribute("id"))!,
  );
  await expect(box).not.toHaveAttribute("aria-activedescendant");

  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(sentMessage(page, ":funny")).toBeVisible();
  await expect(options).toHaveCount(0);
});

test("incomplete and invalid queries do not open suggestions", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  const options = emojiOptions(page);

  await box.press(":");
  await expect(options).toHaveCount(0);
  await expect(box).not.toHaveAttribute("aria-controls");

  await box.pressSequentially("s", { delay: 10 });
  await expect(options).toHaveCount(0);
  await expect(box).toHaveValue(":s");

  await box.fill(":-");
  await expect(options).toHaveCount(0);

  await box.fill(":sm");
  await expect(options.first()).toBeVisible();
});

test("hyphenated shortcodes still work after the minimum query length", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.fill(":heart-beat");

  const options = emojiOptions(page);
  await expect(options.first()).toBeVisible();
  const picked = await optionEmoji(options.first());
  expect(picked).toBe("💓");
  await box.press("Tab");
  await expect(box).toHaveValue(picked);
});

test("arrow keys make selection explicit and Enter then inserts", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.pressSequentially(":funny", { delay: 10 });

  const options = emojiOptions(page);
  await expect(options.nth(1)).toBeVisible();
  const listboxId = await emojiListbox(page).getAttribute("id");
  const firstOptionId = await options.nth(0).getAttribute("id");
  const secondOptionId = await options.nth(1).getAttribute("id");
  expect(listboxId && firstOptionId && secondOptionId).toBeTruthy();
  expect(firstOptionId).not.toBe(secondOptionId);
  await expect(box).toHaveAttribute("aria-controls", listboxId!);
  await expect(box).not.toHaveAttribute("aria-activedescendant");
  await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowRight");
  await expect(box).toHaveAttribute("aria-activedescendant", secondOptionId!);
  await box.press("ArrowLeft");
  await expect(box).toHaveAttribute("aria-activedescendant", firstOptionId!);
  await box.press("ArrowRight");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveAttribute("aria-activedescendant", secondOptionId!);
  const highlighted = await optionEmoji(options.nth(1));
  await box.press("Enter");
  await expect(box).toHaveValue(highlighted);
  await expect(box).not.toHaveAttribute("aria-controls");
  await expect(box).not.toHaveAttribute("aria-activedescendant");

  await box.fill("Hi  please review");
  await setCaret(box, 3);
  await box.pressSequentially(":fire", { delay: 10 });
  await expect(options.first()).toBeVisible();
  const picked = await optionEmoji(options.first());
  await options.first().click();
  await expect(box).toHaveValue(`Hi ${picked} please review`);
});

test("keyboard wrap keeps the highlighted option visible in the tray", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const { box } = await openChat(page, academy);
  await box.pressSequentially(":sm", { delay: 10 });

  const listbox = emojiListbox(page);
  const options = emojiOptions(page);
  await expect(options.nth(7)).toBeVisible();
  expect(await options.count()).toBe(8);
  expect(await listbox.evaluate((element) => element.scrollLeft)).toBe(0);

  await box.press("ArrowUp");
  await expect(box).toHaveAttribute(
    "aria-activedescendant",
    (await options.nth(7).getAttribute("id"))!,
  );
  expect(
    await listbox.evaluate((element) => element.scrollLeft),
  ).toBeGreaterThan(0);

  const listBox = await listbox.boundingBox();
  const optionBox = await options.nth(7).boundingBox();
  expect(listBox && optionBox).toBeTruthy();
  expect(optionBox!.x).toBeGreaterThanOrEqual(listBox!.x);
  expect(optionBox!.x + optionBox!.width).toBeLessThanOrEqual(
    listBox!.x + listBox!.width,
  );
  await expect(box).toBeFocused();
});

test("explicit selection resets when the query or caret changes", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  const options = emojiOptions(page);

  await box.pressSequentially(":funny", { delay: 10 });
  await expect(options.first()).toBeVisible();
  await box.press("ArrowDown");
  await expect(box).toHaveAttribute(
    "aria-activedescendant",
    (await options.nth(1).getAttribute("id"))!,
  );

  await box.pressSequentially("y");
  await expect(box).not.toHaveAttribute("aria-activedescendant");
  await expect(box).toHaveValue(":funnyy");

  await box.fill("Hi :fir there");
  await setCaret(box, "Hi :fir".length);
  await box.press("e");
  await expect(options.first()).toBeVisible();
  await box.press("ArrowDown");
  await expect(box).toHaveAttribute(
    "aria-activedescendant",
    (await options.nth(1).getAttribute("id"))!,
  );

  await setCaret(box, "Hi :fir".length);
  await expect(options.first()).toBeVisible();
  await expect(box).not.toHaveAttribute("aria-activedescendant");
});

test("shortcodes begin after whitespace or an opening bracket, not inside words", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  const options = emojiOptions(page);

  await box.fill("(:smile");
  await expect(options.first()).toBeVisible();

  await box.fill("word:smile");
  await expect(options).toHaveCount(0);
  await expect(box).not.toHaveAttribute("aria-controls");

  await box.fill("hello :smile");
  await expect(options.first()).toBeVisible();
});

test("a person can pick a skin-tone emoji by shortcode", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.pressSequentially(":thumbsupskintone4", { delay: 5 });

  const options = emojiOptions(page);
  await expect(options.first()).toBeVisible();
  const tone = await optionEmoji(options.first());
  expect(tone).toContain("👍");

  await box.press("Tab");
  await expect(box).toHaveValue(tone);
});

test("colons in links and times do not open shortcode suggestions", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.fill("See https://example.com:8080 at 12:30");

  const options = emojiOptions(page);
  await expect(options).toHaveCount(0);

  await box.pressSequentially(" :fi", { delay: 10 });
  await expect(options.first()).toBeVisible();
  await expect(box).toHaveValue("See https://example.com:8080 at 12:30 :fi");

  await box.fill("See https://example.com:8080 at 12:30 :P");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveAttribute(
    "aria-label",
    "face with tongue",
  );
});

test("emoji suggestions stay separate from mentions and the full picker", async ({
  page,
  academy,
}) => {
  const { box, learners } = await openChat(page, academy, ["JohnSmith"]);
  const mention = page.getByRole("button", {
    name: `@${learners[0]!.displayName}`,
    exact: true,
  });

  await box.pressSequentially("@smith", { delay: 10 });
  await expect(mention).toBeVisible();
  await box.press(" ");

  const options = emojiOptions(page);
  await expect(options).toHaveCount(0);
  await box.pressSequentially(":fi", { delay: 10 });
  await expect(options.first()).toBeVisible();
  await expect(mention).toHaveCount(0);

  await page.getByRole("button", { name: "Emoji", exact: true }).click();
  await expect(options).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Emoji" })).toBeVisible();
});
test("a failed emoji index load can be retried", async ({ page, academy }) => {
  let attempts = 0;
  let blockLoads = true;
  await page.route("**/*emojis-en*", async (route) => {
    attempts += 1;
    if (blockLoads) await route.abort();
    else await route.continue();
  });

  const { box } = await openChat(page, academy);
  const options = emojiOptions(page);
  await box.pressSequentially(":funny", { delay: 10 });
  await expect(options).toHaveCount(0);
  await expect(box).not.toHaveAttribute("aria-controls");
  expect(attempts).toBeGreaterThanOrEqual(1);
  blockLoads = false;

  await box.fill("");
  await box.pressSequentially(":funny", { delay: 10 });
  await expect(options.first()).toBeVisible();
  expect(attempts).toBeGreaterThanOrEqual(2);
});

test("Enter while emoji suggestions are loading still sends", async ({
  page,
  academy,
}) => {
  await page.route("**/*emojis-en*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });

  const { box } = await openChat(page, academy);
  await box.pressSequentially(":funny", { delay: 10 });
  await expect(emojiListbox(page)).toHaveAttribute("aria-busy", "true");
  await expect(page.getByText("Loading emoji…")).toBeVisible();

  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(sentMessage(page, ":funny")).toBeVisible();
});

test("a rejected insertion reports the limit and closes the popup", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  const text = `${"a".repeat(1996)} :us`;
  expect(text.length).toBe(2000);
  await box.fill(text);

  const options = emojiOptions(page);
  await expect(options.first()).toBeVisible();
  await box.press("Tab");

  await expect(
    page.getByText("Messages can be up to 2000 characters."),
  ).toBeVisible();
  await expect(box).toHaveValue(text);
  await expect(options).toHaveCount(0);
  await expect(box).not.toHaveAttribute("aria-controls");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("Enter does not silently select and a tap inserts an emoji", async ({
    page,
    academy,
  }) => {
    const { box } = await openChat(page, academy);
    await box.pressSequentially(":funny", { delay: 10 });

    const options = emojiOptions(page);
    await expect(options.first()).toBeVisible();
    const emoji = await optionEmoji(options.first());

    await box.press("Enter");
    await expect(box).toHaveValue(":funny\n");
    await expect(options).toHaveCount(0);

    await box.fill(":funny");
    await expect(options.first()).toBeVisible();
    await options.first().tap();
    await expect(box).toHaveValue(emoji);
  });

  test("an open skin tone choice is gone when the panel opens again", async ({
    page,
    academy,
  }) => {
    const { box } = await openChat(page, academy);
    const { panel, toggle } = emojiPanel(page);
    const hand = panel.getByText("👋", { exact: true }).first();
    // Used once, it stands at the very top of the panel, under "Recently Used".
    await toggle.tap();
    await panel.getByPlaceholder("Search emoji").fill("waving hand");
    await hand.tap();
    await expect(box).toHaveValue("👋");
    await toggle.tap();
    await expect(panel).toBeHidden();

    await toggle.tap();
    await expect(hand).toBeVisible();
    const at = (await hand.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", down = 0) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [
                {
                  x: at.x + at.width / 2,
                  y: at.y + at.height / 2 + down,
                  id: 1,
                },
              ],
      });
    const darkHand = panel.getByText("👋🏿", { exact: true });
    await finger("touchStart");
    await expect(darkHand).toBeVisible();
    // Lifted where it was, the finger can still count as a tap, which picks 👋.
    await finger("touchMove", 40);
    await finger("touchEnd");
    await expect(darkHand).toBeVisible();

    await toggle.tap();
    await expect(panel).toBeHidden();
    await toggle.tap();
    await expect(hand).toBeVisible();
    await expect(darkHand).toBeHidden();
  });
});

test("a closing colon stays part of the shortcode replacement", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.pressSequentially("Hi :smile:");
  const option = emojiOptions(page).first();
  await expect(option).toBeVisible();
  const emoji = await optionEmoji(option);
  await box.press("Tab");
  await expect(box).toHaveValue(`Hi ${emoji}`);
});

test("returning to a shortcode after a space lets you replace the whole token", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.pressSequentially(":party: ");
  const options = emojiOptions(page);
  await expect(options).toHaveCount(0);
  await box.press("ArrowLeft");
  await box.press("ArrowLeft");
  await expect(options.first()).toBeVisible();
  await box.press("Escape");
  await expect(options).toHaveCount(0);
  await box.press("End");
  await setCaret(box, 2);
  await expect(options.first()).toBeVisible();
  const emoji = await optionEmoji(options.first());
  await box.press("Tab");
  await expect(box).toHaveValue(`${emoji} `);
  await box.pressSequentially("!");
  await expect(box).toHaveValue(`${emoji}! `);
});

test("moving through a written smiley with the arrow keys never holds the caret", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  const caret = () =>
    box.evaluate((element) => (element as HTMLTextAreaElement).selectionStart);
  await box.pressSequentially("Hi :) there");
  for (let at = "Hi :) there".length - 1; at >= "Hi :)".length; at -= 1) {
    await box.press("ArrowLeft");
    await expect.poll(caret).toBe(at);
  }
  await expect(emojiOptions(page).first()).toBeVisible();
  await box.press("ArrowLeft");
  await expect.poll(caret).toBe("Hi :".length);

  // Up and Down still choose from the list, and then Left and Right do too.
  await setCaret(box, "Hi :)".length);
  await expect(emojiOptions(page).first()).toBeVisible();
  await box.press("ArrowDown");
  await box.press("ArrowRight");
  await expect.poll(caret).toBe("Hi :)".length);

  // Just typed, a smiley leaves both keys to the caret too.
  await box.fill("");
  await box.pressSequentially("Hi :)");
  await expect(emojiOptions(page).first()).toBeVisible();
  await box.press("ArrowLeft");
  await expect.poll(caret).toBe("Hi :".length);

  // So does a shortcode once the caret was put somewhere else in it.
  await box.fill("");
  await box.pressSequentially(":smile");
  await expect(emojiOptions(page).first()).toBeVisible();
  await setCaret(box, 3);
  await box.press("ArrowRight");
  await expect.poll(caret).toBe(4);
});

test("the panel opened again shows an emoji just used as a reaction", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  await box.fill("launch day");
  await box.press("Enter");
  const { panel, toggle } = emojiPanel(page);
  await toggle.click();
  await expect(panel.getByText("Smileys & People")).toBeVisible();
  await toggle.click();
  await expect(panel).toBeHidden();

  await sentMessage(page, "launch day").click({ button: "right" });
  await page.getByRole("menuitem", { name: "More reactions" }).click();
  const reactions = page.getByRole("dialog", { name: "React" });
  await reactions.getByPlaceholder("Search emoji").fill("rocket");
  await reactions.getByText("🚀", { exact: true }).click();
  await expect(reactions).toBeHidden();

  await toggle.click();
  // The newest one stands first.
  await expect(panel.getByText("Recently Used")).toBeVisible();
  await expect(panel.getByRole("gridcell").first()).toHaveText("🚀");
});

test("the panel opened a second time puts its emoji into the message", async ({
  page,
  academy,
}) => {
  const { box } = await openChat(page, academy);
  const { panel, toggle } = emojiPanel(page);
  const search = panel.getByPlaceholder("Search emoji");
  await box.pressSequentially("Lift off ");
  await toggle.click();
  await expect(search).toBeVisible();
  await toggle.click();
  await expect(panel).toBeHidden();

  await toggle.click();
  await search.fill("rocket");
  await panel.getByText("🚀", { exact: true }).click();
  await expect(box).toHaveValue("Lift off 🚀");
  await toggle.click();
  await expect(panel).toBeHidden();

  await toggle.click();
  await expect(search).toHaveValue("");
});
