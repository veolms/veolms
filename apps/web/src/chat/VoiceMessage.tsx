import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { useEffect, useRef, useState } from "react";
import {
  clearActiveVoice,
  setActiveVoice,
  setActiveVoiceVisible,
  setActiveVoiceWhere,
} from "./voicePlayback";

import { whenNear } from "../lib/whenNear";
import { cn } from "../lib/utils";
import { chatService } from "../services/chat";
import {
  setChatPrefs,
  useChatPrefs,
  VOICE_SPEEDS,
  type VoiceSpeed,
} from "../store/chatPrefs.store";
import { formatDuration } from "./chatFormat";
import { ReadMore, useFoldedText } from "./FoldedText";
import { resolveMediaLength } from "./chatMedia";
import {
  createSeekGesture,
  shouldSeekOnPointerUp,
  stepSeekGesture,
  type SeekGestureState,
} from "./voiceSeekGesture";

/** Bars drawn: the stored waveform is averaged down to fit the bubble. */
const BAR_COUNT = 36;

/** A stored waveform that says nothing: missing, or one flat line. */
function isBlankWaveform(waveform: readonly number[] | null): boolean {
  if (!waveform || waveform.length === 0) return true;
  return Math.max(...waveform) - Math.min(...waveform) < 2;
}

/** Waveforms worked out from files, for this visit (by address). */
const decodedWaveforms = new Map<string, Promise<number[] | null>>();

/**
 * A voice message's waveform from its audio: the loudest sample in each of
 * `BAR_COUNT` slices, 0–100. For messages sent without one (every voice
 * message recorded on an iPhone before 22 Nov 2026 has a flat line).
 */
function waveformFromFile(
  src: string,
  readBlob: () => Promise<Blob>,
): Promise<number[] | null> {
  let pending = decodedWaveforms.get(src);
  if (!pending) {
    pending = (async () => {
      try {
        const bytes = await (await readBlob()).arrayBuffer();
        const Offline =
          window.OfflineAudioContext ??
          (
            window as unknown as {
              webkitOfflineAudioContext?: typeof OfflineAudioContext;
            }
          ).webkitOfflineAudioContext;
        if (!Offline) return null;
        const audio = await new Offline(1, 44100, 44100).decodeAudioData(bytes);
        const samples = audio.getChannelData(0);
        const slice = Math.max(1, Math.floor(samples.length / BAR_COUNT));
        const peaks: number[] = [];
        for (let bar = 0; bar < BAR_COUNT; bar += 1) {
          let peak = 0;
          const end = Math.min(samples.length, (bar + 1) * slice);
          for (let i = bar * slice; i < end; i += 1) {
            peak = Math.max(peak, Math.abs(samples[i]!));
          }
          peaks.push(peak);
        }
        const top = Math.max(...peaks);
        if (top <= 0) return null;
        return peaks.map((peak) => Math.max(4, Math.round((peak / top) * 100)));
      } catch {
        return null;
      }
    })();
    decodedWaveforms.set(src, pending);
  }
  return pending;
}

export function fitBars(waveform: readonly number[] | null): number[] {
  if (!waveform || waveform.length === 0) {
    return Array.from({ length: BAR_COUNT }, () => 30);
  }
  if (waveform.length <= BAR_COUNT) return [...waveform];
  const step = waveform.length / BAR_COUNT;
  return Array.from({ length: BAR_COUNT }, (_, i) => {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    const slice = waveform.slice(from, to);
    return Math.max(...slice);
  });
}

/** Only one voice message plays at a time, as in WhatsApp. */
let playing: HTMLAudioElement | null = null;

/** `audio` is about to play: the one that plays now stops. */
export function takeVoicePlayback(audio: HTMLAudioElement) {
  if (playing && playing !== audio) {
    playing.pause();
    // Its bar goes too: Play there would start it over this one.
    clearActiveVoice(playing);
  }
  playing = audio;
}

/** How to start each voice message on the page, by its outer element. */
const starters = new WeakMap<Element, () => void>();

/**
 * WhatsApp: when a voice message ends and the very next message in the
 * chat is a voice message too, that one plays. Looked for in the same
 * chat (its scroller), by message order on the page.
 */
function playNextVoiceMessage(from: Element) {
  const row = from.closest('[id^="chat-message-"]');
  const thread = from.closest("[data-chat-thread]");
  if (!row || !thread) return;
  const rows = Array.from(thread.querySelectorAll('[id^="chat-message-"]'));
  const next = rows[rows.indexOf(row) + 1];
  const voice = next?.querySelector("[data-voice-message]");
  if (voice) starters.get(voice)?.();
}

/**
 * A voice message: play/pause, a waveform that fills as it plays (tap or
 * drag to seek), the time, and WhatsApp's 1× / 1.5× / 2× speed button.
 */
export function VoiceMessage({
  src,
  durationMs,
  waveform,
  transcript,
  outgoing,
  readBlob,
}: {
  src: string;
  durationMs: number | null;
  waveform: number[] | null;
  /** What was said, shown under the player as WhatsApp does. */
  transcript?: string | null;
  outgoing: boolean;
  /** The file's bytes, to work out a waveform when none was stored. */
  readBlob?: () => Promise<Blob>;
}) {
  const [decoded, setDecoded] = useState<number[] | null>(null);
  const blank = isBlankWaveform(waveform);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Nothing of it is asked for until it comes near the screen: a chat's
  // voice messages far up its list each opened their file as it opened.
  const [near, setNear] = useState(false);
  useEffect(
    () =>
      rootRef.current
        ? whenNear(rootRef.current, () => setNear(true))
        : undefined,
    [],
  );
  useEffect(() => {
    if (!near || !blank || !readBlob) return;
    let cancelled = false;
    void waveformFromFile(src, readBlob).then((bars) => {
      if (!cancelled && bars) setDecoded(bars);
    });
    return () => {
      cancelled = true;
    };
  }, [blank, near, readBlob, src]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // A message sent from this tab keeps playing this browser's copy: taking
  // the server's address would start it over. Let go of when the copy fails
  // (it is revoked a while after sending).
  const [localSrc, setLocalSrc] = useState(() =>
    src.startsWith("blob:") ? src : null,
  );
  const source = localSrc ?? src;
  // A CDN link that stopped working is read through the API instead.
  const [fallback, setFallback] = useState<{ for: string; url: string }>();
  const audioSrc = fallback?.for === source ? fallback.url : source;
  // A file no browser can open (two recordings shuffled together, 1–2 Dec
  // 2026): said so, rather than a play button that silently does nothing,
  // and skipped when the one above ends.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const unplayable = failedSrc === src;
  /** A play asked for and not started yet: by a tap, or by the one above. */
  const wantRef = useRef<"tap" | "auto" | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const { voiceSpeed: speed } = useChatPrefs();
  const speedRef = useRef<VoiceSpeed>(speed);
  speedRef.current = speed;
  const [duration, setDuration] = useState((durationMs ?? 0) / 1000);
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const seekGestureRef = useRef<{
    state: SeekGestureState;
    box: DOMRect;
  } | null>(null);
  const bars = fitBars(blank ? decoded : waveform);

  /**
   * The length to measure against. Recorded voice files (WebM) often tell
   * the browser their length is "Infinity" until played through, which
   * made the time read 0:00 while playing; the length saved at sending
   * time is used then.
   */
  function lengthOf(audio: HTMLAudioElement): number {
    return Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : durationRef.current;
  }

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => {
      const length = lengthOf(audio);
      setElapsed(audio.currentTime);
      setProgress(length ? Math.min(1, audio.currentTime / length) : 0);
    };
    const onEnd = () => {
      setIsPlaying(false);
      setProgress(0);
      setElapsed(0);
      if (playing === audio) playing = null;
      if (rootRef.current) playNextVoiceMessage(rootRef.current);
    };
    let probed = false;
    const onMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      } else if (!probed && !durationRef.current && audio.paused) {
        // Sent without a length (an older upload) and a WebM that does
        // not say: find it, so the time reads right before playing.
        probed = true;
        void resolveMediaLength(audio).then((seconds) => {
          if (seconds > 0) setDuration(seconds);
        });
      }
    };
    const onPause = () => setIsPlaying(false);
    const onPlay = () => setIsPlaying(true);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnd);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("play", onPlay);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnd);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("play", onPlay);
      if (playing === audio) playing = null;
    };
  }, []);

  // While it plays, the chat's bar needs to know whether this message is
  // on the screen (see `VoiceMiniBar`).
  useEffect(() => {
    const element = rootRef.current;
    const audio = audioRef.current;
    if (!element || !audio || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setActiveVoiceVisible(audio, entry.isIntersecting);
    });
    observer.observe(element);
    // Gone from the list altogether (scrolled far out and unmounted).
    return () => {
      observer.disconnect();
      setActiveVoiceVisible(audio, false);
    };
  }, []);

  function start(how: "tap" | "auto" = "tap") {
    const audio = audioRef.current;
    if (!audio) return;
    if (unplayable) {
      // Reached by the one above: on to the next, as if it had played.
      if (how === "auto" && rootRef.current) {
        playNextVoiceMessage(rootRef.current);
      }
      return;
    }
    takeVoicePlayback(audio);
    // The message row says which message this is (its id carries the number).
    const row = rootRef.current?.closest<HTMLElement>('[id^="chat-message-"]');
    const seq = Number(row?.id.slice("chat-message-".length));
    // Read here, not with `useParams`: that redraws every voice message of
    // the chat each time the address or history changes, and closing any
    // menu goes back one step in history.
    const roomId =
      row?.closest<HTMLElement>("[data-chat-thread]")?.dataset.chatThread;
    setActiveVoice(
      audio,
      durationRef.current,
      roomId && Number.isInteger(seq) && seq > 0 ? { roomId, seq } : null,
    );
    wantRef.current = how;
    // Both: some browsers reset playbackRate when the file loads.
    audio.defaultPlaybackRate = speedRef.current;
    audio.playbackRate = speedRef.current;
    // A file that can't be opened is handled by the element's error.
    void audio.play().then(
      () => {
        wantRef.current = null;
      },
      () => setIsPlaying(false),
    );
  }

  // Played while it was still on its way: the row has its number now, so
  // the chat's bar can lead back to it.
  useEffect(() => {
    const audio = audioRef.current;
    const row = rootRef.current?.closest<HTMLElement>('[id^="chat-message-"]');
    const seq = Number(row?.id.slice("chat-message-".length));
    const roomId =
      row?.closest<HTMLElement>("[data-chat-thread]")?.dataset.chatThread;
    if (audio && roomId && seq > 0) {
      setActiveVoiceWhere(audio, { roomId, seq });
    }
  }, [src]);

  // The address failed while a play was asked for: the next one (the API's,
  // or the server's after this browser's copy) plays, without another tap.
  useEffect(() => {
    if (wantRef.current) start(wantRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on the new address only
  }, [audioSrc]);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) start();
    else audio.pause();
  }

  // Lets the voice message above start this one when it ends.
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return undefined;
    starters.set(element, () => start("auto"));
    return () => {
      starters.delete(element);
    };
  });

  function seekAtClientX(clientX: number, box: DOMRect) {
    const audio = audioRef.current;
    const length = audio ? lengthOf(audio) : 0;
    if (!audio || !length || box.width <= 0) return;
    const fraction = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    audio.currentTime = fraction * length;
    setProgress(fraction);
    setElapsed(fraction * length);
  }

  function nextSpeed() {
    const next =
      VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(speed) + 1) % VOICE_SPEEDS.length]!;
    // Kept on this device: every voice message plays at it from now on.
    setChatPrefs({ voiceSpeed: next });
    if (audioRef.current) {
      audioRef.current.defaultPlaybackRate = next;
      audioRef.current.playbackRate = next;
    }
  }

  // WhatsApp: the length until played, then the time played so far.
  const shownSeconds = isPlaying || elapsed > 0 ? elapsed : duration;

  // Always the same two places, so the player is not remounted (and does not
  // stop) when the words arrive.
  return (
    <>
      <div
        ref={rootRef}
        data-voice-message=""
        className="flex w-64 max-w-full min-w-0 items-center gap-2.5 py-1"
      >
        <audio
          ref={audioRef}
          src={audioSrc}
          preload={near ? "metadata" : "none"}
          onError={() => {
            if (localSrc && localSrc !== src) {
              setLocalSrc(null);
              return;
            }
            const url =
              fallback?.for === source
                ? null
                : chatService.fileFallbackUrl(source);
            if (url) {
              setFallback({ for: source, url });
              return;
            }
            // Neither address could be opened: nobody can play this file.
            const wanted = wantRef.current;
            wantRef.current = null;
            setFailedSrc(src);
            setIsPlaying(false);
            if (wanted === "auto" && rootRef.current) {
              playNextVoiceMessage(rootRef.current);
            }
          }}
        />
        <button
          type="button"
          onClick={toggle}
          disabled={unplayable}
          aria-label={
            unplayable
              ? "Voice message can't be played"
              : isPlaying
                ? "Pause voice message"
                : "Play voice message"
          }
          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--text-secondary) hover:text-(--text) disabled:cursor-default disabled:opacity-40"
        >
          {isPlaying ? (
            <Pause size={22} weight="fill" />
          ) : (
            <Play size={22} weight="fill" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <div
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              seekGestureRef.current = {
                state: createSeekGesture(
                  event.pointerId,
                  event.pointerType,
                  event.clientX,
                  event.clientY,
                ),
                box: event.currentTarget.getBoundingClientRect(),
              };
            }}
            onPointerMove={(event) => {
              const active = seekGestureRef.current;
              if (!active || active.state.pointerId !== event.pointerId) return;
              const decision = stepSeekGesture(
                active.state,
                event.clientX,
                event.clientY,
              );
              active.state.mode = decision.nextMode;
              if (decision.shouldCapture) {
                active.box = event.currentTarget.getBoundingClientRect();
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  // Pointer may already be released or cancelled by scroll.
                }
              }
              if (decision.shouldSeek) {
                seekAtClientX(event.clientX, active.box);
              }
            }}
            onPointerUp={(event) => {
              const active = seekGestureRef.current;
              if (!active || active.state.pointerId !== event.pointerId) return;
              seekGestureRef.current = null;
              try {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              } catch {
                // Ignore if capture was never acquired or already released.
              }
              if (
                shouldSeekOnPointerUp(active.state, {
                  isPlaying,
                  hasProgress: progress > 0,
                })
              ) {
                seekAtClientX(event.clientX, active.box);
              }
            }}
            onPointerCancel={(event) => {
              if (seekGestureRef.current?.state.pointerId === event.pointerId) {
                seekGestureRef.current = null;
              }
            }}
            onKeyDown={(event) => {
              const audio = audioRef.current;
              const length = audio ? lengthOf(audio) : 0;
              if (!audio || !length) return;
              if (event.key === "ArrowRight")
                audio.currentTime = Math.min(length, audio.currentTime + 5);
              if (event.key === "ArrowLeft")
                audio.currentTime = Math.max(0, audio.currentTime - 5);
            }}
            className="flex h-7 cursor-pointer touch-pan-y touch-pinch-zoom items-center justify-between gap-[2px] overflow-hidden"
          >
            {bars.map((bar, index) => (
              <span
                key={index}
                className={cn(
                  // Shrinks to fit: never wider than the bubble.
                  "max-w-[3px] min-w-[1.5px] flex-1 rounded-full transition-colors",
                  index / bars.length < progress
                    ? outgoing
                      ? "bg-(--accent-ink)"
                      : "bg-(--accent)"
                    : "bg-[color-mix(in_srgb,var(--text)_28%,transparent)]",
                )}
                style={{ height: `${Math.max(12, bar)}%` }}
              />
            ))}
          </div>
          <div className="mt-0.5 text-[0.7rem] text-(--muted) tabular-nums">
            {unplayable
              ? "Can’t be played"
              : formatDuration(shownSeconds * 1000)}
          </div>
        </div>
        {isPlaying || progress > 0 ? (
          <button
            type="button"
            onClick={nextSpeed}
            aria-label={`Playback speed ${speed}×`}
            className="shrink-0 cursor-pointer rounded-full border-0 bg-[color-mix(in_srgb,var(--text)_14%,transparent)] px-2 py-0.5 text-[0.72rem] font-bold text-(--text)"
          >
            {speed}×
          </button>
        ) : null}
      </div>
      {transcript ? <VoiceTranscript text={transcript} /> : null}
    </>
  );
}

/** What was said: plain text, as the bubble's own words are written. */
function VoiceTranscript({ text }: { text: string }) {
  const { shown, collapsed, expand } = useFoldedText(text);
  return (
    <div className="w-64 max-w-full pb-1 break-words whitespace-pre-wrap">
      {shown}
      {collapsed ? <ReadMore onClick={expand} /> : null}
    </div>
  );
}
