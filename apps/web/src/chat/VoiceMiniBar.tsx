import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useState } from "react";

import { chatIconButton } from "./ChatControls";
import { clearActiveVoice, useActiveVoice } from "./voicePlayback";

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * WhatsApp's bar over the chat while a voice message plays and its own
 * message is out of sight: play or pause, the time, and ✕ to stop it.
 * Without it a voice message scrolled away kept playing with nothing to
 * stop it by.
 */
export function VoiceMiniBar() {
  const voice = useActiveVoice();
  const audio = voice?.audio;
  const [paused, setPaused] = useState(false);
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (!audio) return undefined;
    const sync = () => {
      setPaused(audio.paused);
      setTime(audio.currentTime);
    };
    sync();
    audio.addEventListener("play", sync);
    audio.addEventListener("pause", sync);
    audio.addEventListener("timeupdate", sync);
    const stop = () => clearActiveVoice(audio);
    audio.addEventListener("ended", stop);
    return () => {
      audio.removeEventListener("play", sync);
      audio.removeEventListener("pause", sync);
      audio.removeEventListener("timeupdate", sync);
      audio.removeEventListener("ended", stop);
    };
  }, [audio]);

  if (!voice || !audio || voice.visible) return null;
  const length =
    Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : voice.fallbackSeconds;
  return (
    <div
      role="region"
      aria-label="Voice message playing"
      className="z-10 flex h-12 shrink-0 items-center gap-1 border-b border-solid border-(--chat-line) bg-(--chat-panel) px-2 @[720px]/chat:px-4"
    >
      <button
        type="button"
        className={chatIconButton}
        aria-label={paused ? "Play voice message" : "Pause voice message"}
        onClick={() => (audio.paused ? void audio.play() : audio.pause())}
      >
        {paused ? (
          <Play size={22} weight="fill" />
        ) : (
          <Pause size={22} weight="fill" />
        )}
      </button>
      <span className="min-w-0 flex-1 truncate text-[0.9rem] text-(--text)">
        Voice message
        <span className="pl-2 text-(--muted) tabular-nums">
          {clock(time)}
          {length ? ` / ${clock(length)}` : ""}
        </span>
      </span>
      <button
        type="button"
        className={chatIconButton}
        aria-label="Stop voice message"
        onClick={() => clearActiveVoice(audio)}
      >
        <X size={22} />
      </button>
    </div>
  );
}
