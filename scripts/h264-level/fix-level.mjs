/**
 * Our 1080p50 and 1080p60 H.264 encodes say "level 4.1" in their first file
 * and playlists, but so many pictures a second are level 4.2. A device that
 * goes by the label can refuse the quality, or trust a decoder too small.
 *
 *   node scripts/h264-level/fix-level.mjs <folder> <new folder>
 *
 * Reads a copy of one encode on this computer and writes only what changes,
 * each under a new name (`…-l42`), into an empty folder: the first files and
 * the playlists. The video pieces are not read into it, changed or copied;
 * the new playlists name the old ones. Nothing is sent anywhere.
 */
import fs from "node:fs";
import path from "node:path";

const LEVEL_41 = 0x29;
const LEVEL_42 = 0x2a;
/** 16x16 blocks a second each level allows (H.264, table A-1). */
const MOST_41 = 245_760;
const MOST_42 = 522_240;

const renamed = (name) => name.replace(/(\.\w+)$/u, "-l42$1");
const codecs42 = (text) =>
  text.replace(/\b(avc[13]\.[0-9a-f]{4})29\b/giu, (_all, start) =>
    /[A-F]/u.test(start) ? `${start}2A` : `${start}2a`,
  );

/** Whether pictures of this size, this many a second, are level 4.2. */
export function needsLevel42(width, height, rate) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16) * rate;
  return blocks > MOST_41 && blocks <= MOST_42;
}

/** A first file with its level 4.1 label changed to 4.2; null if it has none. */
export function initAtLevel42(init) {
  const box = init.indexOf("avcC", 0, "latin1");
  if (box < 0) return null;
  const at = box + 4;
  if (init[at + 3] !== LEVEL_41) return null;
  const changed = Buffer.from(init);
  changed[at + 3] = LEVEL_42;
  // The picture's own settings (SPS) say it again.
  let next = at + 6;
  for (let left = init[at + 5] & 0x1f; left > 0; left -= 1) {
    const length = init.readUInt16BE(next);
    if (init[next + 5] !== LEVEL_41) {
      throw new Error("The first file says two different levels.");
    }
    changed[next + 5] = LEVEL_42;
    next += 2 + length;
  }
  return changed;
}

/** Whether a piece repeats the picture settings, with the old level in them. */
export function pieceRepeatsSettings(piece) {
  for (let at = 0; at + 8 <= piece.length;) {
    const size = piece.readUInt32BE(at);
    if (piece.toString("latin1", at + 4, at + 8) === "mdat") {
      for (let unit = at + 8; unit + 5 <= at + size;) {
        if ((piece[unit + 4] & 0x1f) === 7) return true;
        unit += 4 + piece.readUInt32BE(unit);
      }
    }
    if (size < 8) return false;
    at += size;
  }
  return false;
}

const attribute = (tag, name) =>
  new RegExp(`\\b${name}="([^"]*)"`, "u").exec(tag)?.[1];
const rateOf = (text) => {
  const [over, under = "1"] = (text ?? "").split("/");
  return Number(over) / Number(under);
};

/** The new files for one encode: name to content, from `read(name)`. */
export function filesAtLevel42(names, read) {
  const files = new Map();
  const notes = [];
  /** The new name of a first file, written once; null when it needs none. */
  const fixInit = (name) => {
    if (files.has(renamed(name))) return renamed(name);
    const changed = initAtLevel42(read(name));
    if (!changed) return null;
    files.set(renamed(name), changed);
    return renamed(name);
  };

  for (const name of names.filter((each) => each.endsWith(".m3u8"))) {
    const lines = read(name).toString("utf8").split("\n");
    let changed = false;
    lines.forEach((line, index) => {
      if (!line.startsWith("#EXT-X-STREAM-INF:")) return;
      const [, width, height] = /RESOLUTION=(\d+)x(\d+)/u.exec(line) ?? [];
      const rate = Number(/FRAME-RATE=([\d.]+)/u.exec(line)?.[1]);
      if (!/avc[13]\.[0-9a-f]{4}29/iu.test(line)) return;
      if (Number.isNaN(rate) && Number(height) >= 1080) {
        notes.push(`${name}: ${width}x${height} says no FRAME-RATE; left.`);
      }
      if (!needsLevel42(Number(width), Number(height), rate)) return;
      const at = lines.findIndex(
        (each, later) => later > index && each.trim() && !each.startsWith("#"),
      );
      const list = lines[at].trim();
      const text = read(list).toString("utf8");
      const first = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/u.exec(text)?.[1];
      const newFirst = first && fixInit(first);
      if (!newFirst) {
        notes.push(`${list}: left as it is, its first file is not level 4.1.`);
        return;
      }
      const piece = /^[^#\s].*$/mu.exec(text)?.[0].trim();
      if (piece && pieceRepeatsSettings(read(piece))) {
        notes.push(
          `${list}: its pieces repeat "level 4.1"; only the first file and the playlists are changed.`,
        );
      }
      files.set(
        renamed(list),
        Buffer.from(text.replaceAll(`URI="${first}"`, `URI="${newFirst}"`)),
      );
      lines[index] = codecs42(line);
      lines[at] = lines[at].replace(list, renamed(list));
      changed = true;
    });
    if (changed) files.set(renamed(name), Buffer.from(lines.join("\n")));
  }

  for (const name of names.filter((each) => each.endsWith(".mpd"))) {
    const old = read(name).toString("utf8");
    const text = old.replace(
      /(<AdaptationSet\b[^>]*>)([\s\S]*?)(<\/AdaptationSet>)/gu,
      (_all, set, inside, end) =>
        set +
        inside.replace(
          /(<Representation\b[^>]*?)(\/?>)((?:(?!<Representation\b)[\s\S])*?<\/Representation>)?/gu,
          (whole, tag, close, rest = "") => {
            const own = (key) => attribute(tag, key) ?? attribute(set, key);
            const codecs = own("codecs") ?? "";
            if (
              !/avc[13]\.[0-9a-f]{4}29/iu.test(codecs) ||
              !needsLevel42(
                Number(own("width")),
                Number(own("height")),
                rateOf(own("frameRate")),
              )
            ) {
              return whole;
            }
            const named =
              attribute(rest, "initialization") ?? attribute(rest, "sourceURL");
            const first = named?.replaceAll(
              "$RepresentationID$",
              () => attribute(tag, "id") ?? "",
            );
            if (!named || !first || first.includes("$")) {
              throw new Error(
                `${name}: a quality does not name its first file itself.`,
              );
            }
            const newFirst = fixInit(first);
            if (!newFirst) return whole;
            const label = attribute(tag, "codecs")
              ? tag.replace(
                  `codecs="${codecs}"`,
                  `codecs="${codecs42(codecs)}"`,
                )
              : `${tag} codecs="${codecs42(codecs)}"`;
            return (
              label + close + rest.replaceAll(`"${named}"`, `"${newFirst}"`)
            );
          },
        ) +
        end,
    );
    if (text !== old) files.set(renamed(name), Buffer.from(text));
  }
  return { files, notes };
}

if (import.meta.filename === process.argv[1]) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) {
    console.error("Usage: fix-level.mjs <folder> <new folder>");
    process.exit(1);
  }
  fs.mkdirSync(to, { recursive: true });
  if (fs.readdirSync(to).length > 0) {
    console.error(`${to} is not empty.`);
    process.exit(1);
  }
  const names = fs.readdirSync(from, { recursive: true }).map(String);
  const { files, notes } = filesAtLevel42(names, (name) =>
    fs.readFileSync(path.join(from, name)),
  );
  for (const [name, content] of files) {
    fs.mkdirSync(path.dirname(path.join(to, name)), { recursive: true });
    fs.writeFileSync(path.join(to, name), content, { flag: "wx" });
    console.log(name);
  }
  for (const note of notes) console.log(`Note: ${note}`);
  if (files.size === 0) console.log("Nothing to correct.");
}
