import type { NoteEmbedBlock } from "@veolms/contracts";

const VIDEO_ID = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * The player address of an embed that can play inside the note (YouTube,
 * Vimeo, Loom), built from the id in its address. Any other embed, or an
 * address this cannot read, is shown as a link instead (null).
 */
export function noteEmbedPlayerUrl(block: NoteEmbedBlock): string | null {
  let url: URL;
  try {
    url = new URL(block.url);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  switch (block.provider) {
    case "youtube": {
      const id =
        url.hostname === "youtu.be"
          ? parts[0]
          : parts[0] === "watch"
            ? url.searchParams.get("v")
            : parts[0] === "embed" ||
                parts[0] === "shorts" ||
                parts[0] === "live"
              ? parts[1]
              : null;
      return id && VIDEO_ID.test(id)
        ? `https://www.youtube-nocookie.com/embed/${id}`
        : null;
    }
    case "vimeo": {
      const id = parts.find((part) => /^\d{3,20}$/.test(part));
      return id ? `https://player.vimeo.com/video/${id}` : null;
    }
    case "loom": {
      const id = parts[0] === "share" || parts[0] === "embed" ? parts[1] : null;
      return id && VIDEO_ID.test(id)
        ? `https://www.loom.com/embed/${id}`
        : null;
    }
    default:
      return null;
  }
}

const PROVIDER_NAME: Record<NoteEmbedBlock["provider"], string> = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  loom: "Loom",
  codepen: "CodePen",
  codesandbox: "CodeSandbox",
  stackblitz: "StackBlitz",
  gist: "GitHub Gist",
  figma: "Figma",
};

export function noteEmbedProviderName(
  provider: NoteEmbedBlock["provider"],
): string {
  return PROVIDER_NAME[provider];
}

/** The host of an address, without `www.`, or the address itself. */
export function noteLinkHost(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value;
  }
}
