/**
 * Platform → Media processing (Video processing, Transcoding profiles and
 * Media workers, one after another): what an administrator chooses and
 * what stays saved. The encoding itself needs
 * a worker and FFmpeg, which the browser tests do not run (they have no
 * file storage); the worker's own tests cover it.
 */
import { expect, openLesson, openSecondBrowser, test } from "./support/test";

test("the administrator picks the Slides / PPT video site profile and Opus for audio, and finds them saved on reopening", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform");
  await page
    .getByRole("tab", { name: "Media processing", exact: true })
    .click();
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
  const opus = page.getByRole("radio", { name: /^Opus/u });
  await expect(opus).not.toBeChecked();
  await page.getByText("Opus", { exact: true }).click();
  await expect(opus).toBeChecked();
  await save.click();
  await expect(
    page.getByText("Video processing settings saved."),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: /^Site profile:/u }),
  ).toContainText("Slides / PPT video");
  await expect(page.getByRole("radio", { name: /^Opus/u })).toBeChecked();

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
  await page.goto("/platform");
  await page
    .getByRole("tab", { name: "Media processing", exact: true })
    .click();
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
  // A link to the workers opens Media processing.
  await page.goto("/platform/workers");
  await expect(
    page.getByRole("tab", { name: "Media processing", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("heading", { name: "Media workers", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No media worker has started yet")).toBeVisible();
  const warning = page.getByRole("alert").filter({
    hasText: /jobs? (is|are) waiting and no worker is online/u,
  });
  await expect(warning).toBeVisible();
  await expect(
    warning.getByText("pm2 start media-worker.config.cjs"),
  ).toBeVisible();
});

test("a learner opens an audio lesson the media worker has finished and it plays from the worker's HLS", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    pricing: "free",
    lessons: [{ title: "Listen first", preview: true, video: "none" }],
  });
  const { mediaId } = await academy.makeAudioLesson(course, 1);
  await academy.signedInLearner("listener");

  // The lesson page asks for the audio's link, and the answer carries the
  // worker's HLS next to the original file.
  const mediaLink = page.waitForResponse((response) =>
    /\/lessons\/[^/]+\/media-link/u.test(new URL(response.url()).pathname),
  );
  await openLesson(page, course, 1);
  const link = (await (await mediaLink).json()) as {
    data?: { hls?: { manifestUrl: string; segmentToken?: string } };
  };
  expect(link.data?.hls?.manifestUrl).toContain(`/videos/${mediaId}/`);

  // It plays, as a person hears it: the player's Play button, then time
  // moving on, with no error.
  await expect(
    page.getByRole("region", { name: /^Lesson audio player/u }),
  ).toBeVisible({ timeout: 60_000 });
  const playOrPause = page.getByRole("button", { name: /^(Play|Pause)$/u });
  await expect(playOrPause).toBeVisible();
  if (
    (await page.getByRole("button", { name: "Pause", exact: true }).count()) ===
    0
  ) {
    await playOrPause.click();
  }
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const media = [...document.querySelectorAll("video, audio")].find(
            (element): element is HTMLMediaElement =>
              element instanceof HTMLMediaElement && element.currentSrc !== "",
          );
          if (!media) return "no media on the page";
          if (media.error) return `failed (error ${media.error.code})`;
          if (media.paused) return "paused";
          return media.currentTime > 1 ? "playing" : "starting";
        }),
      { timeout: 25_000 },
    )
    .toBe("playing");

  // What it played was the worker's output, fetched with its token.
  const files = await academy.cdnFilesRequested(mediaId);
  expect(
    files.some((entry) => entry.file.endsWith(".m4s") && entry.status === 200),
  ).toBe(true);
});

test("an administrator's save keeps what another administrator changed while the page was open", async ({
  page,
  academy,
  browser,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/video");
  const loudness = page.getByRole("switch", {
    name: "Even out the loudness of audio lessons",
  });
  await expect(loudness).toBeVisible();
  const wasOn = await loudness.isChecked();

  // A second administrator changes when learners can play, and saves.
  const other = await openSecondBrowser(browser, await academy.adminSession());
  await other.page.goto("/platform/video");
  const early = other.page.getByRole("radio", {
    name: /^First quality ready/u,
  });
  await other.page.getByText("First quality ready", { exact: true }).click();
  await expect(early).toBeChecked();
  await other.page
    .getByRole("button", { name: "Save video processing" })
    .click();
  await expect(
    other.page.getByText("Video processing settings saved."),
  ).toBeVisible();
  await other.context.close();

  // The first one, whose page was opened before that, changes something else.
  await loudness.click();
  await page.getByRole("button", { name: "Save video processing" }).click();
  await expect(
    page.getByText("Video processing settings saved."),
  ).toBeVisible();

  await page.reload();
  await expect(loudness).toBeChecked({ checked: !wasOn });
  await expect(
    page.getByRole("radio", { name: /^First quality ready/u }),
  ).toBeChecked();
});
