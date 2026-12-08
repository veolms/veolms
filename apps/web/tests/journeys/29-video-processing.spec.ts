/**
 * Platform → Video processing, Transcoding profiles and Media workers: what
 * an administrator chooses and what stays saved. The encoding itself needs
 * a worker and FFmpeg, which the browser tests do not run (they have no
 * file storage); the worker's own tests cover it.
 */
import { expect, test } from "./support/test";

test("the administrator picks the Slides / PPT video site profile and finds it saved on reopening", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/video");
  await expect(
    page.getByRole("heading", { name: "Video processing", exact: true }),
  ).toBeVisible();

  const siteProfile = page.getByRole("button", { name: /^Site profile:/u });
  await expect(siteProfile).not.toContainText("Slides / PPT video");
  const save = page.getByRole("button", { name: "Save video processing" });
  await expect(save).toBeDisabled();

  await siteProfile.click();
  await page.getByRole("option", { name: /Slides \/ PPT video/u }).click();
  await expect(siteProfile).toContainText("Slides / PPT video");
  await save.click();
  await expect(
    page.getByText("Video processing settings saved."),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: /^Site profile:/u }),
  ).toContainText("Slides / PPT video");

  // The profile list marks it as the one every new video uses.
  await page.goto("/platform/transcoding");
  const row = page.getByRole("row", { name: /Slides \/ PPT video/u });
  await expect(row.getByText("Site profile")).toBeVisible();
});

test("the administrator duplicates Camera as an Advanced profile, changes a quality and sees it in the list", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/transcoding");
  await expect(
    page.getByRole("heading", { name: "Transcoding profiles", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "More actions for Camera" }).click();
  await page.getByRole("menuitem", { name: "Duplicate as Advanced" }).click();
  const dialog = page.getByRole("dialog", { name: "Duplicate as Advanced" });
  await dialog
    .getByRole("textbox", { name: "Name" })
    .fill("Lectures, no 1080p");
  await dialog.getByRole("button", { name: "Create profile" }).click();

  // The new profile opens in its editor.
  await expect(
    page.getByRole("heading", { name: /Lectures, no 1080p/u }),
  ).toBeVisible();
  const save = page.getByRole("button", { name: "Save profile" });
  await expect(save).toBeDisabled();

  // A quality is ticked or unticked by its label, as a person clicks it.
  const quality = page.getByRole("checkbox", { name: "720p" });
  const wasChecked = await quality.isChecked();
  await page.getByText("720p", { exact: true }).first().click();
  await expect(quality).toBeChecked({ checked: !wasChecked });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText("Lectures, no 1080p saved.")).toBeVisible();

  await page.getByRole("button", { name: "All profiles" }).click();
  const row = page.getByRole("row", { name: /Lectures, no 1080p/u });
  await expect(row.getByText("Advanced", { exact: true })).toBeVisible();

  // Reopened from the list, the changed quality is still changed.
  await page.reload();
  await page.getByRole("button", { name: "Edit Lectures, no 1080p" }).click();
  await expect(page.getByRole("checkbox", { name: "720p" })).toBeChecked({
    checked: !wasChecked,
  });
});

test("with no media worker running, a waiting video makes the Media workers page warn and show the command to start one", async ({
  page,
  academy,
}) => {
  await academy.createCourse({
    status: "draft",
    lessons: [{ title: "Waiting video", video: "queued" }],
  });
  await academy.signInAsAdmin();
  await page.goto("/platform/workers");
  await expect(
    page.getByRole("heading", { name: "Media workers", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No media worker has started yet")).toBeVisible();
  const warning = page.getByRole("alert").filter({
    hasText: /jobs? (is|are) waiting and no worker is online/u,
  });
  await expect(warning).toBeVisible();
  await expect(
    warning.getByText(
      "pm2 start ecosystem.config.cjs --only veolms-media-worker",
    ),
  ).toBeVisible();
});
