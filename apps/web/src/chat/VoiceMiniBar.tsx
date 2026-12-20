import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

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
export function VoiceMiniBar({
  roomId,
  onJumpTo,
}: {
  /** The chat this bar is over. */
  roomId: string;
  /** Bring a message of this chat into view. */
  onJumpTo: (seq: number) => void;
}) {
  const navigate = useNavigate();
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
  const where = voice.where;
  // Tapping the bar goes to the message that is playing, in this chat or its own.
  const goToMessage = where
    ? () =>
        where.roomId === roomId
          ? onJumpTo(where.seq)
          : void navigate(`/chat/${where.roomId}?seq=${where.seq}`)
    : undefined;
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
      <button
        type="button"
        disabled={!goToMessage}
        onClick={goToMessage}
        aria-label="Go to the voice message"
        className="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-[0.9rem] text-(--text) disabled:cursor-default"
      >
        Voice message
        <span className="pl-2 text-(--muted) tabular-nums">
          {clock(time)}
          {length ? ` / ${clock(length)}` : ""}
        </span>
      </button>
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
