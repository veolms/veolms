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

/** Lectures that teach nothing to test. */
export const WELCOME = asLecture(
  "Welcome to the course",
  "00:00 Hello and welcome, I am so happy that you are here with me.\n00:20 In this course we go from the first line of Node.js to a server that real people use.\n00:45 Take your time, ask questions under the videos, and see you in the next one.",
);
export const INSTALL = asLecture(
  "Install Node.js",
  "00:00 Before we write anything, let us put Node.js on your computer.\n00:25 Open the website, take the version that says LTS, and click through the installer.\n01:10 Type node dash dash version in the terminal, and if you see a number, you are done.",
);
export const THANKS = asLecture(
  "Thank you",
  "00:00 That was it, you made it to the end, and I am proud of you.\n00:20 Thank you for watching, show me what you build, and goodbye for now.",
);
