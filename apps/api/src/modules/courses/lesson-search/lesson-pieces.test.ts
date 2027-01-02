import assert from "node:assert/strict";
import { test } from "node:test";

import { vttToLines } from "../../veo-ai/context/transcript.ts";
import { cutIntoPieces } from "./lesson-pieces.ts";
import { searchQuery, searchWords } from "./lesson-search-words.ts";

const VTT = `WEBVTT

00:00:02.000 --> 00:00:06.000
Aaj hum useEffect dekhenge.

00:00:58.000 --> 00:01:01.000
Ab useEffect ka

00:01:02.000 --> 00:01:05.000
cleanup kaise karte hain?

00:01:30.000 --> 00:01:34.000
Open app.js now.

00:05:10.000 --> 00:05:12.000
The end.
`;

await test("a subtitle file is cut into one piece a minute, silent minutes left out", () => {
  const pieces = cutIntoPieces(vttToLines(VTT));
  assert.deepEqual(
    pieces.map(({ start, end, body }) => ({ start, end, body })),
    [
      {
        start: 2,
        end: 61,
        body: "Aaj hum useEffect dekhenge. Ab useEffect ka",
      },
      {
        start: 62,
        end: 94,
        body: "cleanup kaise karte hain? Open app.js now.",
      },
      { start: 310, end: 312, body: "The end." },
    ],
  );
  assert.deepEqual(cutIntoPieces([]), []);
});

await test("a piece is found by the first words after it, which are not its own", () => {
  const [first] = cutIntoPieces(vttToLines(VTT));
  assert.match(first!.words, /'cleanup':\d+(?= |$)/u);
  assert.match(first!.words, /'useeffect':\d+A/u);
  assert.doesNotMatch(first!.words, /appjs/u, "28 seconds later is too late");
});

await test("a name is kept whole and by its parts", () => {
  assert.equal(
    searchWords("useEffect", ""),
    "'useeffect':1A 'use':1A 'effect':2A",
  );
  assert.equal(
    searchWords("src/app.js,", ""),
    "'src':1A 'app':2A 'js':3A 'appjs':2A",
  );
  assert.equal(
    searchWords("React.useEffect()", ""),
    "'react':1A 'useeffect':2A 'use':2A 'effect':3A 'reactuseeffect':1A",
  );
});

await test("what is typed is found whole, or said word by word", () => {
  assert.equal(
    searchQuery("useEffect cleanup")?.all,
    "('useeffect' | 'use' <-> 'effect') & ('cleanup':*)",
  );
  assert.equal(
    searchQuery("app.js now")?.own,
    "('appjs':A | 'app':A <-> 'js' | 'app':A <-> 'dot' <-> 'js') | ('now':*A)",
  );
});

await test("nothing typed can break out of the query", () => {
  assert.equal(searchQuery(" '&|!():* "), null);
  assert.equal(searchQuery("a'b\\ | !c ")?.all, "('a') & ('b') & ('c')");
});
