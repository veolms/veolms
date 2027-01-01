/**
 * A local lab's page, /editor/lab-run?assignment=<id>, which the VS Code
 * extension frames. "Check my answer" asks the extension for the learner's
 * files (`editor:readLabFiles`), runs all the lab's tests with the online
 * runner and submits through the same path, so a pass counts as it does online.
 *
 * The extension is played by a fake bridge on the page that answers the
 * bridge protocol (version 1) the way the extension's bridge host does. The
 * lab is an ordinary function lab on a lesson of a free course.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { CONTROL_URL } from "./support/ports";
import { expect, test } from "./support/test";

type Academy = Parameters<Parameters<typeof test>[2]>[0]["academy"];

const WRONG = "function double(n) {\n  return 1;\n}\n";
const ANSWER = "function double(n) {\n  return n * 2;\n}\n";

async function setUpLab(academy: Academy, username: string) {
  const course = await academy.createCourse({ pricing: "free" });
  const learner = await academy.signedInLearner(username);
  await academy.giveCourse(learner, course);
  const response = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      title: "Double it",
      statement: "Write `double(n)`. It returns n times two.",
      starter: WRONG,
      answer: ANSWER,
      entry: { file: "index.js", name: "double" },
    }),
  });
  if (!response.ok) throw new Error(`Lab setup: ${await response.text()}`);
  return (await response.json()) as { assignmentId: string };
}

/** The extension's side of the bridge: init lists the capabilities, readLabFiles answers. */
async function installFakeBridge(page: Page, files: unknown) {
  await page.addInitScript((initial) => {
    const w = window as unknown as Record<string, unknown>;
    w["__labFiles"] = initial;
    const listeners = new Set<(event: { data: string }) => void>();
    const reply = (message: Record<string, unknown>) =>
      setTimeout(() => {
        for (const listener of listeners)
          listener({ data: JSON.stringify(message) });
      }, 0);
    w["NativeBridge"] = {
      postMessage(raw: string) {
        const message = JSON.parse(raw);
        if (message.type !== "request") return;
        const { id, operation, payload } = message;
        if (operation === "init") {
          reply({
            type: "reply",
            operation,
            id,
            status: "success",
            result: {
              protocolVersion: 1,
              bridgeVersion: "1",
              sessionId: payload?.sessionId ?? "fake-session",
              capabilities: [
                { path: "editor", kind: "namespace" },
                { path: "editor:readLabFiles", kind: "function" },
                { path: "editor:runLab", kind: "function" },
              ],
            },
          });
        } else if (operation === "invoke" && payload.path === "editor:runLab") {
          w["__runs"] = Number(w["__runs"] ?? 0) + 1;
          reply(
            w["__runFails"]
              ? {
                  type: "reply",
                  operation,
                  id,
                  status: "error",
                  error: { code: "FAILED", message: "No terminal" },
                }
              : { type: "reply", operation, id, status: "success" },
          );
        } else if (
          operation === "invoke" &&
          payload.path === "editor:readLabFiles" &&
          w["__readFails"]
        ) {
          reply({
            type: "reply",
            operation,
            id,
            status: "error",
            error: { code: "FAILED", message: w["__readFails"] },
          });
        } else if (
          operation === "invoke" &&
          payload.path === "editor:readLabFiles"
        ) {
          reply({
            type: "reply",
            operation,
            id,
            status: "success",
            result: {
              files: w["__labFiles"],
              ignoredEdits: w["__ignored"] ?? false,
            },
          });
        }
      },
      addEventListener(
        type: string,
        listener: (event: { data: string }) => void,
      ) {
        if (type === "message") listeners.add(listener);
      },
      removeEventListener(
        type: string,
        listener: (event: { data: string }) => void,
      ) {
        if (type === "message") listeners.delete(listener);
      },
    };
  }, files);
}

test("a learner checks a lab's answer on the editor's page, fixes it, and it is saved as solved", async ({
  page,
  academy,
}) => {
  // The lab's runner is built on first use by the dev server.
  test.setTimeout(300_000);
  const { assignmentId } = await setUpLab(academy, "labrun_solve");
  await installFakeBridge(page, [{ path: "index.js", content: WRONG }]);

  await page.goto(`/editor/lab-run?assignment=${assignmentId}`);
  // The editor's panel shows the lab's title above the page; the page shows the task.
  await expect(page.getByText("It returns n times two.")).toBeVisible({
    timeout: 60_000,
  });

  // The files on disk are wrong: Check my answer says so.
  const results = page.getByRole("region", { name: "Test results" });
  const check = page.getByRole("button", {
    name: "Check my answer",
    exact: true,
  });
  await expect(check).toBeEnabled({ timeout: 60_000 });
  await check.click();
  await expect(page.getByRole("heading", { name: "Wrong Answer" })).toBeVisible(
    { timeout: 60_000 },
  );
  await expect(results).toContainText("0 / 2 passed");

  // The learner fixes the file in the editor; the page reads it again.
  await page.evaluate((content) => {
    (window as unknown as Record<string, unknown>)["__labFiles"] = [
      { path: "index.js", content },
    ];
  }, ANSWER);
  await check.click();
  await expect(page.getByRole("heading", { name: "Accepted" })).toBeVisible({
    timeout: 60_000,
  });
  await expect(results).toContainText("2 / 2 passed");

  // The server recorded it, as online.
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `${API}/coding-assignments/${assignmentId}`,
      );
      const body = (await response.json()) as {
        data?: { state?: { passed?: boolean } };
      };
      return body.data?.state?.passed;
    })
    .toBe(true);
});

test("Run after a check that could not read the files keeps saying why", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { assignmentId } = await setUpLab(academy, "labrun_readfails");
  await installFakeBridge(page, [{ path: "index.js", content: WRONG }]);

  await page.goto(`/editor/lab-run?assignment=${assignmentId}`);
  const results = page.getByRole("region", { name: "Test results" });
  const check = page.getByRole("button", {
    name: "Check my answer",
    exact: true,
  });
  await expect(check).toBeEnabled({ timeout: 60_000 });
  await check.click();
  await expect(page.getByRole("heading", { name: "Wrong Answer" })).toBeVisible(
    { timeout: 60_000 },
  );

  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>)["__readFails"] =
      "The lab folder is gone";
  });
  await check.click();
  await expect(results).toContainText("The lab folder is gone");

  // Run only opens the terminal: nothing is being sent.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Record<string, unknown>)["__runs"],
      ),
    )
    .toBe(1);
  await expect(results).toContainText("The lab folder is gone");
  await expect(results).not.toContainText("Sending your result…");
});

test("a failed Run leaves the check's result, and only a refusal closes the lab", async ({
  page,
  context,
  academy,
}) => {
  test.setTimeout(300_000);
  const { assignmentId } = await setUpLab(academy, "labrun_runfails");
  await installFakeBridge(page, [{ path: "index.js", content: WRONG }]);

  await page.goto(`/editor/lab-run?assignment=${assignmentId}`);
  const check = page.getByRole("button", {
    name: "Check my answer",
    exact: true,
  });
  const verdict = page.getByRole("heading", { name: "Wrong Answer" });
  await expect(check).toBeEnabled({ timeout: 60_000 });
  await check.click();
  await expect(verdict).toBeVisible({ timeout: 60_000 });

  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>)["__runFails"] = true;
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByText("The lab could not be run. Try again."),
  ).toBeVisible();
  await expect(verdict).toBeVisible();

  // The lab is read again when the connection comes back after a while (its
  // copy is good for a minute).
  const lab = new RegExp(`/coding-assignments/${assignmentId}(?:\\?|$)`, "u");
  let reads = 0;
  let answer: "lost" | "refused" = "lost";
  await page.route(lab, (route) => {
    reads += 1;
    return answer === "lost"
      ? route.abort("failed")
      : route.fulfill({
          status: 403,
          json: {
            success: false,
            error: { code: "FORBIDDEN", message: "You left this course." },
          },
        });
  });
  const reconnect = async () => {
    const before = reads;
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 10 * 60_000;
    });
    await context.setOffline(true);
    await context.setOffline(false);
    await expect.poll(() => reads).toBeGreaterThan(before);
  };
  await reconnect();
  // Asked three times before it is given up.
  await expect.poll(() => reads, { timeout: 20_000 }).toBe(3);
  await expect(verdict).toBeVisible();

  answer = "refused";
  await reconnect();
  await expect(
    page.getByRole("heading", { name: "This lab did not open" }),
  ).toBeVisible();
});

test("edits to read-only or extra files are reported in one line", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { assignmentId } = await setUpLab(academy, "labrun_ignored");
  await installFakeBridge(page, [{ path: "index.js", content: ANSWER }]);

  await page.goto(`/editor/lab-run?assignment=${assignmentId}`);
  const check = page.getByRole("button", {
    name: "Check my answer",
    exact: true,
  });
  await expect(check).toBeEnabled({ timeout: 60_000 });
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>)["__ignored"] = true;
  });
  await check.click();
  await expect(
    page.getByText(
      "Changes to read-only or extra files are not used by the tests.",
    ),
  ).toBeVisible({ timeout: 60_000 });
});

test("outside the editor the page says where to open it", async ({
  page,
  academy,
}) => {
  const { assignmentId } = await setUpLab(academy, "labrun_outside");

  await page.goto(`/editor/lab-run?assignment=${assignmentId}`);
  await expect(
    page.getByText(/Open this page from the .* view in your editor\./u),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page.getByRole("button", { name: "Check my answer" }),
  ).toHaveCount(0);
});
