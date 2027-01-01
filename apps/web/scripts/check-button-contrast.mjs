import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Checks that the main button's words are readable on its fill in every
 * colour theme: white (or the theme's own) words on `--button-primary` at
 * 4.5:1 or better (WCAG AA for normal text), and a helper button's words,
 * `--text` on `--button-helper`, on every palette. Exits 1 with one line per
 * theme that falls short. The hover's contrast is printed as a note only:
 * the spec keeps ocean dark's hover `#5577ea` at 4.0:1 on purpose.
 *
 * Reads the 16 dark and 16 light palette files and each
 * `[data-lesson-theme]` block that sets `--accent`. A light palette is
 * resolved over its dark file, as the browser does: `:root[data-palette]`
 * matches in light mode too. A missing button token falls back to
 * `--accent`, `--accent-hover` and `--on-accent`, as `theme-contract.css`
 * does.
 *
 * `--suggest` prints, for each theme whose accent has a hue (HSL
 * saturation 0.15 or more), the value the rule gives: white words; the
 * fill is the accent if white already reads at 4.5:1 on it, otherwise the
 * accent mixed with black in sRGB in 2% steps until it does; the hover is
 * the fill mixed 8% toward white on a dark theme, 8% toward black on a
 * light one.
 *
 * It also checks the lab row's level words (`--level-easy`,
 * `--level-medium`, `--level-hard` in lesson-editor.css: a status colour
 * mixed with `--text`) at 4.5:1 on `--canvas`, `--surface` and
 * `--selected` in every palette, dark and light, and prints the lowest.
 *
 * Usage: node scripts/check-button-contrast.mjs [--suggest]
 */

const MIN_CONTRAST = 4.5;
const MIN_SATURATION = 0.15;

const here = path.dirname(fileURLToPath(import.meta.url));
const stylesDir = path.join(here, "..", "src", "styles");
const contractFile = path.join(stylesDir, "base", "theme-contract.css");
const themesDir = path.join(stylesDir, "themes");
const lessonThemesFile = path.join(stylesDir, "features", "lesson-themes.css");
const lessonEditorFile = path.join(
  here,
  "..",
  "src",
  "components",
  "lesson-editor",
  "lesson-editor.css",
);

/**
 * The lab row's level words (Easy, Medium, Hard; "Only in notes" uses the
 * medium one): text-safe tokens from lesson-editor.css, checked on the
 * list's surfaces (a row on `--canvas` or `--surface`, the chosen row on
 * `--selected`).
 */
const LEVEL_WORDS = ["--level-easy", "--level-medium", "--level-hard"];
const LEVEL_SURFACES = ["--canvas", "--surface", "--selected"];

/** Every `selector { … }` block of a stylesheet, comments and imports removed. */
function readBlocks(css) {
  const text = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import[^;]+;/g, "");
  const blocks = [];
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = new Map();
    for (const part of match[2].split(";")) {
      const found = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(part);
      if (found) declarations.set(found[1], found[2].replace(/\s+/g, " "));
    }
    blocks.push({
      selector: match[1].trim().replace(/\s+/g, " "),
      declarations,
    });
  }
  return blocks;
}

function merge(...maps) {
  const merged = new Map();
  for (const map of maps)
    for (const [key, value] of map) merged.set(key, value);
  return merged;
}

function parseHex(value) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (!hex) return null;
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : hex;
  return [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16));
}

function parseRgb(value) {
  const found = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/i.exec(value);
  return found ? found.slice(1, 4).map(Number) : null;
}

/**
 * A token's colour as `[r, g, b]`, following `var()` and resolving
 * `color-mix(in srgb, A N%, B)` as the browser does (unrounded); null if
 * it is not a colour this script can read.
 */
function resolveColor(tokens, name, seen = new Set()) {
  if (seen.has(name)) return null;
  seen.add(name);
  const value = tokens.get(name);
  if (!value) return null;
  return resolveValue(tokens, value, seen);
}

function resolveValue(tokens, value, seen) {
  const text = value.trim();
  const reference = /^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]+))?\)$/.exec(text);
  if (reference) {
    return (
      resolveColor(tokens, reference[1], new Set(seen)) ??
      (reference[2] ? resolveValue(tokens, reference[2], seen) : null)
    );
  }
  const mixed = /^color-mix\(\s*in srgb\s*,([\s\S]+)\)$/i.exec(text);
  if (mixed) {
    const parts = splitTopLevel(mixed[1]);
    if (parts.length !== 2) return null;
    const [first, second] = parts.map((part) => {
      const found = /^([\s\S]+?)\s+(\d+(?:\.\d+)?)%$/.exec(part.trim());
      return found
        ? { color: found[1], share: Number(found[2]) / 100 }
        : { color: part.trim(), share: null };
    });
    const a = resolveValue(tokens, first.color, new Set(seen));
    const b = resolveValue(tokens, second.color, new Set(seen));
    if (!a || !b) return null;
    const share =
      first.share ?? (second.share === null ? 0.5 : 1 - second.share);
    return a.map((channel, index) => channel * share + b[index] * (1 - share));
  }
  return parseHex(text) ?? parseRgb(text);
}

/** Splits `a, b` at the commas outside parentheses. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    if (text[index] === "(") depth++;
    else if (text[index] === ")") depth--;
    else if (text[index] === "," && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function toHex(rgb) {
  return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function saturation(rgb) {
  const [r, g, b] = rgb.map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return 0;
  return (max - min) / (1 - Math.abs(2 * lightness - 1));
}

/** `share` of `toward` mixed into `rgb` in sRGB, rounded to whole channels. */
function mix(rgb, toward, share) {
  return rgb.map((channel, index) =>
    Math.round(channel * (1 - share) + toward[index] * share),
  );
}

const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

function suggestFor(theme) {
  const accent = resolveColor(theme.tokens, "--accent");
  if (!accent || saturation(accent) < MIN_SATURATION) return null;
  let fill = accent;
  for (
    let step = 0;
    contrast(WHITE, fill) < MIN_CONTRAST && step <= 50;
    step++
  ) {
    fill = mix(accent, BLACK, (step + 1) * 0.02);
  }
  const hover = mix(fill, theme.dark ? WHITE : BLACK, 0.08);
  return { fill, hover };
}

async function loadThemes() {
  const contract = readBlocks(await readFile(contractFile, "utf8")).find(
    (block) => block.selector === ":root",
  );
  const editorBlocks = readBlocks(await readFile(lessonEditorFile, "utf8"));
  const editorRoot =
    editorBlocks.find((block) => block.selector === ":root")?.declarations ??
    new Map();
  const editorLight =
    editorBlocks.find((block) => block.selector === ':root[data-theme="light"]')
      ?.declarations ?? new Map();
  // The editor's tokens (status colours, level words) set nothing a palette
  // sets, so they are laid under the palette's own.
  const base = merge(contract?.declarations ?? new Map(), editorRoot);
  const themes = [];

  const darkFiles = (await readdir(path.join(themesDir, "dark")))
    .filter((file) => file.endsWith(".css"))
    .sort();
  for (const file of darkFiles) {
    const name = file.replace(/\.css$/, "");
    const darkTokens = merge(
      ...readBlocks(
        await readFile(path.join(themesDir, "dark", file), "utf8"),
      ).map((block) => block.declarations),
    );
    themes.push({
      label: `${name} dark`,
      file: `themes/dark/${file}`,
      dark: true,
      tokens: merge(base, darkTokens),
    });
    const lightPath = path.join(themesDir, "light", file);
    const lightTokens = merge(
      ...readBlocks(await readFile(lightPath, "utf8")).map(
        (block) => block.declarations,
      ),
    );
    themes.push({
      label: `${name} light`,
      file: `themes/light/${file}`,
      dark: false,
      tokens: merge(base, editorLight, darkTokens, lightTokens),
    });
  }

  // A lesson theme re-points tokens on an element inside the page, so the
  // page's own (already computed) button tokens show through unless the
  // block sets them itself.
  for (const block of readBlocks(await readFile(lessonThemesFile, "utf8"))) {
    if (!block.declarations.has("--accent")) continue;
    const name =
      /data-lesson-theme="([^"]+)"/.exec(block.selector)?.[1] ?? block.selector;
    const dark = !block.selector.includes('data-theme="light"');
    themes.push({
      label: `lesson ${name} ${dark ? "dark" : "light"}`,
      file: "features/lesson-themes.css",
      dark,
      lesson: true,
      own: block.declarations,
      tokens: merge(
        new Map([
          ["--button-primary", "var(--accent)"],
          ["--button-primary-hover", "var(--accent-hover)"],
          ["--on-button-primary", "var(--on-accent)"],
        ]),
        block.declarations,
      ),
    });
  }
  return themes;
}

function color(tokens, name, fallback) {
  return resolveColor(tokens, tokens.has(name) ? name : fallback);
}

const suggest = process.argv.includes("--suggest");
const themes = await loadThemes();
const failures = [];

for (const theme of themes) {
  const fill = color(theme.tokens, "--button-primary", "--accent");
  const hover = color(theme.tokens, "--button-primary-hover", "--accent-hover");
  const words = color(theme.tokens, "--on-button-primary", "--on-accent");
  if (!fill || !words) {
    failures.push(
      `${theme.label} (${theme.file}): the button's fill or words are not a plain colour`,
    );
    continue;
  }
  const ratio = contrast(fill, words);
  const hoverRatio = hover ? contrast(hover, words) : null;
  const pass = ratio >= MIN_CONTRAST;
  console.log(
    `${pass ? "ok  " : "FAIL"} ${theme.label.padEnd(20)} ${toHex(words)} on ${toHex(fill)} ${ratio.toFixed(2)}:1` +
      (hoverRatio === null
        ? ""
        : `  (note: hover ${toHex(hover)} ${hoverRatio.toFixed(2)}:1)`),
  );
  if (!pass) {
    failures.push(
      `${theme.label} (${theme.file}): ${toHex(words)} on ${toHex(fill)} is ${ratio.toFixed(2)}:1, under ${MIN_CONTRAST}:1`,
    );
  }
  if (theme.lesson && !theme.own.has("--button-primary")) {
    failures.push(
      `${theme.label} (${theme.file}): sets --accent but not --button-primary, so the page's button shows through`,
    );
  }
  // A helper button's words are --text on --button-helper. A lesson theme
  // does not set its own helper (the page's shows through), so only the
  // palettes are checked.
  if (theme.lesson) continue;
  const helper = resolveColor(theme.tokens, "--button-helper");
  const text = resolveColor(theme.tokens, "--text");
  if (!helper || !text) {
    failures.push(
      `${theme.label} (${theme.file}): the helper button's fill or words are not a plain colour`,
    );
    continue;
  }
  const helperRatio = contrast(helper, text);
  const helperPass = helperRatio >= MIN_CONTRAST;
  console.log(
    `${helperPass ? "ok  " : "FAIL"} ${theme.label.padEnd(20)} helper ${toHex(text)} on ${toHex(helper)} ${helperRatio.toFixed(2)}:1`,
  );
  if (!helperPass) {
    failures.push(
      `${theme.label} (${theme.file}): helper words ${toHex(text)} on ${toHex(helper)} are ${helperRatio.toFixed(2)}:1, under ${MIN_CONTRAST}:1`,
    );
  }
}

// The lab row's level words, on every palette (a lesson theme does not
// reach the lab list).
let lowestLevel = null;
for (const theme of themes) {
  if (theme.lesson) continue;
  for (const word of LEVEL_WORDS) {
    const ink = resolveColor(theme.tokens, word);
    if (!ink) {
      failures.push(
        `${theme.label}: ${word} is not a colour this script can read`,
      );
      continue;
    }
    for (const surface of LEVEL_SURFACES) {
      const ground = resolveColor(theme.tokens, surface);
      if (!ground) {
        failures.push(`${theme.label}: ${surface} is not a plain colour`);
        continue;
      }
      const ratio = contrast(ink, ground);
      if (!lowestLevel || ratio < lowestLevel.ratio)
        lowestLevel = { ratio, theme: theme.label, word, surface };
      if (ratio < MIN_CONTRAST) {
        failures.push(
          `${theme.label} (${theme.file}): ${word} ${toHex(ink)} on ${surface} ${toHex(ground)} is ${ratio.toFixed(2)}:1, under ${MIN_CONTRAST}:1`,
        );
      }
    }
  }
}
if (lowestLevel) {
  console.log(
    `\nLevel words (${LEVEL_WORDS.join(", ")}) on ${LEVEL_SURFACES.join(", ")} in ${themes.filter((theme) => !theme.lesson).length} palettes: lowest ${lowestLevel.ratio.toFixed(2)}:1 (${lowestLevel.word} on ${lowestLevel.surface}, ${lowestLevel.theme}).`,
  );
}

if (suggest) {
  console.log("\nSuggested values (white words):");
  for (const theme of themes) {
    const picked = suggestFor(theme);
    if (!picked) {
      console.log(`  ${theme.label.padEnd(20)} no hue: keeps --accent`);
      continue;
    }
    console.log(
      `  ${theme.label.padEnd(20)} --button-primary: ${toHex(picked.fill)}; --button-primary-hover: ${toHex(picked.hover)}; --on-button-primary: #ffffff;` +
        `  (${contrast(WHITE, picked.fill).toFixed(2)}:1, hover ${contrast(WHITE, picked.hover).toFixed(2)}:1)`,
    );
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} theme(s) fail:`);
  for (const line of failures) console.error(line);
  process.exit(1);
}
console.log(`\nAll ${themes.length} themes pass ${MIN_CONTRAST}:1.`);
