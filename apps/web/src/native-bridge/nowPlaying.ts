import { useNativeBridge } from "@veolms/react-webview-bridge";
import { useEffect, useState } from "react";

import { nativeBridge } from "./nativeBridge";

/** What the phone's media controls say about the lesson that is playing. */
export interface NowPlaying {
  title: string;
  subtitle?: string;
  /** The picture's address; relative ones are made absolute. */
  artworkUrl?: string;
}

/** Where the media controls take their words and picture from. */
interface NowPlayingTarget {
  set: (info: NowPlaying) => void;
  clear: () => void;
}

const logFailure = (error: unknown) => {
  console.warn("[NativeBridge] media.setNowPlaying() failed:", error);
};

/** The native app, when it has the `media` bridge. */
const appTarget: NowPlayingTarget = {
  set: (info) => {
    void nativeBridge.media.setNowPlaying(info).catch(logFailure);
  },
  clear: () => {
    void nativeBridge.media.setNowPlaying(null).catch(logFailure);
  },
};

let pageMetadata: MediaMetadata | null = null;

/** The page's own media session: a browser, or an app without the bridge. */
const pageTarget: NowPlayingTarget = {
  set: ({ title, subtitle, artworkUrl }) => {
    if (
      !("mediaSession" in navigator) ||
      typeof MediaMetadata === "undefined"
    ) {
      return;
    }
    pageMetadata = new MediaMetadata({
      title,
      artist: subtitle ?? "",
      artwork: artworkUrl ? [{ src: artworkUrl }] : [],
    });
    navigator.mediaSession.metadata = pageMetadata;
  },
  clear: () => {
    // Something else on the page may have taken the session since.
    if (pageMetadata && navigator.mediaSession.metadata === pageMetadata) {
      navigator.mediaSession.metadata = null;
    }
    pageMetadata = null;
  },
};

// The player whose lesson is shown. A player that closes after another has
// taken over must not clear the other's.
let shown: { owner: object; target: NowPlayingTarget } | null = null;
let closing: ReturnType<typeof setTimeout> | undefined;
/** The player whose lesson is still being fetched. */
let waitingOwner: object | null = null;

function show(owner: object, target: NowPlayingTarget, info: NowPlaying) {
  clearTimeout(closing);
  if (shown && shown.target !== target) shown.target.clear();
  shown = { owner, target };
  target.set(info);
}

function clear(owner: object) {
  if (shown?.owner !== owner) return;
  shown.target.clear();
  shown = null;
}

/**
 * For a player that closes. It waits a moment, so that a player taking over
 * (the lesson page's, from a mini player) keeps the controls from being
 * cleared, and hidden by the app, in between. One still waiting for its
 * lesson is given what is shown, to replace or clear once it knows.
 */
function clearUnlessTakenOver(owner: object) {
  if (shown?.owner !== owner) return;
  clearTimeout(closing);
  closing = setTimeout(() => {
    if (shown?.owner !== owner) return;
    if (waitingOwner) shown.owner = waitingOwner;
    else clear(owner);
  }, 0);
}

function absoluteUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return undefined;
  }
}

/**
 * Names the playing lesson in the phone's media controls (lock screen,
 * notifications), with its picture: through the native app's `media` bridge
 * where it has one, else through the page's media session.
 *
 * `null` clears it (nothing here plays). `undefined` leaves what is shown
 * as it is: between two lessons, so the picture does not flash away. It is
 * cleared when the player using this closes, not when the lesson page does:
 * the mini player plays on without that page.
 *
 * Without a picture the app shows its own icon.
 */
export function useNowPlaying(info: NowPlaying | null | undefined): void {
  const { bridge } = useNativeBridge();
  const target = bridge?.$has("media:setNowPlaying") ? appTarget : pageTarget;
  const [owner] = useState(() => ({}));

  const waiting = info === undefined;
  const title = info?.title;
  const subtitle = info?.subtitle;
  const artworkUrl = info?.artworkUrl;
  useEffect(() => {
    if (waiting) {
      waitingOwner = owner;
      return () => {
        if (waitingOwner === owner) waitingOwner = null;
      };
    }
    if (!title) {
      clear(owner);
      return;
    }
    show(owner, target, {
      title,
      subtitle,
      artworkUrl: absoluteUrl(artworkUrl),
    });
  }, [artworkUrl, owner, subtitle, target, title, waiting]);

  useEffect(() => () => clearUnlessTakenOver(owner), [owner]);
}
