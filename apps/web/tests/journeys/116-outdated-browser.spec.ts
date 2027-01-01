/**
 * A browser that cannot read the app's files (Chrome 84, Firefox 78 and
 * older) is told to update, instead of a page on which nothing can be
 * pressed. The visitor can still go on.
 *
 * Today's Chrome stands in for it: asked whether it reads `||=`, it answers
 * as Chrome 84 does, with a syntax error.
 */
import { expect, test } from "./support/test";

test("a browser that cannot read the app is told to update, and can go on", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const real = window.Function;
    window.Function = new Proxy(real, {
      construct(target, args: string[]) {
        if (args.join().includes("||=")) {
          throw new SyntaxError("Unexpected token '||='");
        }
        return Reflect.construct(target, args) as object;
      },
    });
  });
  // The page is stopped, so it never counts as loaded.
  await page.goto("/about", { waitUntil: "commit" });

  const told = page.getByRole("heading", {
    name: "Please update your browser",
  });
  await expect(told).toBeVisible();
  await expect(page.getByText("Terms of Service")).toHaveCount(0);

  await page.getByRole("link", { name: "Continue anyway" }).click();
  await expect(page.getByText("Terms of Service").first()).toBeVisible();
  await expect(told).toHaveCount(0);
});
