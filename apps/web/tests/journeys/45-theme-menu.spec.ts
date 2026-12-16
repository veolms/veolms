/**
 * The sidebar's colour menu: a preview follows the keyboard and reverting it
 * paints the committed theme again, while a confirmed choice whose stylesheet
 * is still loading survives the menu closing.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const HTML = "html";
const DEFAULT_THEME = "ocean";

async function openThemeMenu(page: Page) {
  await page
    .getByRole("button", { name: /Choose color theme/u })
    .first()
    .click();
  const menu = page.getByRole("menu", { name: "Choose a color theme" });
  await expect(menu).toBeVisible();
  return menu;
}

test("a confirmed palette keeps loading after the menu closes", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("theme_confirm");
  await page.goto("/settings/appearance");
  await expect(page.locator(HTML)).toHaveAttribute(
    "data-palette",
    DEFAULT_THEME,
  );

  // Hold the palette catalogs and the confirmed theme so the choice is still
  // loading when the menu closes, the race the close handler used to lose.
  // The previewed theme is let through: it has to paint before the learner
  // confirms a different one.
  let releaseStyles: () => void = () => undefined;
  const stylesGate = new Promise<void>((resolve) => {
    releaseStyles = resolve;
  });
  await page.route(
    (url) =>
      url.pathname.includes("/styles/themes/") &&
      !url.pathname.includes("/brainwave.css"),
    async (route) => {
      await stylesGate;
      await route.continue();
    },
  );

  const menu = await openThemeMenu(page);
  // Preview the next theme without confirming it, so closing the menu has a
  // painted preview to revert.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(HTML)).toHaveAttribute("data-palette", "brainwave");
  // A different confirmed choice is still waiting on its own stylesheet.
  await menu.getByRole("menuitemradio", { name: /^Midnight Azure\./u }).click();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Closing the menu must not paint the old committed theme back over the
  // confirmed choice while it loads.
  await expect(page.locator(HTML)).toHaveAttribute("data-palette", "brainwave");

  releaseStyles();
  await expect(page.locator(HTML)).toHaveAttribute("data-palette", "midnight");
});

test("closing the palette menu reverts an unconfirmed preview", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("theme_preview");
  await page.goto("/settings/appearance");
  await expect(page.locator(HTML)).toHaveAttribute(
    "data-palette",
    DEFAULT_THEME,
  );

  const menu = await openThemeMenu(page);
  // The menu starts on the committed swatch, so one step right previews the
  // next theme without confirming it.
  await expect(
    menu.getByRole("menuitemradio", { name: /^Ocean Blue\./u }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(HTML)).toHaveAttribute("data-palette", "brainwave");

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.locator(HTML)).toHaveAttribute(
    "data-palette",
    DEFAULT_THEME,
  );
});
