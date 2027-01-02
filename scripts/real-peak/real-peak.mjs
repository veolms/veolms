/**
 * What each quality of an encode really needs. Our playlists carry the cap
 * the encoder was given; a lesson of slides stays far under it, so the
 * player keeps a learner on a lower quality than their line can carry.
 *
 *   node scripts/real-peak/real-peak.mjs <folder with master.m3u8>
 *
 * Reads a copy of one encode on this computer and prints, for each quality,
 * today's number, the real peak and the mean. Changes and sends nothing.
 */
import fs from "node:fs";
import path from "node:path";

/** The pieces of a media playlist, in playing order. */
function piecesOf(text) {
  const pieces = [];
  let seconds = null;
  for (const line of text.split("\n").map((each) => each.trim())) {
    if (line.startsWith("#EXT-X-BYTERANGE")) {
      throw new Error("Pieces inside one file are not supported.");
    }
    if (line.startsWith("#EXTINF:")) seconds = Number.parseFloat(line.slice(8));
    else if (line && !line.startsWith("#") && seconds !== null) {
      pieces.push({ name: line, seconds });
      seconds = null;
    }
  }
  return pieces;
}

/**
 * The most bits a second any run of pieces needs that lasts between half and
 * one and a half times the target duration: the HLS specification's own peak
 * (RFC 8216, 4.1). A short last piece alone does not count.
 */
export function peakAndMean(pieces, target) {
  if (!pieces.every(({ seconds }) => seconds > 0)) {
    throw new Error("A piece does not say how long it is.");
  }
  if (pieces.some(({ seconds }) => seconds > target * 1.5)) {
    throw new Error("A piece is far longer than the target duration.");
  }
  let peak = 0;
  for (let from = 0; from < pieces.length; from += 1) {
    let bytes = 0;
    let seconds = 0;
    for (let to = from; to < pieces.length; to += 1) {
      bytes += pieces[to].bytes;
      seconds += pieces[to].seconds;
      if (seconds > target * 1.5) break;
      if (seconds >= target * 0.5) peak = Math.max(peak, (bytes * 8) / seconds);
    }
  }
  if (!(peak > 0)) {
    throw new Error("No run of pieces fits the playlist's target duration.");
  }
  const all = (key) => pieces.reduce((sum, piece) => sum + piece[key], 0);
  return { peak, mean: (all("bytes") * 8) / all("seconds") };
}

/** Every quality with today's number and the one worked out. */
export function qualities(read, size) {
  const measure = (list) => {
    const text = read(list);
    const target = Number(/#EXT-X-TARGETDURATION:(\d+)/u.exec(text)?.[1]);
    const pieces = piecesOf(text).map((piece) => ({
      ...piece,
      bytes: size(path.join(path.dirname(list), piece.name)),
    }));
    return peakAndMean(pieces, target);
  };
  const lines = read("master.m3u8").split("\n");
  /** The heaviest sound a quality can be played with: its own group's. */
  const soundOf = (group) => {
    const found = lines
      .filter((line) => /^#EXT-X-MEDIA:.*TYPE=AUDIO/u.test(line))
      .filter((line) => /GROUP-ID="([^"]*)"/u.exec(line)?.[1] === group)
      .map((line) => /URI="([^"]+)"/u.exec(line)?.[1])
      .filter(Boolean)
      .map(measure);
    return {
      peak: Math.max(0, ...found.map((each) => each.peak)),
      mean: Math.max(0, ...found.map((each) => each.mean)),
    };
  };
  return lines.flatMap((line, index) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) return [];
    const list = lines.slice(index + 1).find((each) => each && each[0] !== "#");
    const today = Number(/[:,]BANDWIDTH=(\d+)/u.exec(line)?.[1]);
    if (!(today > 0)) {
      throw new Error(`${list.trim()}: the playlist gives no BANDWIDTH.`);
    }
    const picture = measure(list.trim());
    const sound = soundOf(/[:,]AUDIO="([^"]*)"/u.exec(line)?.[1]);
    const peak = Math.ceil(picture.peak + sound.peak);
    return {
      height: Number(/RESOLUTION=\d+x(\d+)/u.exec(line)?.[1]),
      list: list.trim(),
      today,
      peak,
      mean: Math.ceil(picture.mean + sound.mean),
      // Never above today's number: nobody gets a lower quality than now.
      number: Math.min(today, peak),
    };
  });
}

if (import.meta.filename === process.argv[1]) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("Usage: real-peak.mjs <folder with master.m3u8>");
    process.exit(1);
  }
  const at = (name) => path.join(folder, name);
  console.table(
    qualities(
      (name) => fs.readFileSync(at(name), "utf8"),
      (name) => fs.statSync(at(name)).size,
    ).map(({ height, today, peak, mean, number }) => ({
      quality: `${height}p`,
      "today (kbit/s)": Math.round(today / 1000),
      "real peak": Math.round(peak / 1000),
      mean: Math.round(mean / 1000),
      "number to give (bit/s)": number,
      note: peak > today ? "today's number is below the real peak" : "",
    })),
  );
}
