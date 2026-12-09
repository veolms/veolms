/**
 * Checks a Speak to text part: a PCM WAV file (mono, 16-bit) as the
 * browser makes it, and how many seconds of sound it holds. Anything else
 * is refused before it reaches the speech service.
 */
export interface WavInfo {
  sampleRate: number;
  seconds: number;
}

export function readWav(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) =>
    String.fromCharCode(
      bytes[at]!,
      bytes[at + 1]!,
      bytes[at + 2]!,
      bytes[at + 3]!,
    );
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;

  let offset = 12;
  let format: { channels: number; sampleRate: number; bits: number } | null =
    null;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) return null;
      const audioFormat = view.getUint16(body, true);
      if (audioFormat !== 1) return null; // PCM only
      format = {
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (!format) return null;
      if (format.channels !== 1 || format.bits !== 16) return null;
      if (format.sampleRate < 8_000 || format.sampleRate > 48_000) return null;
      const dataBytes = Math.min(size, bytes.length - body);
      return {
        sampleRate: format.sampleRate,
        seconds: dataBytes / 2 / format.sampleRate,
      };
    }
    offset = body + size + (size % 2);
  }
  return null;
}
