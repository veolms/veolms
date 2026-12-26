/**
 * Connecting the VS Code extension: the extension sends the learner to
 * /editor/connect, they confirm, and the browser is sent back to the editor
 * with a one-time code. A browser cannot open vscode:// (nothing handles it
 * here), so the test listens for the address the page asks it to go to.
 * The extension says which editor it runs in (`app=`, its address scheme).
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
    page.getByRole("heading", {
      name: /^Connect VS Code or Antigravity to .+\?$/u,
    }),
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

  await expect
    .poll(() => editorLink(addresses, "antigravity-ide"))
    .not.toBeNull();
  const link = editorLink(addresses, "antigravity-ide")!;
  expect(link.host).toBe("veolms.veolms");
  expect(link.searchParams.get("site")).toBe(new URL(page.url()).origin);
  expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
});

const STATE = "Ab3_-Zq9Wk2Lm5Np8Rt1Vx";

test("a learner who comes from Cursor sees one button, and it opens Cursor", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("cursor");
  const addresses = await watchRequestedAddresses(page);

  await page.goto(`/editor/connect?app=cursor&state=${STATE}`);
  await expect(page).toHaveTitle(/^Connect Cursor · /u);
  await expect(
    page.getByRole("heading", { name: /^Connect Cursor to .+\?$/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect VS Code" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Connect Antigravity" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Connect Cursor" }).click();

  await expect.poll(() => editorLink(addresses, "cursor")).not.toBeNull();
  const link = editorLink(addresses, "cursor")!;
  expect(link.host).toBe("veolms.veolms");
  expect(link.pathname).toBe("/auth");
  expect(link.searchParams.get("state")).toBe(STATE);
  expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
});

for (const { app, name } of [
  { app: "vscode", name: "VS Code" },
  { app: "vscode-insiders", name: "VS Code Insiders" },
  { app: "antigravity-ide", name: "Antigravity" },
]) {
  test(`a learner who comes from ${name} sees its button only, and it opens ${app}://`, async ({
    page,
    academy,
  }) => {
    await academy.signedInLearner(`from${app.replaceAll("-", "")}`);
    const addresses = await watchRequestedAddresses(page);

    await page.goto(`/editor/connect?app=${app}`);
    await expect(page.getByRole("button", { name: /^Connect /u })).toHaveText([
      `Connect ${name}`,
    ]);
    await page.getByRole("button", { name: `Connect ${name}` }).click();

    await expect.poll(() => editorLink(addresses, app)).not.toBeNull();
  });
}

test("Use another editor brings back the usual list", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("another");
  const addresses = await watchRequestedAddresses(page);

  await page.goto("/editor/connect?app=cursor");
  await page.getByRole("button", { name: "Use another editor" }).click();

  await expect(page.getByRole("button", { name: /^Connect /u })).toHaveText([
    "Connect VS Code",
    "Connect Antigravity",
  ]);
  await page.getByRole("button", { name: "Connect Antigravity" }).click();
  await expect
    .poll(() => editorLink(addresses, "antigravity-ide"))
    .not.toBeNull();
});

test("an editor the site does not know is ignored", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("unknownapp");
  const addresses = await watchRequestedAddresses(page);

  await page.goto("/editor/connect?app=javascript");
  await expect(page).toHaveTitle(/^Connect VS Code or Antigravity · /u);
  await expect(page.getByRole("button", { name: /^Connect /u })).toHaveText([
    "Connect VS Code",
    "Connect Antigravity",
  ]);
  await expect(
    page.getByRole("button", { name: "Use another editor" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Connect VS Code" }).click();

  await expect.poll(() => editorLink(addresses, "vscode")).not.toBeNull();
  expect(addresses.filter((url) => url.startsWith("javascript:"))).toEqual([]);
});

test("a signed-out learner keeps the editor through sign-in", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("laterapp");

  await page.goto("/editor/connect?app=cursor");
  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(learner.email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));

  await expect(
    page.getByRole("button", { name: "Connect Cursor" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect VS Code" }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(/\/editor\/connect\?app=cursor$/u);
});

for (const { app, button } of [
  { app: "vscode", button: "Connect VS Code" },
  { app: "antigravity-ide", button: "Connect Antigravity" },
]) {
  test(`the state the extension sent comes back unchanged in the ${app} link`, async ({
    page,
    academy,
  }) => {
    await academy.signedInLearner(`withstate${app.replaceAll("-", "")}`);
    const addresses = await watchRequestedAddresses(page);

    await page.goto(`/editor/connect?state=${STATE}`);
    await page.getByRole("button", { name: button }).click();

    await expect.poll(() => editorLink(addresses, app)).not.toBeNull();
    const link = editorLink(addresses, app)!;
    expect(link.searchParams.get("state")).toBe(STATE);
    expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
  });
}

for (const state of [
  "short",
  "has space and \u003cb\u003e",
  `${STATE}!`,
  "x".repeat(129),
]) {
  test(`a state that is not 16 to 128 letters, digits, - or _ is not passed on: ${state.slice(0, 12)}`, async ({
    page,
    academy,
  }) => {
    await academy.signedInLearner("badstate");
    const addresses = await watchRequestedAddresses(page);

    await page.goto(`/editor/connect?state=${encodeURIComponent(state)}`);
    await page.getByRole("button", { name: "Connect VS Code" }).click();

    await expect.poll(() => editorLink(addresses, "vscode")).not.toBeNull();
    const link = editorLink(addresses, "vscode")!;
    expect(link.searchParams.has("state")).toBe(false);
    expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
  });
}

test("the connect page says what the extension is signed out by", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("copy");
  await page.goto("/editor/connect");
  await expect(page.getByText(/Sign out all other devices/u)).toBeVisible();
  await expect(page.getByText(/active sessions/u)).toHaveCount(0);
});

test("when the sign-in check fails the learner sees why and can try again", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("retry");
  await page.route("**/v1/auth/me", (route) => route.abort());

  await page.goto("/editor/connect");
  await expect(
    page.getByRole("heading", { name: "We couldn't check your sign-in" }),
  ).toBeVisible();
  await expect(page.getByText("Checking your sign-in")).toHaveCount(0);

  await page.unroute("**/v1/auth/me");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", {
      name: /^Connect VS Code or Antigravity to .+\?$/u,
    }),
  ).toBeVisible();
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
    page.getByRole("heading", {
      name: /^Connect VS Code or Antigravity to .+\?$/u,
    }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/connect$/u);
});

test("a signed-out visitor who signs in first still sends the extension's state back", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("laterstate");
  const addresses = await watchRequestedAddresses(page);

  await page.goto(`/editor/connect?state=${STATE}`);
  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(learner.email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));

  await page.getByRole("button", { name: "Connect VS Code" }).click();

  await expect.poll(() => editorLink(addresses, "vscode")).not.toBeNull();
  const link = editorLink(addresses, "vscode")!;
  expect(link.searchParams.get("state")).toBe(STATE);
  expect(link.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
});

test("the signed-out page tells the learner to sign in again from their editor", async ({
  page,
}) => {
  await page.goto("/editor/signed-out?embed=editor");
  await expect(
    page.getByText("sign in again from the VeoLMS panel in your editor."),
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
      page.getByRole("heading", { name: "This page cannot open here" }),
    ).toBeVisible();
    expect(new URL(page.url()).origin).toBe(WEB_URL);
  });
}
