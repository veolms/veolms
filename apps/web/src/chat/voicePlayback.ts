import { useSyncExternalStore } from "react";

/**
 * The voice message that is playing, for the bar that WhatsApp shows over a
 * chat once that message has scrolled out of sight (see `VoiceMiniBar`).
 * Only one plays at a time, so one is kept.
 */
interface ActiveVoice {
  audio: HTMLAudioElement;
  /** The message's own box is on the screen: no bar needed. */
  visible: boolean;
  /** Its length when the file does not say (a WebM recording). */
  fallbackSeconds: number;
  /** Where its message is, so the bar can take you back to it. */
  where: { roomId: string; seq: number } | null;
}

let active: ActiveVoice | null = null;
const listeners = new Set<() => void>();

function set(next: ActiveVoice | null) {
  active = next;
  for (const listener of listeners) listener();
}

export function setActiveVoice(
  audio: HTMLAudioElement,
  fallbackSeconds = 0,
  where: ActiveVoice["where"] = null,
) {
  set({ audio, visible: true, fallbackSeconds, where });
}

export function setActiveVoiceVisible(
  audio: HTMLAudioElement,
  visible: boolean,
) {
  if (active?.audio === audio && active.visible !== visible) {
    set({ ...active, visible });
  }
}

/** A message played while still on its way has its number only once sent. */
export function setActiveVoiceWhere(
  audio: HTMLAudioElement,
  where: NonNullable<ActiveVoice["where"]>,
) {
  if (active?.audio === audio && !active.where) set({ ...active, where });
}

/** Stops the bar; pauses the voice message too unless `keepPlaying`. */
export function clearActiveVoice(audio?: HTMLAudioElement) {
  if (!active || (audio && active.audio !== audio)) return;
  active.audio.pause();
  set(null);
}

export function useActiveVoice(): ActiveVoice | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => active,
    () => null,
  );
}
