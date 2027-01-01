import { useNativeBridge } from "@veolms/react-webview-bridge";
import type { PlayerSystemVolume } from "@veolms/video-player";
import { useMemo } from "react";

import type { MediaVolume } from "./native-bridge-contracts";

const GET_VOLUME_CAPABILITY = "volume:getVolume";
const SET_VOLUME_CAPABILITY = "volume:setVolume";
/** Native → web: the media volume changed outside the page. */
const VOLUME_CHANGED_EVENT = "volumeChanged";

function levelOf(volume: MediaVolume | null | undefined): number | null {
  const level = volume?.level;
  return typeof level === "number" && Number.isFinite(level) ? level : null;
}

/**
 * The phone's media volume for the video player (its `systemVolume`), when
 * the native app has the `volume` bridge (Android, contract
 * `docs/MEDIA_VOLUME.md` in the app). `undefined` in a browser, in an app
 * without it (iOS today, older Android builds) and while the bridge
 * connects: the player then keeps the element's volume, as before.
 *
 * Levels are 0 to 1; the phone rounds them to its steps and answers with
 * the level it took. It never shows its own volume panel, and never sends
 * the page's own changes back as `volumeChanged`.
 */
export function useNativeMediaVolume(): PlayerSystemVolume | undefined {
  const { bridge } = useNativeBridge();
  const supported = Boolean(
    bridge?.$has(GET_VOLUME_CAPABILITY) && bridge.$has(SET_VOLUME_CAPABILITY),
  );

  return useMemo(() => {
    if (!bridge || !supported) return undefined;
    return {
      get: () => bridge.volume.getVolume().then(levelOf),
      set: (level: number) => bridge.volume.setVolume(level).then(levelOf),
      subscribe: (onChange: (level: number) => void) =>
        bridge.onEvent<MediaVolume | null>(VOLUME_CHANGED_EVENT, (volume) => {
          const level = levelOf(volume);
          if (level !== null) onChange(level);
        }),
    };
  }, [bridge, supported]);
}
