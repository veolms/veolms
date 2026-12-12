/**
 * Parses FFmpeg's `-progress pipe:1` output: blocks of `key=value` lines,
 * each ending with `progress=continue` or `progress=end`.
 */

export interface FfmpegProgress {
  /** Video frames written so far (0 when FFmpeg reports none). */
  frame: number;
  /** Seconds of output written so far. */
  outTimeSeconds: number;
  /** 0..1 of the source duration (null when the duration is unknown). */
  fraction: number | null;
  /** Encoding speed as a multiple of real time (null when unknown). */
  speed: number | null;
  done: boolean;
}

function parseOutTime(fields: Map<string, string>): number | null {
  // out_time_us is microseconds; out_time_ms is ALSO microseconds (an
  // FFmpeg naming bug kept for compatibility); out_time is HH:MM:SS.micro.
  for (const key of ["out_time_us", "out_time_ms"]) {
    const raw = fields.get(key);
    if (raw !== undefined && /^-?\d+$/.test(raw)) {
      const micro = Number(raw);
      if (micro >= 0) return micro / 1_000_000;
    }
  }
  const text = fields.get("out_time");
  const match = text && /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(text);
  if (match) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
  return null;
}

/**
 * Returns a feeder for stdout chunks; `onProgress` is called once per
 * completed block. Chunks may split lines anywhere.
 */
export function createProgressParser(
  durationSeconds: number,
  onProgress: (progress: FfmpegProgress) => void,
): (chunk: string) => void {
  let buffer = "";
  let fields = new Map<string, string>();
  let lastTime = 0;
  return (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (key !== "progress") {
        fields.set(key, value);
        continue;
      }
      const done = value === "end";
      const outTime = parseOutTime(fields);
      if (outTime !== null) lastTime = Math.max(lastTime, outTime);
      const speedMatch = /^([\d.]+)x$/.exec(fields.get("speed") ?? "");
      const fraction =
        durationSeconds > 0
          ? done
            ? 1
            : Math.max(0, Math.min(1, lastTime / durationSeconds))
          : done
            ? 1
            : null;
      onProgress({
        frame: Number(fields.get("frame")) || 0,
        outTimeSeconds: lastTime,
        fraction,
        speed: speedMatch ? Number(speedMatch[1]) : null,
        done,
      });
      fields = new Map();
    }
  };
}

/**
 * Overall job percent from the stage and the encode fraction. Encoding
 * takes 5..90; probing before it, upload and verification after.
 */
export function overallPercent(
  stage: "probing" | "encoding" | "uploading" | "verifying" | "completed",
  encodeFraction = 0,
): number {
  switch (stage) {
    case "probing":
      return 2;
    case "encoding":
      return Math.floor(5 + 85 * Math.max(0, Math.min(1, encodeFraction)));
    case "uploading":
      return 92;
    case "verifying":
      return 98;
    case "completed":
      return 100;
  }
}

/**
 * Percent while one encode run's output is uploaded and verified. Only the
 * last run moves past encoding; an earlier run (`first_ready`) stays at the
 * share of encoding done so far. Progress never goes back, so jumping to
 * 92/98 after the first run would hold the job there while the remaining
 * qualities encode.
 */
export function afterRunPercent(
  stage: "uploading" | "verifying",
  encodedFraction: number,
  finalRun: boolean,
): number {
  return finalRun
    ? overallPercent(stage)
    : overallPercent("encoding", encodedFraction);
}
