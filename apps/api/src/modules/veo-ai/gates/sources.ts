/**
 * The lecture's own words are the source of truth: each item of a draft
 * names the part of the video it comes from, and that part must be there.
 */
import type { DraftSource } from "@veolms/contracts";
import {
  atTime,
  secondsOf,
  type TranscriptLine,
} from "../context/transcript.ts";
import type { GateIssue } from "./gate.ts";

export interface SourcedItem {
  index: number;
  /** How a message calls it: `Question 3`. */
  name: string;
  source?: DraftSource | undefined;
}

function problemOf(
  { name, source }: SourcedItem,
  transcript: readonly TranscriptLine[],
): string | null {
  if (!source)
    return `${name} does not say which part of the video it comes from. Give source { from, to }, like { "from": "12:40", "to": "14:05" }.`;
  const from = secondsOf(source.from);
  const to = secondsOf(source.to);
  if (from === null || to === null)
    return `${name}: write its times like 12:40, or 1:02:05.`;
  if (to <= from)
    return `${name}: its part of the video ends before it starts.`;
  const end = Math.max(...transcript.map((line) => line.to));
  if (Math.floor(to) > Math.ceil(end))
    return `${name}: the video's words end at ${atTime(end)}.`;
  if (!transcript.some((line) => line.from < to && line.to > from))
    return `${name}: nobody speaks from ${source.from} to ${source.to}.`;
  return null;
}

export function checkSources(
  items: readonly SourcedItem[],
  transcript: readonly TranscriptLine[],
  withoutTranscript = false,
): GateIssue[] {
  const whole = (message: string) => [{ index: null, message }];
  if (transcript.length === 0)
    return withoutTranscript
      ? []
      : whole(
          "This lecture has no transcript yet. Ask the person: wait for it, or write from their own notes (withoutTranscript: true).",
        );
  if (withoutTranscript)
    return whole(
      "This lecture has a transcript: write from it, without withoutTranscript.",
    );
  return items.flatMap((item) => {
    const message = problemOf(item, transcript);
    return message ? [{ index: item.index, message }] : [];
  });
}

/** What is kept with the draft, in seconds; nothing without a transcript. */
export const keptSources = (
  items: readonly { item: string; source?: DraftSource | undefined }[],
) =>
  items.flatMap(({ item, source }) =>
    source
      ? [
          {
            item: item.slice(0, 300).replace(/\p{Cs}$/u, ""),
            from: secondsOf(source.from)!,
            to: secondsOf(source.to)!,
          },
        ]
      : [],
  );
