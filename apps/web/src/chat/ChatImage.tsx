import { ImageBrokenIcon as ImageBroken } from "@phosphor-icons/react/ImageBroken";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ImgHTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "../lib/utils";
import { whenNear } from "../lib/whenNear";
import { chatService } from "../services/chat";
import { chatFileIdIn } from "./chatMediaSource";
import { useChatPhotoSource } from "./useChatMediaSource";

/** A copy of `url` the browser has not cached (a fresh signed link). */
function fresh(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}r=${Date.now()}`;
}

/** This page's own copies it has drawn already: shown again at once. */
const drawn = new Set<string>();

/** A picture of nothing in the photo's shape, to hold its place. */
function blank(width: number, height: number): string {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
  )}`;
}

/**
 * The last of the addresses asked for that the browser could draw: each one
 * is loaded off screen first, so the screen goes from one picture to the
 * next with no gap and never shows a broken one.
 */
function useDrawable(
  address: string | undefined,
  /** The upload asked for, when the address names one. */
  file: string | null,
  lazy: boolean,
  element: RefObject<Element | null>,
  onFail: () => void,
): string | undefined {
  const [loaded, setLoaded] = useState<{
    url: string;
    file: string | null;
  }>();
  // Another upload's picture is never left standing in for this one (the
  // composer's reply quote changes what it quotes).
  const other = loaded?.file && file && loaded.file !== file;
  const ready = address !== undefined && drawn.has(address);
  // Remembered too, to stand in while the next address loads.
  if (ready && loaded?.url !== address) setLoaded({ url: address, file });
  const shown = ready ? address : other ? undefined : loaded?.url;
  const failed = useRef(onFail);
  useEffect(() => {
    failed.current = onFail;
  });
  useEffect(() => {
    if (!address || drawn.has(address)) return;
    let cancelled = false;
    const load = () => {
      const probe = new Image();
      probe.onload = () => {
        void probe
          .decode()
          .catch(() => undefined)
          .then(() => {
            if (cancelled) return;
            if (address.startsWith("blob:")) drawn.add(address);
            setLoaded({ url: address, file });
          });
      };
      probe.onerror = () => {
        if (!cancelled) failed.current();
      };
      probe.src = address;
    };
    // The browser's `loading="lazy"` does not reach a picture off screen.
    const target =
      lazy && !address.startsWith("blob:") ? element.current : null;
    const stopWaiting = target ? whenNear(target, load) : (load(), null);
    return () => {
      cancelled = true;
      stopWaiting?.();
    };
  }, [address, file, lazy, element]);
  return shown;
}

/**
 * Photos that could not be loaded, for every place that shows one: the list,
 * the viewer and its strip share the verdict and the "Try again".
 */
const failed = new Set<string>();
const watchers = new Map<string, Set<() => void>>();
const photoKey = (src: string) => chatFileIdIn(src) ?? src;

function setFailed(key: string, value: boolean) {
  if (value) failed.add(key);
  else failed.delete(key);
  watchers.get(key)?.forEach((notify) => notify());
}

/** Whether every way of loading this photo has failed. */
export function useChatPhotoFailed(src: string): boolean {
  const key = photoKey(src);
  const subscribe = useCallback(
    (notify: () => void) => {
      const mine = watchers.get(key) ?? new Set();
      watchers.set(key, mine.add(notify));
      return () => {
        mine.delete(notify);
        if (mine.size > 0) return;
        // Off the screen everywhere: tried afresh the next time it shows.
        watchers.delete(key);
        failed.delete(key);
      };
    },
    [key],
  );
  return useSyncExternalStore(
    subscribe,
    () => failed.has(key),
    () => false,
  );
}

/** Loads a photo that failed once more, everywhere it is shown. */
export function retryChatPhoto(src: string): void {
  setFailed(photoKey(src), false);
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    for (const key of [...failed]) setFailed(key, false);
  });
}

type PhotoProps = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "width" | "height" | "onError"
> & {
  src: string;
  width?: number | null;
  height?: number | null;
  /** Added while the photo's place is held. */
  holdingClassName?: string;
};

/**
 * The address of a photo that will never load: its message didn't send and
 * this browser can no longer read the file.
 */
export const LOST_PHOTO = "blob:gone";

/** A chat photo, or, once it can't be loaded, what stands for it. */
export function ChatImage({
  failure,
  ...props
}: PhotoProps & {
  /** Shown when it can't be loaded (the default: a broken-picture icon). */
  failure?: ReactNode;
}) {
  const failed = useChatPhotoFailed(props.src);
  const lost = props.src === LOST_PHOTO;
  // While failed the photo is gone, so a retry starts it from the beginning.
  if (!failed && !lost) return <Photo {...props} />;
  return (
    failure ?? (
      <span
        role="img"
        aria-label={props.alt || "Photo couldn’t load"}
        data-photo-state="failed"
        className="flex size-full items-center justify-center text-(--muted)"
      >
        <ImageBroken size={24} aria-hidden="true" />
      </span>
    )
  );
}

/**
 * A chat photo, from this device when it was opened before (kept by
 * chat/chatMediaSource.ts), otherwise downloaded once and kept. When the
 * device's copy can't be used it loads the usual way, and once more with a
 * fresh link when that fails: a link the browser kept from earlier can
 * have expired, or the file was still arriving at storage.
 *
 * Until there is a picture that can be drawn, its place is held in the
 * photo's shape (`width` and `height`, where the caller needs that shape).
 */
function Photo({
  src,
  loading,
  decoding,
  width,
  height,
  className,
  holdingClassName,
  ...props
}: PhotoProps) {
  const element = useRef<HTMLImageElement>(null);
  const lazy = loading === "lazy";
  const media = useChatPhotoSource(src, lazy, element);
  // The address that was retried (once per address) and the fresh copy.
  const [retry, setRetry] = useState<{ for: string; url: string | null }>({
    for: "",
    url: null,
  });
  const retried = retry.for === src;
  const target = media.local
    ? media.src
    : retried && retry.url
      ? retry.url
      : media.src;
  // "blob:pending" stands for a file of which this browser has no copy.
  const address = target === "blob:pending" ? undefined : target || undefined;

  const fail = () => {
    if (media.local) {
      media.fallBack();
      return;
    }
    // A CDN link that stopped working: through the API (a fresh link).
    const fallback = retried ? null : chatService.fileFallbackUrl(src);
    if (fallback) {
      setRetry({ for: src, url: fallback });
      return;
    }
    if (!retried && !src.startsWith("blob:")) {
      setRetry({ for: src, url: null });
      setTimeout(() => setRetry({ for: src, url: fresh(src) }), 600);
      return;
    }
    setFailed(photoKey(src), true);
  };
  const shown = useDrawable(address, chatFileIdIn(src), lazy, element, fail);

  return (
    <img
      {...props}
      ref={element}
      src={shown ?? blank(width || 240, height || 240)}
      // Its own copy, drawn before: no empty frame while it is drawn again.
      decoding={shown?.startsWith("blob:") ? "sync" : decoding}
      aria-busy={shown ? undefined : true}
      data-photo-state={shown ? undefined : "loading"}
      className={cn(
        className,
        !shown && [
          "animate-pulse bg-[color-mix(in_srgb,var(--text)_9%,transparent)] motion-reduce:animate-none",
          holdingClassName,
        ],
      )}
      // A copy that was drawn and then let go (its address is dead).
      onError={() => {
        if (!shown) return;
        drawn.delete(shown);
        fail();
      }}
    />
  );
}
