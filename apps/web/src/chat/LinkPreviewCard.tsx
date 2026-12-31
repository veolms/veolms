import { useEffect, useState } from "react";

import api, { getApiError } from "../lib/api-client";
import { isFinalRefusal } from "../lib/api-error";

export interface ChatLinkPreview {
  url: string;
  siteName: string | null;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
}

const URL_PATTERN = /https?:\/\/[^\s<]+[^\s<.,:;"')\]!?]/iu;
const FENCED_CODE_PATTERN = /```[\s\S]*?```/g;

const clientCache = new Map<string, ChatLinkPreview | null>();
const inflight = new Map<string, Promise<ChatLinkPreview | null>>();

export function extractFirstPreviewUrl(text: string): string | null {
  if (!text) return null;
  const withoutCode = text.replace(FENCED_CODE_PATTERN, " ");
  const match = withoutCode.match(URL_PATTERN);
  if (!match?.[0]) return null;
  try {
    const parsed = new URL(match[0]);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    // A name or password in a link stays out of the request's address.
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function fetchPreview(url: string): Promise<ChatLinkPreview | null> {
  const existing = inflight.get(url);
  if (existing) return existing;
  const request = api
    .get<{ preview: ChatLinkPreview | null }>(
      `/chat/link-preview?url=${encodeURIComponent(url)}`,
    )
    .then((data) => {
      const value = data?.preview ?? null;
      clientCache.set(url, value);
      return value;
    })
    .catch((error: unknown) => {
      // "Too many requests" or no connection passes: the next card asks again.
      if (isFinalRefusal(getApiError(error).status)) clientCache.set(url, null);
      return null;
    })
    .finally(() => {
      inflight.delete(url);
    });
  inflight.set(url, request);
  return request;
}

/**
 * WhatsApp-style link preview card shown inside chat message bubbles for the
 * first HTTP(S) link in the message text (Task #78).
 */
export function LinkPreviewCard({ text }: { text: string }) {
  const url = extractFirstPreviewUrl(text);
  // With the link it was read for: an edited message does not show the old
  // link’s card over the new one.
  const [read, setRead] = useState<{
    url: string;
    preview: ChatLinkPreview | null;
  } | null>(null);
  const preview = !url
    ? null
    : read?.url === url
      ? read.preview
      : (clientCache.get(url) ?? null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
    if (!url || clientCache.has(url)) return;
    let cancelled = false;
    void fetchPreview(url).then((next) => {
      if (!cancelled) setRead({ url, preview: next });
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (
    !preview ||
    (!preview.title && !preview.description && !preview.imageUrl)
  ) {
    return null;
  }

  let hostLabel = preview.siteName;
  if (!hostLabel) {
    try {
      hostLabel = new URL(preview.url).hostname.replace(/^www\./i, "");
    } catch {
      hostLabel = preview.url;
    }
  }

  return (
    <a
      href={url ?? preview.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => event.stopPropagation()}
      className="mb-1.5 block max-w-[320px] overflow-hidden rounded-lg border border-solid border-(--chat-line) bg-[color-mix(in_srgb,var(--text)_5%,transparent)] no-underline transition-colors hover:bg-[color-mix(in_srgb,var(--text)_9%,transparent)]"
    >
      {preview.imageUrl && !imageFailed ? (
        <div className="aspect-[1.91/1] w-full overflow-hidden bg-[color-mix(in_srgb,var(--text)_8%,transparent)]">
          <img
            src={preview.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-0.5 px-2.5 py-2 text-left">
        {preview.title ? (
          <span className="line-clamp-2 text-[0.82rem] leading-snug font-semibold text-(--text)">
            {preview.title}
          </span>
        ) : null}
        {preview.description ? (
          <span className="line-clamp-2 text-[0.74rem] leading-snug text-(--muted)">
            {preview.description}
          </span>
        ) : null}
        <span className="mt-0.5 truncate text-[0.68rem] text-(--muted) opacity-85">
          {hostLabel}
        </span>
      </div>
    </a>
  );
}
