/**
 * Connecting the VS Code extension: the extension sends the learner to
 * /editor/connect, they confirm, and the browser is sent back to the editor
 * with a one-time code. A browser cannot open vscode:// (nothing handles it
 * here), so the test listens for the address the page asks it to go to.
 */
import type { Page } from "@playwright/test";

import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

/** The addresses the page asks the browser to open, as it asks for them. */
async function watchRequestedAddresses(page: Page) {
  const addresses: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  cdp.on("Page.frameRequestedNavigation", ({ url }) => addresses.push(url));
  return addresses;
}

function editorLink(addresses: string[], scheme: string) {
  const address = addresses.find((url) => url.startsWith(`${scheme}://`));
  return address ? new URL(address) : null;
}

test("a signed-in learner connects VS Code and is sent to the editor with a code", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("vscode");
  const addresses = await watchRequestedAddresses(page);

  await page.goto("/editor/connect");
  await expect(
    page.getByRole("heading", { name: /^Connect VS Code to .+\?$/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Connect VS Code" }).click();

  await expect.poll(() => editorLink(addresses, "vscode")).not.toBeNull();
  const link = editorLink(addresses, "vscode")!;
  expect(link.host).toBe("veolms.veolms");
  expect(link.pathname).toBe("/auth");
  expect(link.searchParams.get("site")).toBe(new URL(page.url()).origin);
  expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
});

test("a learner on Antigravity connects it the same way", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("antigravity");
  const addresses = await watchRequestedAddresses(page);

  await page.goto("/editor/connect");
  await page.getByRole("button", { name: "Connect Antigravity" }).click();

  await expect.poll(() => editorLink(addresses, "antigravity")).not.toBeNull();
  const link = editorLink(addresses, "antigravity")!;
  expect(link.host).toBe("veolms.veolms");
  expect(link.searchParams.get("site")).toBe(new URL(page.url()).origin);
  expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
});

test("a signed-out visitor signs in first and then lands on the connect page", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("later");

  await page.goto("/editor/connect");
  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(learner.email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  // Read the code once the email has gone out, not an older one.
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));

  await expect(
    page.getByRole("heading", { name: /^Connect VS Code to .+\?$/u }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/connect$/u);
});

test("the signed-out page tells the learner to sign in again from VS Code", async ({
  page,
}) => {
  await page.goto("/editor/signed-out?embed=editor");
  await expect(
    page.getByText("sign in again from the VeoLMS panel in VS Code"),
  ).toBeVisible();
});

test("the editor's frame address opens the page asked for, still marked as embedded", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("framed");
  const course = await academy.createCourse({ title: "Framed course" });

  await page.goto(
    `/editor/frame?embed=editor&next=${encodeURIComponent(`/courses/${course.slug}/overview`)}`,
  );

  await expect(
    page.getByRole("heading", { name: "Framed course" }).first(),
  ).toBeVisible();
  const address = new URL(page.url());
  expect(address.pathname).toBe(`/courses/${course.slug}/overview`);
  expect(address.searchParams.get("embed")).toBe("editor");
});

for (const next of [
  "//evil.example/steal",
  "/.//evil.example/steal",
  "/a/..//evil.example/steal",
]) {
  test(`the editor's frame address never leaves the site for ${next}`, async ({
    page,
    academy,
  }) => {
    await academy.signedInLearner("notleaving");
    await page.goto(
      `/editor/frame?embed=editor&next=${encodeURIComponent(next)}`,
    );

    await expect(
      page.getByText("sign in again from the VeoLMS panel in VS Code"),
    ).toBeVisible();
    expect(new URL(page.url()).origin).toBe(WEB_URL);
  });
}
