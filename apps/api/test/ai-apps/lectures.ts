/** The made-up lectures of the test academy, and what is said when. */
import { readFileSync } from "node:fs";

export interface SpokenLine {
  /** Seconds from the start of the video. */
  at: number;
  text: string;
}
export interface Lecture {
  title: string;
  lines: SpokenLine[];
  /** How long the video is. */
  seconds: number;
}

/** A transcript file: one `mm:ss words` line for each thing said. */
export function readLecture(title: string, file: URL): Lecture {
  return asLecture(title, readFileSync(file, "utf8"));
}

export function asLecture(title: string, text: string): Lecture {
  const lines = text
    .trim()
    .split("\n")
    .map((line, index) => {
      const parts = /^(\d+):([0-5]\d) (\S.*)$/u.exec(line);
      if (!parts)
        throw new Error(`"${title}", line ${index + 1} is not "mm:ss words".`);
      return {
        at: Number(parts[1]) * 60 + Number(parts[2]),
        text: parts[3]!,
      };
    });
  return { title, lines, seconds: lines.at(-1)!.at + 20 };
}

const stamp = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 23);

/** As the subtitle file a real lesson has. */
export const asVtt = ({ lines, seconds }: Lecture) =>
  `WEBVTT\n\n${lines
    .map(
      ({ at, text }, index) =>
        `${stamp(at)} --> ${stamp(lines[index + 1]?.at ?? seconds)}\n${text}`,
    )
    .join("\n\n")}\n`;

/** What is said between two moments, with the lines around them. */
export function saidBetween({ lines }: Lecture, from: number, to: number) {
  return lines
    .filter(
      (line, index) =>
        line.at <= to + 30 && (lines[index + 1]?.at ?? Infinity) >= from - 30,
    )
    .map((line) => line.text)
    .join(" ");
}
