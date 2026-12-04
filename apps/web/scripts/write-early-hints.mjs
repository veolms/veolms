import fs from "node:fs/promises";
import path from "node:path";

export const EARLY_HINTS_COMMENT =
  "# Early Hints: the Link lines below go to every page, and each rule after this block takes them off files with `! Link` (scripts/write-early-hints.mjs).";

/** Cloudflare's limits for `_headers` (Workers Static Assets). */
const MAX_HEADER_RULES = 100;
const MAX_LINE_LENGTH = 2000;

const ALL_RULE = "/*";
/** Always files, wherever they are: React Router's page data. */
const ALWAYS_FILE_RULES = ["/*.data"];
/** Build output that is never served as a URL. */
const NOT_SERVED = new Set(["_headers", "_redirects"]);

/**
 * Adds `Link` headers to the build's `_headers`, so Cloudflare can answer a
 * page request with `103 Early Hints` and the browser starts on them before
 * the page itself arrives (zone setting Speed > Content Optimization >
 * Early Hints; Chrome and Edge act on them, other browsers ignore them).
 *
 * Only what every page asks for first, at high priority, in its head:
 *
 * - the connections to other origins (API, video CDN): a phone saves the
 *   DNS, TCP and TLS round trips before the first request there;
 * - the Manrope font, which the first paint's text waits for.
 *
 * Not the page's code or its large stylesheets. Critical CSS is inlined,
 * the full stylesheets are deliberately deferred, and the code is held back
 * until the page has painted (src/bootstrap/startupModules.ts). Hinting them
 * would ask for all of it at once and take the line from the page and its
 * picture, the exact thing those were built to avoid.
 *
 * Every URL is a page unless it is a file, so the hints go in the one `/*`
 * block (the security headers' block), and every rule for files gets
 * `! Link`. That covers pages served by the website Worker (the app shell
 * at `/__spa-fallback`), courses published after the build and both
 * trailing-slash forms, in a handful of rules. A detach only removes what
 * an earlier rule added, so `/*` is moved above all other rules.
 *
 * The file rules are read from the build, not from a list: every top-level
 * folder without a page (`/assets/*`, `/static/*`, …), every top-level file
 * that is not a page (`/sw.js`, …), and `/*.data`. An existing rule for one
 * gets `! Link` added; a missing one is written. A file missed here would
 * only carry a few hundred bytes it does not need: Cloudflare sends Early
 * Hints only for page URLs (no extension, or .html).
 *
 * Each path appears in `_headers` once. Workers Static Assets gives a
 * request every matching rule's headers and joins a repeated header with
 * commas (two `Cache-Control` values that contradict each other); Pages
 * and older local tooling keep only the last block instead, which would
 * drop headers. Either way the file would say something other than it
 * seems to, so the build refuses it.
 *
 * Every page gets the home page's hints. That holds while all pages share
 * root.tsx's head (same origins, same font). Local-only origins (a `.env`
 * CDN_URL of http://localhost:9000) are left out: a visitor's browser
 * cannot reach them. So is a relative address, which is the site's own
 * origin: preconnect does nothing for that. Running it again gives the
 * same file.
 *
 * This step owns every `Link:` line in the `/*` block and every `! Link`
 * line in the file: it removes them and writes its own. To hint something
 * else, add it to the page's head (root.tsx), not to public/_headers.
 */
export async function writeEarlyHints(clientBuildDirectory) {
  const html = await fs.readFile(
    path.join(clientBuildDirectory, "index.html"),
    "utf8",
  );
  const links = earlyHintLinks(html);

  const headersPath = path.join(clientBuildDirectory, "_headers");
  const existing = await fs.readFile(headersPath, "utf8").catch(() => "");
  const { preamble, blocks, trailer } = parseHeadersFile(existing);

  // This step's earlier output, so a second run gives the same file.
  for (const block of blocks) {
    block.comments = block.comments.filter(
      (line) => line !== EARLY_HINTS_COMMENT,
    );
    block.headers = block.headers.filter(
      (line) =>
        line !== EARLY_HINTS_COMMENT &&
        line.trim() !== "! Link" &&
        !(block.rule === ALL_RULE && /^\s*Link:/iu.test(line)),
    );
  }

  let allBlock = blocks.find((block) => block.rule === ALL_RULE);
  if (!allBlock) {
    allBlock = { comments: [], rule: ALL_RULE, headers: [] };
    blocks.push(allBlock);
  }
  const others = blocks.filter((block) => block !== allBlock);

  if (links.length > 0) {
    allBlock.comments.push(EARLY_HINTS_COMMENT);
    allBlock.headers.push(...links.map((value) => `  Link: ${value}`));

    for (const rule of await fileRules(clientBuildDirectory)) {
      let block = others.find((candidate) => candidate.rule === rule);
      if (!block) {
        block = { comments: [], rule, headers: [] };
        others.push(block);
      }
      block.headers.unshift("  ! Link");
    }
  } else {
    console.warn("Early Hints: the home page has no preconnect or font link.");
  }
  // Drop rules this step wrote before that no longer have a header.
  const kept = others.filter((block) => block.headers.length > 0);

  const content = `${[
    ...(preamble.length > 0 ? [preamble.join("\n")] : []),
    ...[allBlock, ...kept].map((block) =>
      [...block.comments, block.rule, ...block.headers].join("\n"),
    ),
    ...(trailer.length > 0 ? [trailer.join("\n")] : []),
  ].join("\n\n")}\n`;

  checkHeadersFile(content);
  await fs.writeFile(headersPath, content);
}

/**
 * Splits `_headers` into blocks: comment lines, the rule, its header lines.
 * Lines before the first rule that are not a rule's comments stay as they
 * are (`preamble`).
 */
function parseHeadersFile(text) {
  const blocks = [];
  const preamble = [];
  let comments = [];
  let current = null;
  for (const line of text.replace(/\r\n?/gu, "\n").split("\n")) {
    if (line.trim() === "") {
      current = null;
      if (comments.length > 0 && blocks.length === 0) {
        preamble.push(...comments, "");
        comments = [];
      }
      continue;
    }
    if (line.startsWith("#")) {
      // Inside a block it stays with that block's headers.
      if (current) current.headers.push(line);
      else comments.push(line);
    } else if (!/^\s/u.test(line)) {
      current = { comments, rule: line.trim(), headers: [] };
      comments = [];
      blocks.push(current);
    } else if (current) {
      current.headers.push(line);
    }
  }
  while (preamble.at(-1) === "") preamble.pop();
  // Comments after the last rule.
  return { preamble, blocks, trailer: comments };
}

/** The rules for what the build serves that is not a page. */
async function fileRules(clientBuildDirectory) {
  const rules = [];
  const entries = await fs.readdir(clientBuildDirectory, {
    withFileTypes: true,
  });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (NOT_SERVED.has(entry.name)) continue;
    // Cloudflare would read these as a pattern (`:name`, `*`), a comment or
    // a header line, not as the name.
    if (/[:*\s]/u.test(entry.name) || entry.name.startsWith("#")) {
      throw new Error(
        `Early Hints: the build has a top-level "${entry.name}", which _headers cannot name.`,
      );
    }
    if (entry.isDirectory()) {
      const pages = await containsPage(
        path.join(clientBuildDirectory, entry.name),
      );
      if (!pages) rules.push(`/${entry.name}/*`);
    } else if (!/\.(?:html|data)$/u.test(entry.name)) {
      rules.push(`/${entry.name}`);
    }
  }
  return [...rules, ...ALWAYS_FILE_RULES];
}

async function containsPage(directory) {
  const entries = await fs.readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return entries.some((entry) => entry.isFile() && entry.name === "index.html");
}

/** Refuses a file Cloudflare would read differently from how it reads. */
function checkHeadersFile(content) {
  const lines = content.split("\n");
  const rules = lines
    .filter(
      (line) => line !== "" && !line.startsWith("#") && !/^\s/u.test(line),
    )
    .map((line) => line.trim());

  const repeated = rules.filter((rule, index) => rules.indexOf(rule) !== index);
  if (repeated.length > 0) {
    throw new Error(
      `_headers names ${[...new Set(repeated)].join(", ")} more than once: ` +
        "Cloudflare would merge or drop the blocks.",
    );
  }
  if (rules.length > MAX_HEADER_RULES) {
    throw new Error(
      `_headers has ${rules.length} rules; Cloudflare reads at most ${MAX_HEADER_RULES}.`,
    );
  }
  // A detach removes only what an earlier rule added. writeEarlyHints always
  // puts `/*` first, so today this cannot fail: it guards a later change to
  // the order.
  const { blocks } = parseHeadersFile(content);
  const addsLink = (block) =>
    block.headers.some((line) => /^\s*Link:/iu.test(line));
  const removesLink = (block) =>
    block.headers.some((line) => line.trim() === "! Link");
  const firstAdding = blocks.findIndex(addsLink);
  const tooEarly = blocks.filter(
    (block, index) =>
      removesLink(block) && (firstAdding === -1 || index < firstAdding),
  );
  if (tooEarly.length > 0) {
    throw new Error(
      `_headers: ${tooEarly.map((block) => block.rule).join(", ")} come before ` +
        "the rule that adds Link, so their `! Link` removes nothing.",
    );
  }
  // public/_headers' rules have to survive (the security plugin rewrites
  // the file too): a hashed asset without its year-long cache would be
  // downloaded again on every visit.
  const assets = blocks.find((block) => block.rule === "/assets/*");
  if (!assets?.headers.some((line) => /^\s*Cache-Control:/iu.test(line))) {
    throw new Error(
      "_headers: /assets/* has no Cache-Control. public/_headers' rules were lost.",
    );
  }
  // The Content-Security-Policy line grows with every source the build's
  // settings add (CSP_EXTRA_SOURCES, media addresses).
  const tooLong = lines
    .map((line, index) => ({ number: index + 1, length: line.length }))
    .filter(({ length }) => length > MAX_LINE_LENGTH);
  if (tooLong.length > 0) {
    throw new Error(
      `_headers line ${tooLong
        .map(({ number, length }) => `${number} (${length} characters)`)
        .join(", ")} is longer than Cloudflare's ${MAX_LINE_LENGTH}.`,
    );
  }
}

function earlyHintLinks(html) {
  const headEnd = html.indexOf("</head>");
  const head = headEnd === -1 ? html : html.slice(0, headEnd);
  const links = [];
  for (const [tag] of head.matchAll(/<link\b[^>]*>/giu)) {
    const attributes = readAttributes(tag);
    const rel = attributes.get("rel")?.toLowerCase();
    const href = attributes.get("href");
    if (!href) continue;
    // As the tag says it: `use-credentials` is a different request (and
    // connection) from the bare or `anonymous` form.
    const crossoriginValue = attributes.get("crossorigin")?.toLowerCase();
    const crossorigin =
      crossoriginValue === undefined
        ? ""
        : crossoriginValue === "use-credentials"
          ? "; crossorigin=use-credentials"
          : "; crossorigin";

    let value;
    if (rel === "preconnect") {
      if (isLocalOnlyOrigin(href)) continue;
      value = `<${href}>; rel=preconnect${crossorigin}`;
    } else if (rel === "preload" && attributes.get("as") === "font") {
      const type = attributes.get("type");
      value = `<${href}>; rel=preload; as=font${type ? `; type="${type}"` : ""}${crossorigin}`;
    }
    if (value && !links.includes(value)) links.push(value);
  }
  return links;
}

/**
 * A build made with a local `.env` (CDN_URL=http://localhost:9000/…) points
 * at this machine. A visitor's browser cannot reach that, and an `http:`
 * origin is no use to an `https:` page, so it is never hinted.
 */
function isLocalOnlyOrigin(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    // Relative: the site's own origin, already connected.
    return true;
  }
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  return (
    url.protocol !== "https:" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    /^127\./u.test(host)
  );
}

function readAttributes(tag) {
  const attributes = new Map();
  for (const match of tag.matchAll(
    /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gu,
  )) {
    const name = match[1].toLowerCase();
    if (name === "link") continue;
    attributes.set(name, match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}
