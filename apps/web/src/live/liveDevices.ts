import { useEffect, useState } from "react";

export type LiveDeviceKind = "audioinput" | "videoinput" | "audiooutput";

const STORAGE_KEY = "veo-live-devices";

/** The mic, camera and speaker chosen last time, on this device. */
export function loadDevicePreferences(): Partial<
  Record<LiveDeviceKind, string>
> {
  try {
    const value = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    const out: Partial<Record<LiveDeviceKind, string>> = {};
    for (const kind of ["audioinput", "videoinput", "audiooutput"] as const) {
      if (typeof value[kind] === "string") out[kind] = value[kind];
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDevicePreference(
  kind: LiveDeviceKind,
  deviceId: string,
): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...loadDevicePreferences(), [kind]: deviceId }),
    );
  } catch {
    // Private windows may refuse storage; the choice lasts this call only.
  }
}

export interface LiveDeviceIssue {
  kind: "blocked" | "missing" | "busy" | "failed";
  /** `device` names what failed: "camera", "microphone", or both. */
  message: (device: string) => string;
}

/** Turns a getUserMedia error into words a learner can act on. */
export function describeDeviceError(error: unknown): LiveDeviceIssue {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      kind: "blocked",
      message: (device) =>
        `Your browser is blocking the ${device}. Allow it from the icon in the address bar, then try again.`,
    };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return {
      kind: "missing",
      message: (device) => `No ${device} found. Connect one, then try again.`,
    };
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return {
      kind: "busy",
      message: (device) =>
        `Your ${device} is being used by another app. Close that app, then try again.`,
    };
  }
  return {
    kind: "failed",
    message: (device) => `Couldn't start your ${device}. Try again.`,
  };
}

/** A label for a device; browsers hide names until access is allowed. */
export function deviceLabel(device: MediaDeviceInfo, index: number): string {
  if (device.label)
    return device.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "");
  if (device.deviceId === "default") return "System default";
  const noun =
    device.kind === "audioinput"
      ? "Microphone"
      : device.kind === "videoinput"
        ? "Camera"
        : "Speaker";
  return `${noun} ${index + 1}`;
}

/**
 * How loud a microphone is right now, 0 to 1, read about 15 times a
 * second: the moving bars that show the mic works before joining.
 */
export function useMicrophoneLevel(track: MediaStreamTrack | null): number {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!track) {
      setLevel(0);
      return;
    }
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const timer = window.setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const value = (sample - 128) / 128;
        sum += value * value;
      }
      // Speech sits around 0.02–0.2 RMS; stretch it to fill the bars.
      setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 6));
    }, 66);
    return () => {
      window.clearInterval(timer);
      source.disconnect();
      void context.close();
    };
  }, [track]);
  return level;
}
