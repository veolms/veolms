#!/usr/bin/env node
// Refuses files whose text was saved through the wrong encoding: UTF-8
// read as Windows-1252 and written back, so "it’s" became "itâ€™s" and
// "…" became "â€¦". Learners saw that text in the change-email dialog
// (3 Dec 2026). Run by lint-staged on the files being committed.
import { readFileSync } from "node:fs";
import { basename } from "node:path";

// What ’ “ ” … – — and accented letters turn into after that round trip.
const BROKEN = /â€[™œ\u009d¦“”˜‹›]|Ã[\u0080-¿©¨¡±³¶¼]|Â[ -¿]/u;

const bad = [];
for (const file of process.argv.slice(2)) {
  // This file names the broken sequences it looks for.
  if (basename(file) === "check-mojibake.mjs") continue;
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  text.split(/\r?\n/u).forEach((line, index) => {
    if (BROKEN.test(line)) bad.push(`${file}:${index + 1}: ${line.trim()}`);
  });
}

if (bad.length > 0) {
  console.error(
    "These lines have text saved in the wrong encoding (for example â€™ instead of ’).\n" +
      "Retype the characters, or reopen and save the file as UTF-8:\n\n" +
      bad.join("\n"),
  );
  process.exit(1);
}
