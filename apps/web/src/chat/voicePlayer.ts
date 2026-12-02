/**
 * The one player every voice message in the chat plays through, as in
 * WhatsApp: one plays at a time, and when it ends the next voice message
 * can start by itself.
 *
 * One audio element, not one per message: Safari (iPhone, iPad, Mac) lets
 * a page start sound only from an element a tap has already started. With
 * an element per message, the next one had never been tapped, so it
 * refused to start when the one before it ended ("next audio auto play
 * nahi ho raha hai", 2 Dec 2026, an iPhone). The shared element is started
 * by the first tap, and every voice message after it plays in it.
 */

export interface VoicePlayerState {
  /** The voice message playing or paused in the player (its key). */
  owner: string | null;
  paused: boolean;
  /** Seconds played. */
  time: number;
  /** The file's own length when the browser knows it; else 0. */
  duration: number;
}

interface Owner {
  key: string;
  src: string;
  onEnded: () => void;
  /** The file did not load: answers another address to try, or null. */
  onError: () => string | null;
}

let audio: HTMLAudioElement | null = null;
let current: Owner | null = null;
const listeners = new Set<() => void>();
let state: VoicePlayerState = {
  owner: null,
  paused: true,
  time: 0,
  duration: 0,
};

function notify() {
  const element = audio;
  state = {
    owner: current?.key ?? null,
    paused: element ? element.paused : true,
    time: element?.currentTime ?? 0,
    duration:
      element && Number.isFinite(element.duration) && element.duration > 0
        ? element.duration
        : 0,
  };
  for (const listener of listeners) listener();
}

function player(): HTMLAudioElement {
  if (audio) return audio;
  const element = new Audio();
  element.preload = "auto";
  for (const name of [
    "play",
    "pause",
    "timeupdate",
    "durationchange",
    "loadedmetadata",
    "seeked",
  ]) {
    element.addEventListener(name, notify);
  }
  element.addEventListener("ended", () => {
    const ended = current;
    notify();
    ended?.onEnded();
  });
  element.addEventListener("error", () => {
    const failed = current;
    const next = failed?.onError() ?? null;
    if (failed && next && current === failed) {
      failed.src = next;
      element.src = next;
      void element.play().catch(() => notify());
    } else {
      notify();
    }
  });
  audio = element;
  return element;
}

export function subscribeVoicePlayer(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function voicePlayerState(): VoicePlayerState {
  return state;
}

/**
 * Plays a voice message from `from` seconds (or where it was, when it is
 * the one already in the player). Must first be called from a tap.
 */
export function playVoice(
  owner: Owner,
  options: { rate: number; from?: number },
): Promise<void> {
  const element = player();
  if (current?.key !== owner.key) {
    element.pause();
    current = { ...owner };
    element.src = owner.src;
    if (options.from) element.currentTime = options.from;
  } else {
    current = { ...owner, src: current.src };
    if (options.from !== undefined) element.currentTime = options.from;
  }
  // Both: some browsers reset playbackRate when the file loads.
  element.defaultPlaybackRate = options.rate;
  element.playbackRate = options.rate;
  notify();
  return element.play().catch(() => notify());
}

export function pauseVoice(key: string) {
  if (current?.key === key) audio?.pause();
}

/** Moves the voice message in the player to `seconds`. */
export function seekVoice(key: string, seconds: number) {
  if (current?.key !== key || !audio) return;
  audio.currentTime = seconds;
  notify();
}

export function setVoiceRate(rate: number) {
  if (!audio) return;
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

/** A voice message leaves the page: it stops if it was the one playing. */
export function releaseVoice(key: string) {
  if (current?.key !== key) return;
  audio?.pause();
  current = null;
  notify();
}
