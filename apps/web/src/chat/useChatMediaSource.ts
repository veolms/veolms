import { useCallback, useEffect, useState, type RefObject } from "react";

import type { ChatMediaKind } from "../lib/chatMediaCache";
import { whenNear } from "../lib/whenNear";
import {
  chatPhotoIdOf,
  chatUploadIdOf,
  discardShown,
  openKept,
  openPhoto,
  peekShown,
  type MediaHandle,
} from "./chatMediaSource";

export interface ChatMediaSource {
  /**
   * What to show: this device's copy (`blob:`), or the network address.
   * Undefined while the device is still being asked (a few milliseconds).
   */
  src: string | undefined;
  /** Shown from this device (kept, or downloaded by the page just now). */
  local: boolean;
  /** Whether the device has answered. */
  settled: boolean;
  /** The chat upload, when `src` is one this device can keep. */
  uploadId: string | null;
  /** The device's copy could not be shown: forget it, use the network. */
  fallBack: () => void;
}

interface SourceState {
  /** The file (and whether the device was asked) this answer is for. */
  for: string;
  src: string | undefined;
  local: boolean;
  settled: boolean;
}

function useDeviceSource(
  src: string,
  kind: ChatMediaKind,
  open: (uploadId: string) => Promise<MediaHandle | null>,
  /** Shown when the device has no copy (`src` itself, or nothing). */
  withoutCopy: string | undefined,
  lazy = false,
  element?: RefObject<Element | null>,
): ChatMediaSource {
  const uploadId = kind === "image" ? chatPhotoIdOf(src) : chatUploadIdOf(src);
  // A photo's answer belongs to the upload, not to the address it came
  // with: a new link (the CDN's, a fresh token) does not ask again.
  const file = kind === "image" ? (uploadId ?? src) : src;
  const [broken, setBroken] = useState<string | null>(null);
  const useDevice = uploadId !== null && broken !== file;
  const answerFor = useDevice ? `device:${file}` : `network:${src}`;

  const initial = (): SourceState => {
    if (!useDevice) {
      return { for: answerFor, src: withoutCopy, local: false, settled: true };
    }
    // Already open in this page (the bubble, then the viewer): at once.
    const ready = peekShown(kind, uploadId);
    return ready
      ? { for: answerFor, src: ready, local: true, settled: true }
      : { for: answerFor, src: undefined, local: false, settled: false };
  };
  const [state, setState] = useState<SourceState>(initial);
  const current = state.for === answerFor ? state : initial();

  useEffect(() => {
    if (!useDevice) return;
    let cancelled = false;
    let handle: MediaHandle | null = null;
    const start = () => {
      void open(uploadId).then(
        (opened) => {
          if (cancelled) {
            opened?.release();
            return;
          }
          handle = opened;
          setState({
            for: answerFor,
            src: opened?.url ?? withoutCopy,
            local: opened !== null,
            settled: true,
          });
        },
        () => {
          if (!cancelled) {
            setState({
              for: answerFor,
              src: withoutCopy,
              local: false,
              settled: true,
            });
          }
        },
      );
    };
    const target = lazy ? element?.current : null;
    const stopWaiting = target ? whenNear(target, start) : (start(), null);
    return () => {
      cancelled = true;
      stopWaiting?.();
      handle?.release();
    };
    // `open` and `element` are stable for each kind of caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerFor, uploadId, useDevice, lazy]);

  const local = current.local;
  const fallBack = useCallback(() => {
    if (!uploadId || !local) return;
    discardShown(kind, uploadId);
    setBroken(file);
  }, [kind, local, file, uploadId]);

  // Without a copy, the address as it is now (it may have changed since).
  const now = current.settled && !current.local ? withoutCopy : current.src;
  return { ...current, src: now, uploadId, fallBack };
}

const openKeptVideo = (uploadId: string) => openKept("video", uploadId);
const openKeptStill = (uploadId: string) => openKept("poster", uploadId);

/** A chat photo: kept on this device, or downloaded once and kept. */
export function useChatPhotoSource(
  src: string,
  lazy: boolean,
  element: RefObject<Element | null>,
): ChatMediaSource {
  return useDeviceSource(src, "image", openPhoto, src, lazy, element);
}

/** A chat video: kept on this device, or the network (see `keepVideo`). */
export function useChatVideoSource(src: string): ChatMediaSource {
  return useDeviceSource(src, "video", openKeptVideo, src);
}

/** A kept video's still picture, for its bubble; `src` undefined if none. */
export function useChatVideoStill(src: string): ChatMediaSource {
  return useDeviceSource(src, "poster", openKeptStill, undefined);
}
