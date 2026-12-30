import { useCallback, useEffect, useRef, useState } from "react";

import { chatService } from "../../services/chat";
import { takeVoicePlayback } from "../VoiceMessage";

/** Plays one sound where it stands; another one that plays stops. */
export function useSoundPlayback(src: string) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playedMs, setPlayedMs] = useState(0);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      audioRef.current = null;
    },
    [src],
  );

  const toggle = useCallback(() => {
    let audio = audioRef.current;
    if (!audio) {
      const made = new Audio(src);
      audio = made;
      audioRef.current = made;
      made.onplay = () => setPlaying(true);
      made.onpause = () => setPlaying(false);
      made.ontimeupdate = () => setPlayedMs(made.currentTime * 1000);
      made.onended = () => {
        setPlaying(false);
        setPlayedMs(0);
      };
      made.onerror = () => {
        setPlaying(false);
        // A link of the file store that stopped working: through the API.
        const other = chatService.fileFallbackUrl(made.src);
        if (!other) return;
        made.src = other;
        void made.play().catch(() => {});
      };
    }
    if (!audio.paused) {
      audio.pause();
      return;
    }
    takeVoicePlayback(audio);
    void audio.play().catch(() => setPlaying(false));
  }, [src]);

  return { playing, playedMs, toggle };
}
