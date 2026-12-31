import { useCallback, useEffect, useRef, useState } from "react";

import { CHAT_VOICE_MAX_SECONDS } from "@veolms/contracts";

import { holdPageReload } from "../lib/chunk-reload";

/**
 * Records a voice message with MediaRecorder (Opus in WebM where the
 * browser can, MP4/AAC on Safari) and samples the level for a waveform of
 * up to 64 bars, as WhatsApp draws it. Recording stops by itself at the
 * length limit, or when the microphone is taken (a call), and is held until
 * it is sent or thrown away; leaving the
 * page stops it too and hands it to `onLeave`.
 *
 * One recording at a time. A second tap on the microphone while the first
 * was still asking for it used to start a second recorder: both wrote into
 * one list of pieces, so the file sent was two recordings shuffled
 * together, which no browser can play, and the first recorder was never
 * stopped: it kept the microphone on and poured into the next voice
 * message as well (procodrr.com, 1–2 Dec 2026). Now a tap while a
 * recording starts or runs is ignored, and each recorder keeps its own
 * pieces and lets go of its own microphone.
 */

const BARS = 64;

export interface VoiceRecording {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  waveform: number[];
}

function pickMimeType(): string {
  for (const type of [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ]) {
    if (
      typeof MediaRecorder !== "undefined" &&
      MediaRecorder.isTypeSupported(type)
    )
      return type;
  }
  return "";
}

/** The browser's AudioContext (older iPhones only have the prefixed one). */
function createAudioContext(): AudioContext | null {
  const Context =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  try {
    return Context ? new Context() : null;
  } catch {
    return null;
  }
}

/** Longest wait for a microphone's first sound before recording anyway. */
const SOUND_WAIT_MS = 1_500;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Resolves once the microphone delivers sound. A waking one sends exact
 * zeros first, up to a second and a half on a computer: the recording bar,
 * which tells the person to speak, came up while nothing was heard yet
 * (23 Dec 2026). Recording starts with the first sound and no later: all
 * the microphone hears is kept, even while the browser is still raising
 * its level. Any sound at all counts: a quiet room is far softer than
 * speech, and was waited out in full. A microphone that stays silent is not
 * waited for long, nor is an audio system that has not started.
 */
async function soundFlows(analyser: AnalyserNode): Promise<void> {
  const data = new Float32Array(analyser.fftSize);
  const until = Date.now() + SOUND_WAIT_MS;
  for (;;) {
    analyser.getFloatTimeDomainData(data);
    if (data.some((value) => value !== 0)) return;
    if (Date.now() >= until) return;
    await pause(20);
  }
}

/**
 * Whether a recording starts the way its kind of file must (WebM's EBML
 * header, MP4's `ftyp` box, Ogg's `OggS`). A file that does not is never
 * sent: nobody could play it.
 */
export async function looksLikeAudioFile(
  blob: Blob,
  mimeType: string,
): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const at = (offset: number, bytes: number[]) =>
    bytes.every((byte, index) => head[offset + index] === byte);
  if (mimeType.includes("webm")) return at(0, [0x1a, 0x45, 0xdf, 0xa3]);
  if (mimeType.includes("mp4")) return at(4, [0x66, 0x74, 0x79, 0x70]);
  if (mimeType.includes("ogg")) return at(0, [0x4f, 0x67, 0x67, 0x53]);
  return blob.size > 0;
}

/**
 * Squeezes level samples into `BARS` bars of 0–100. A recording measured
 * as silence throughout is stored with no waveform (the bubble works one
 * out from the file) rather than as a flat line.
 */
function toWaveform(samples: number[]): number[] {
  if (samples.length === 0) return [];
  if (Math.max(...samples) < 1) return [];
  const bars: number[] = [];
  const step = samples.length / BARS;
  for (let i = 0; i < Math.min(BARS, samples.length); i += 1) {
    const slice = samples.slice(
      Math.floor(i * step),
      Math.max(Math.floor((i + 1) * step), Math.floor(i * step) + 1),
    );
    bars.push(Math.round(Math.max(...slice)));
  }
  const peak = Math.max(...bars, 1);
  return bars.map((bar) => Math.max(4, Math.round((bar / peak) * 100)));
}

/** Recordings running in this tab, or stopped and not handed over yet. */
let underway = 0;
export const isRecordingVoice = () => underway > 0;

export function useVoiceRecorder({
  maxSeconds = CHAT_VOICE_MAX_SECONDS,
  onLimit,
  onLeave,
}: {
  /** Longest recording; at it the recording stops and is held (or onLimit is called). */
  maxSeconds?: number;
  /** Called once at the limit instead of stopping, so the caller can stop() and keep it. */
  onLimit?: () => void;
  /** Gets a recording not sent yet when the box goes away; without it, it
   * is thrown away. */
  onLeave?: (recording: VoiceRecording) => void;
} = {}) {
  const onLeaveRef = useRef(onLeave);
  onLeaveRef.current = onLeave;
  const onLimitRef = useRef(onLimit);
  onLimitRef.current = onLimit;
  const [state, setState] = useState<"idle" | "recording" | "error">("idle");
  /** The microphone was asked for and is not recording yet. */
  const [starting, setStarting] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  /** Stopped by itself: held, as at the limit. */
  const [stopped, setStopped] = useState(false);
  /** Stopped at the limit: waiting for stop() (send) or cancel(). */
  const heldRef = useRef<VoiceRecording | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** A recording is starting (asking for the microphone) or running. */
  const busyRef = useRef(false);
  /** Gone from the page: a microphone granted after that is let go at once. */
  const unmountedRef = useRef(false);
  /** Goes up when a recording still starting is called off. */
  const attemptRef = useRef(0);
  const samplesRef = useRef<number[]>([]);
  const startedAtRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const limitTimerRef = useRef<number | undefined>(undefined);
  const contextRef = useRef<AudioContext | null>(null);
  const resolveRef = useRef<
    ((recording: VoiceRecording | null) => void) | null
  >(null);
  const cancelledRef = useRef(false);

  const cleanup = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    window.clearTimeout(limitTimerRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void contextRef.current?.close().catch(() => {});
    contextRef.current = null;
    recorderRef.current = null;
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      attemptRef.current += 1;
      const recorder = recorderRef.current;
      const leave = onLeaveRef.current;
      const held = heldRef.current;
      heldRef.current = null;
      if (held) leave?.(held);
      // Never left recording when the box goes away: stopped, not sent.
      // One already being sent goes where it was asked to.
      if (!leave) cancelledRef.current = true;
      else if (
        recorder &&
        recorder.state !== "inactive" &&
        !resolveRef.current
      ) {
        // Handed over a moment after the box has gone: no reload between.
        const letGo = holdPageReload();
        underway += 1;
        resolveRef.current = (recording) => {
          if (recording) leave(recording);
          underway -= 1;
          letGo();
        };
      }
      if (recorder && recorder.state !== "inactive") recorder.stop();
      cleanup();
      busyRef.current = false;
    };
  }, [cleanup]);

  const running = starting || state === "recording";
  useEffect(() => {
    if (!running) return undefined;
    underway += 1;
    return () => {
      underway -= 1;
    };
  }, [running]);

  // Reloading or closing the page would lose it: the browser asks, and the
  // app does not reload itself for a new build.
  useEffect(() => {
    if (state !== "recording") return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    const release = holdPageReload();
    return () => {
      window.removeEventListener("beforeunload", warn);
      release();
    };
  }, [state]);

  /** Starts recording; answers why not, or null when it started. */
  const start = useCallback(async (): Promise<string | null> => {
    // Already starting or recording (a double click, a second tap while
    // the browser asks for the microphone): the one recording goes on.
    if (busyRef.current) return null;
    busyRef.current = true;
    const attempt = ++attemptRef.current;
    /** Cancelled, or its box went, before it recorded anything. */
    const calledOff = () => attemptRef.current !== attempt;
    setError(null);
    if (
      typeof MediaRecorder === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      busyRef.current = false;
      const message = "This browser can't record voice messages.";
      setError(message);
      setState("error");
      return message;
    }
    // Made now, inside the tap: iPhone Safari starts an AudioContext made
    // after an await (the microphone prompt) suspended, and a suspended one
    // measures silence, so every voice message from an iPhone had a flat
    // line for a waveform (22 Nov 2026).
    const context = createAudioContext();
    contextRef.current = context;
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Called off while the browser was still asking.
      if (calledOff()) {
        stream.getTracks().forEach((track) => track.stop());
        void context?.close().catch(() => {});
        return null;
      }
      streamRef.current = stream;
      // Running for sure, and wired through to the output (silently):
      // WebKit only processes an analyser that leads somewhere.
      let analyser: AnalyserNode | null = null;
      if (context) {
        // Not waited for: a phone's audio system may never answer.
        if (context.state !== "running") {
          void context.resume().catch(() => undefined);
        }
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        const mute = context.createGain();
        mute.gain.value = 0;
        context.createMediaStreamSource(stream).connect(analyser);
        analyser.connect(mute);
        mute.connect(context.destination);
        // "Recording" is shown, and recorded, only from here on.
        await soundFlows(analyser);
      }
      // Called off while it was waking: the microphone is let go.
      if (calledOff()) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      recorderRef.current = recorder;
      // This recorder's own pieces: nothing else ever writes into them.
      const chunks: Blob[] = [];
      let atLimit = false;
      samplesRef.current = [];
      cancelledRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        // Its own microphone, whatever the refs hold by now.
        stream.getTracks().forEach((track) => track.stop());
        // A phone that slept through the limit wakes long after it: the
        // clock went on, the recording did not.
        const durationMs = Math.min(
          Date.now() - startedAtRef.current,
          maxSeconds * 1000,
        );
        const type = (recorder.mimeType || mimeType || "audio/webm").split(
          ";",
        )[0]!;
        const blob = new Blob(chunks, { type });
        const result =
          cancelledRef.current || durationMs < 600
            ? null
            : {
                blob,
                mimeType: type,
                durationMs,
                waveform: toWaveform(samplesRef.current),
              };
        if (recorderRef.current === recorder || recorderRef.current === null) {
          cleanup();
        }
        // Nobody asked for it yet: kept, never dropped.
        // At the limit, or the microphone taken (a call).
        if (result && !resolveRef.current) {
          // The box went away between the stop and now.
          if (unmountedRef.current) {
            onLeaveRef.current?.(result);
            return;
          }
          heldRef.current = result;
          setElapsedMs(result.durationMs);
          if (atLimit) setLimitReached(true);
          setStopped(true);
          return;
        }
        busyRef.current = false;
        if (!unmountedRef.current) {
          setState("idle");
          setElapsedMs(0);
          setLevels([]);
        }
        resolveRef.current?.(result);
        resolveRef.current = null;
      };

      const data = new Uint8Array(analyser?.fftSize ?? 512).fill(128);
      let lastSample = 0;
      let limitMet = false;
      const meetLimit = () => {
        if (limitMet || recorder.state === "inactive") return;
        limitMet = true;
        if (onLimitRef.current) onLimitRef.current();
        else {
          atLimit = true;
          recorder.stop();
        }
      };
      const tick = () => {
        analyser?.getByteTimeDomainData(data);
        let peak = 0;
        for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
        const now = Date.now();
        // As shown, whole seconds: set at every frame, it had the whole
        // message box drawn 60 times a second.
        setElapsedMs(Math.round((now - startedAtRef.current) / 1000) * 1000);
        if (now - lastSample > 80) {
          lastSample = now;
          const level = Math.min(100, (peak / 128) * 160);
          samplesRef.current.push(level);
          setLevels((current) => [...current.slice(-47), level]);
        }
        if (now - startedAtRef.current >= maxSeconds * 1000) {
          meetLimit();
          return;
        }
        frameRef.current = requestAnimationFrame(tick);
      };
      startedAtRef.current = Date.now();
      recorder.start(250);
      // A tab in the background draws no frames: the limit has its own timer.
      limitTimerRef.current = window.setTimeout(meetLimit, maxSeconds * 1000);
      setStarting(false);
      setState("recording");
      frameRef.current = requestAnimationFrame(tick);
      return null;
    } catch {
      // Nothing to say about one nobody is waiting for.
      if (calledOff()) return null;
      cleanup();
      busyRef.current = false;
      const message = "Allow the microphone to record a voice message.";
      setStarting(false);
      setError(message);
      setState("error");
      return message;
    }
  }, [cleanup, maxSeconds]);

  /** Lets go of a recording held at the limit and returns it. */
  const release = useCallback(() => {
    const held = heldRef.current;
    if (!held) return null;
    heldRef.current = null;
    busyRef.current = false;
    setLimitReached(false);
    setStopped(false);
    setState("idle");
    setElapsedMs(0);
    setLevels([]);
    return held;
  }, []);

  /** Stops and returns the recording (null if cancelled or too short). */
  const stop = useCallback(
    () =>
      new Promise<VoiceRecording | null>((resolve) => {
        const held = release();
        if (held) {
          resolve(held);
          return;
        }
        const recorder = recorderRef.current;
        if (!recorder || recorder.state === "inactive") {
          resolve(null);
          return;
        }
        resolveRef.current = resolve;
        recorder.stop();
      }),
    [release],
  );

  /** Drops the recording; one still starting is called off. */
  const cancel = useCallback(() => {
    if (release()) return;
    cancelledRef.current = true;
    attemptRef.current += 1;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    else {
      cleanup();
      busyRef.current = false;
      setStarting(false);
    }
  }, [cleanup, release]);

  return {
    state,
    starting,
    elapsedMs,
    levels,
    error,
    limitReached,
    stopped,
    start,
    stop,
    cancel,
  };
}
