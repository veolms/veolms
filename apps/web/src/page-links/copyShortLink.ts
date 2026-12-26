import { copyTextToClipboard } from "../lib/clipboard";
import { pageLinksService } from "../services/page-links";

/**
 * Makes the short link to `path` and puts it on the clipboard. Call it
 * straight from the press: Safari refuses a write that begins after waiting for
 * the server, so the write begins at once with the link still to come.
 */
export async function copyShortLink(
  path: string,
): Promise<"copied" | "not-made" | "not-copied"> {
  const link = pageLinksService
    .create(path)
    .then(({ code }) => `${window.location.origin}/s/${code}`);
  let written = false;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": link.then(
          (url) => new Blob([url], { type: "text/plain" }),
        ),
      }),
    ]);
    written = true;
  } catch {
    // No such clipboard here, or it refused: the plain way below.
  }
  let url: string;
  try {
    url = await link;
  } catch {
    return "not-made";
  }
  return written || (await copyTextToClipboard(url)) ? "copied" : "not-copied";
}
