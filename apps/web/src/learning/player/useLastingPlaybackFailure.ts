import { useCallback, useState } from "react";
import {
  networkFailureKind,
  type VideoPlayerEvent,
} from "@veolms/video-player";

/**
 * Whether the lesson's video failed for good (missing, broken), so the
 * phone's media controls should not name it. A failure that passes, as a
 * lost connection does, does not count: the player tries it again by itself.
 *
 * Give `noteEvent` every player event; a video that loads or plays after all
 * takes the failure back.
 */
export function useLastingPlaybackFailure(mediaKey: string) {
  const [failedMediaKey, setFailedMediaKey] = useState<string | null>(null);
  const noteEvent = useCallback(
    (event: VideoPlayerEvent) => {
      if (event.type === "error") {
        const { error } = event.detail;
        if (error.fatal && networkFailureKind(error) !== "transient") {
          setFailedMediaKey(mediaKey);
        }
      } else if (event.type === "loaded" || event.type === "playing") {
        setFailedMediaKey(null);
      }
    },
    [mediaKey],
  );
  return { failed: failedMediaKey === mediaKey, noteEvent };
}
