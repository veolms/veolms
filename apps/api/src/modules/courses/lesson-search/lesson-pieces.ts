import type { TranscriptLine } from "../../veo-ai/context/transcript.ts";
import { searchWords } from "./lesson-search-words.ts";

/** One piece for each minute of the video, so two languages' pieces match. */
export const PIECE_SECONDS = 60;
/** A piece is also found by the words said this soon after it. */
const FOLLOWING_SECONDS = 10;

export interface LessonPiece {
  start: number;
  end: number;
  body: string;
  words: string;
}

/** A video's spoken lines in pieces of about a minute, in order. */
export function cutIntoPieces(lines: readonly TranscriptLine[]): LessonPiece[] {
  const minutes = Map.groupBy(
    [...lines].sort((a, b) => a.from - b.from),
    (line) => Math.floor(line.from / PIECE_SECONDS),
  );
  const textOf = (some: readonly TranscriptLine[]) =>
    some.map((line) => line.text).join(" ");
  return [...minutes].map(([minute, said]) => {
    const body = textOf(said);
    const border = (minute + 1) * PIECE_SECONDS;
    const following = (minutes.get(minute + 1) ?? []).filter(
      (line) => line.from < border + FOLLOWING_SECONDS,
    );
    const start = said[0]!.from;
    return {
      start,
      end: Math.max(start, ...said.map((line) => line.to)),
      body,
      words: searchWords(body, textOf(following)),
    };
  });
}
