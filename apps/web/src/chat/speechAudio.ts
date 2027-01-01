import {
  CHAT_SPEECH_PART_MAX_SECONDS,
  CHAT_SPEECH_SAMPLE_RATE,
} from "@veolms/contracts";

/**
 * Speak to text, in the browser: the recording (WebM/Opus or MP4/AAC from
 * MediaRecorder) becomes 16 kHz mono WAV parts of at most 29 s, each cut
 * at the quietest moment near its end so no word is split. The speech
 * service takes 30 s per request; the parts go to it side by side.
 *
 * 16 kHz is what speech models listen at: a 29 s part is about 0.9 MB.
 */
const RATE = CHAT_SPEECH_SAMPLE_RATE;
const PART = CHAT_SPEECH_PART_MAX_SECONDS;
/** Where a cut is looked for: the last this-many seconds of a part. */
const CUT_WINDOW = 9;
const FRAME = Math.round(RATE * 0.02); // 20 ms
/** A part this quiet all through is not sent (nothing to hear). */
const SILENT_PEAK = 0.015;

async function decode(blob: Blob): Promise<AudioBuffer> {
  const Offline =
    window.OfflineAudioContext ??
    (
      window as unknown as {
        webkitOfflineAudioContext?: typeof OfflineAudioContext;
      }
    ).webkitOfflineAudioContext;
  if (!Offline) throw new Error("no-audio-context");
  const bytes = await blob.arrayBuffer();
  // 44.1 kHz works in every browser (older Safari refuses 16 kHz here).
  const context = new Offline(1, 1, 44_100);
  return await new Promise<AudioBuffer>((resolve, reject) => {
    // The callback form: older Safari has no promise from decodeAudioData.
    const result = context.decodeAudioData(bytes, resolve, reject) as
      Promise<AudioBuffer> | undefined;
    result?.then(resolve, reject);
  });
}

/** Mixed to one channel and brought down to 16 kHz (averaging each step). */
function toMono16k(buffer: AudioBuffer): Float32Array {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i),
  );
  const ratio = buffer.sampleRate / RATE;
  const length = Math.floor(buffer.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const from = Math.floor(i * ratio);
    const to = Math.max(from + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (const data of channels) {
      for (let j = from; j < to && j < data.length; j += 1) sum += data[j]!;
    }
    out[i] = sum / ((to - from) * channels.length);
  }
  return out;
}

/** Sample where the quietest 300 ms in [from, to) is centred. */
function quietestPoint(samples: Float32Array, from: number, to: number) {
  const energies: number[] = [];
  for (let at = from; at + FRAME <= to; at += FRAME) {
    let sum = 0;
    for (let j = at; j < at + FRAME; j += 1) sum += samples[j]! * samples[j]!;
    energies.push(sum);
  }
  const span = 15; // 15 × 20 ms
  let best = energies.length - 1;
  let bestEnergy = Infinity;
  let running = 0;
  for (let i = 0; i < energies.length; i += 1) {
    running += energies[i]!;
    if (i >= span) running -= energies[i - span]!;
    if (i >= span - 1 && running < bestEnergy) {
      bestEnergy = running;
      best = i - Math.floor(span / 2);
    }
  }
  return from + Math.max(0, best) * FRAME;
}

function toWav(samples: Float32Array): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(at + i, value.charCodeAt(i));
    }
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function peakOf(samples: Float32Array) {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  return peak;
}

/**
 * The recording as WAV parts, in order; silent parts left out. Throws
 * when the browser cannot read its own recording.
 */
export async function speechParts(recording: Blob): Promise<Blob[]> {
  const samples = toMono16k(await decode(recording));
  const maxLength = PART * RATE;
  const parts: Blob[] = [];
  let start = 0;
  while (start < samples.length) {
    let end = Math.min(samples.length, start + maxLength);
    if (end < samples.length) {
      end = quietestPoint(samples, end - CUT_WINDOW * RATE, end);
    }
    const part = samples.subarray(start, end);
    if (peakOf(part) >= SILENT_PEAK) parts.push(toWav(part));
    start = end;
  }
  return parts;
}
