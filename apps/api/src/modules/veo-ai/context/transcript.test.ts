import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atTime,
  secondsOf,
  transcriptText,
  vttToLines,
  type TranscriptLine,
} from "./transcript.ts";

await test("each spoken line keeps its time, once, without tags or numbers", () => {
  const vtt = [
    "WEBVTT - made by hand",
    "NOTE nobody says this\nnor this",
    "STYLE\n::cue { color: red }",
    "1\n00:12:40.000 --> 00:12:42.500 align:start\n<v Teacher>Timers &amp; <b>promises</b></v>",
    "2\r\n12:42.500 --> 12:45.000\r\nTimers &amp; promises\r\nrun later",
    "3\n01:02:05.000 --> 01:02:06.000\n42",
    "4\n01:07:05.000 --> 01:07:06.000\n42",
  ].join("\n\n");
  assert.deepEqual(vttToLines(vtt), [
    { from: 760, to: 765, text: "Timers & promises" },
    { from: 762.5, to: 765, text: "run later" },
    { from: 3725, to: 3726, text: "42" },
    { from: 4025, to: 4026, text: "42" },
  ]);
});

await test("times are written and read as a person writes them", () => {
  for (const [seconds, text] of [
    [0, "0:00"],
    [760.9, "12:40"],
    [3725, "1:02:05"],
  ] as const) {
    assert.equal(atTime(seconds), text);
    assert.equal(secondsOf(text), Math.floor(seconds));
  }
  for (const bad of ["", "12", "1:75", "a:10", "1:2:3"])
    assert.equal(secondsOf(bad), null, bad);
});

await test("three hours of speech are given whole, with a time each minute", () => {
  const lines: TranscriptLine[] = Array.from({ length: 2160 }, (_, index) => ({
    from: index * 5,
    to: index * 5 + 5,
    text: `Sentence number ${index} of this long lecture.`,
  }));
  const text = transcriptText(lines);
  assert.match(text, /^\[0:00\] Sentence number 0 /u);
  assert.match(text, /\n\[1:00\] Sentence number 12 /u);
  assert.match(text, /Sentence number 2159 of this long lecture\.$/u);
  assert.equal(text.split("\n").length, 180);
});

await test("a transcript over the limit says that it was cut", () => {
  const text = transcriptText([{ from: 0, to: 1, text: "a".repeat(300_000) }]);
  assert.ok(text.length < 241_000);
  assert.match(text, /\[…cut\]$/u);
});
