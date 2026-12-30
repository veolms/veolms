/** What the teacher says in the video, with its times. */
export interface TranscriptLine {
  /** Seconds from the start of the video. */
  from: number;
  to: number;
  text: string;
}

/** About four hours of speech. */
const TRANSCRIPT_CHARS = 240_000;
/** A new paragraph, with its time, this often. */
const PARAGRAPH_SECONDS = 60;

const CUE =
  /^(?:(\d+):)?(\d{2}):(\d{2}(?:\.\d+)?)\s+-->\s+(?:(\d+):)?(\d{2}):(\d{2}(?:\.\d+)?)/u;

/** Captions this close after each other belong together. */
const TOUCHING_SECONDS = 1;

const seconds = (hours: string | undefined, minutes: string, rest: string) =>
  Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(rest);

const plain = (line: string) =>
  line
    .replace(/<[^>]+>/gu, "")
    .replace(/&nbsp;/gu, " ")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&")
    .replace(/\s+/gu, " ")
    .trim();

/**
 * WebVTT to spoken lines: no header, notes, styles, cue numbers or tags, and
 * a line said twice in a row (rolling captions) kept once, up to its last end.
 */
export function vttToLines(vtt: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  for (const block of vtt.replace(/\r\n?/gu, "\n").split(/\n\s*\n/u)) {
    const rows = block.split("\n").map((row) => row.trim());
    const at = rows.findIndex((row) => CUE.test(row));
    const time = CUE.exec(rows[at] ?? "");
    if (!time) continue;
    const from = seconds(time[1], time[2]!, time[3]!);
    const to = seconds(time[4], time[5]!, time[6]!);
    for (const row of rows.slice(at + 1)) {
      const text = plain(row);
      if (!text) continue;
      const last = lines.at(-1);
      if (last?.text === text && from - last.to <= TOUCHING_SECONDS)
        last.to = Math.max(last.to, to);
      else lines.push({ from, to, text });
    }
  }
  return lines;
}

/** `12:40`, or `1:02:05` from one hour on. */
export function atTime(at: number): string {
  const whole = Math.floor(at);
  const two = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${two(whole % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(whole % 60)}`;
}

/** The other way round; null when it is not a time. */
export function secondsOf(time: string): number | null {
  const parts = /^(?:(\d+):([0-5]\d)|(\d+)):([0-5]\d)$/u.exec(time.trim());
  return parts ? seconds(parts[1], parts[2] ?? parts[3]!, parts[4]!) : null;
}

/** The whole transcript to read, a time at the start of each minute's words. */
export function transcriptText(lines: readonly TranscriptLine[]): string {
  const paragraphs: string[] = [];
  let started = -Infinity;
  for (const line of lines) {
    if (line.from - started >= PARAGRAPH_SECONDS) {
      started = line.from;
      paragraphs.push(`[${atTime(line.from)}] ${line.text}`);
    } else paragraphs.push(`${paragraphs.pop()!} ${line.text}`);
  }
  const text = paragraphs.join("\n");
  return text.length > TRANSCRIPT_CHARS
    ? `${text.slice(0, TRANSCRIPT_CHARS)}\n[…cut]`
    : text;
}
