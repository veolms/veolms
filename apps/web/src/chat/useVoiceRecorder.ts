import { useCallback, useEffect, useRef, useState } from "react";

import { CHAT_VOICE_MAX_SECONDS } from "@veolms/contracts";

import { holdPageReload } from "../lib/chunk-reload";
import { chatDraftVoices } from "../store/chatDrafts.store";

/**
 * Records a voice message with MediaRecorder (Opus in WebM where the
 * browser can, MP4/AAC on Safari) and samples the level for a waveform of
 * up to 64 bars, as WhatsApp draws it. Recording stops by itself at the
 * length limit, or when the microphone is taken (a call): what was recorded
 * is then held (`stopped`) until stop() takes it or cancel() drops it.
 * The box going away (another chat, another page) stops the recording and
 * keeps it under `draftKey`; the next box with that key holds it again.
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

export function useVoiceRecorder({
  draftKey,
  maxSeconds = CHAT_VOICE_MAX_SECONDS,
  onLimit,
}: {
  /** Whose unsent recording this is (account and chat). */
  draftKey?: string;
  /** Longest recording; at it the recording stops (or onLimit is called). */
  maxSeconds?: number;
  /** Called once at the limit instead of stopping, so the caller can stop() and keep it. */
  onLimit?: () => void;
} = {}) {
  const onLimitRef = useRef(onLimit);
  onLimitRef.current = onLimit;
  const [state, setState] = useState<"idle" | "recording" | "error">("idle");
  const [stopped, setStopped] = useState(false);
  /** A recording that stopped by itself, waiting to be sent or deleted. */
  const heldRef = useRef<VoiceRecording | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** A recording is starting (asking for the microphone) or running. */
  const busyRef = useRef(false);
  /** Gone from the page: a microphone granted after that is let go at once. */
  const unmountedRef = useRef(false);
  const samplesRef = useRef<number[]>([]);
  const startedAtRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const resolveRef = useRef<
    ((recording: VoiceRecording | null) => void) | null
  >(null);
  const cancelledRef = useRef(false);

  const cleanup = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void contextRef.current?.close().catch(() => {});
    contextRef.current = null;
    recorderRef.current = null;
  }, []);

  /** Back to the microphone button, ready for the next recording. */
  const reset = useCallback(() => {
    heldRef.current = null;
    busyRef.current = false;
    if (unmountedRef.current) return;
    setStopped(false);
    setState("idle");
    setElapsedMs(0);
    setLevels([]);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    const kept = draftKey
      ? chatDraftVoices.take<VoiceRecording>(draftKey)
      : undefined;
    if (kept) {
      heldRef.current = kept;
      busyRef.current = true;
      setState("recording");
      setStopped(true);
      setElapsedMs(kept.durationMs);
      setLevels(kept.waveform.slice(-48));
    }
    return () => {
      unmountedRef.current = true;
      // Never left recording when the box goes away: stopped, not sent.
      // With a draftKey it is kept (a running one by its onstop).
      if (!draftKey) cancelledRef.current = true;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      else if (heldRef.current && draftKey) {
        chatDraftVoices.put(draftKey, heldRef.current);
      }
      heldRef.current = null;
      cleanup();
      busyRef.current = false;
    };
  }, [cleanup, draftKey]);

  // Reloading or closing the page would still lose it: the browser asks, and
  // the app does not reload itself for a new build.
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
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        void context?.close().catch(() => {});
        return null;
      }
      streamRef.current = stream;
      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      recorderRef.current = recorder;
      // This recorder's own pieces: nothing else ever writes into them.
      const chunks: Blob[] = [];
      samplesRef.current = [];
      cancelledRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        // Its own microphone, whatever the refs hold by now.
        stream.getTracks().forEach((track) => track.stop());
        const durationMs = Date.now() - startedAtRef.current;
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
        // Nobody asked for it to stop: kept, never silently thrown away.
        if (result && !resolveRef.current) {
          if (unmountedRef.current) {
            if (draftKey) chatDraftVoices.put(draftKey, result);
            return;
          }
          heldRef.current = result;
          setElapsedMs(result.durationMs);
          setStopped(true);
          return;
        }
        reset();
        resolveRef.current?.(result);
        resolveRef.current = null;
      };

      // Running for sure, and wired through to the output (silently):
      // WebKit only processes an analyser that leads somewhere.
      let analyser: AnalyserNode | null = null;
      if (context) {
        if (context.state !== "running") {
          await context.resume().catch(() => undefined);
        }
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        const mute = context.createGain();
        mute.gain.value = 0;
        context.createMediaStreamSource(stream).connect(analyser);
        analyser.connect(mute);
        mute.connect(context.destination);
      }
      const data = new Uint8Array(analyser?.fftSize ?? 512).fill(128);
      let lastSample = 0;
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
          if (onLimitRef.current) onLimitRef.current();
          else recorder.stop();
          return;
        }
        frameRef.current = requestAnimationFrame(tick);
      };
      startedAtRef.current = Date.now();
      recorder.start(250);
      setState("recording");
      frameRef.current = requestAnimationFrame(tick);
      return null;
    } catch {
      cleanup();
      busyRef.current = false;
      const message = "Allow the microphone to record a voice message.";
      setError(message);
      setState("error");
      return message;
    }
  }, [cleanup, draftKey, maxSeconds, reset]);

  /** Stops and returns the recording (null if cancelled or too short). */
  const stop = useCallback(
    () =>
      new Promise<VoiceRecording | null>((resolve) => {
        const held = heldRef.current;
        if (held) {
          reset();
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
    [reset],
  );

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    else {
      cleanup();
      reset();
    }
  }, [cleanup, reset]);

  return { state, stopped, elapsedMs, levels, error, start, stop, cancel };
}
