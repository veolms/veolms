import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A stylesheet a route links (an `import x from "./a.css?url"`) can be the
 * same file as the stylesheet of a page's code that imports it too. The
 * browser build then keeps one copy and names it after the code
 * (`SettingsPage-<hash>.css`), while the pages built on the server name it
 * after the file (`learning-<hash>.css`). React, finding a link in the built
 * page that its own render does not have, gave up on it and drew the whole
 * page again: every settings page opened by its address (2 Dec 2026, on
 * production too).
 *
 * So, in each built page, such a link is given the browser's name. And as
 * the page's code would then find its stylesheet already linked, the other
 * stylesheets of that code are linked just before the route's own, where it
 * would have put them: the route's stylesheets come after them, as they
 * always did on a page reached inside the app.
 */
const LINK =
  /<link rel="stylesheet" href="\/assets\/([\w.-]+\.css)"(?: [^>]*)?\/?>/g;
const HASH = /-([\w-]{8})\.css$/;

async function* htmlFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "assets") yield* htmlFiles(file);
    } else if (entry.name.endsWith(".html")) {
      yield file;
    }
  }
}

/** The stylesheets loaded with each piece of code, in Vite's order. */
function stylesheetsLoadedWith(code) {
  const lists = [];
  const map = /m\.f=(\[[^\]]*\])/.exec(code);
  if (!map) return lists;
  const files = JSON.parse(map[1]);
  for (const call of code.matchAll(/__vite__mapDeps\(\[([\d,]+)\]\)/g)) {
    lists.push(
      call[1]
        .split(",")
        .map((index) => files[Number(index)])
        .filter((file) => file?.endsWith(".css"))
        .map((file) => file.replace(/^assets\//, "")),
    );
  }
  return lists;
}

/**
 * What the built assets say about route stylesheets known by two names,
 * or null when there are none. Plain data: it can be handed to another
 * process, which aligns pages of its own with it.
 */
export async function readStylesheetAlignment(clientBuildDirectory) {
  const assets = path.join(clientBuildDirectory, "assets");
  const names = await readdir(assets);
  const stylesheets = names.filter(
    (name) => name.endsWith(".css") && !name.endsWith(".legacy.css"),
  );
  const named = new Set(); // what the browser's code asks for by name
  const urlConstants = []; // [stylesheets named together in one module]
  const loadedWith = []; // [stylesheets one import loads]
  for (const name of names.filter((file) => file.endsWith(".js"))) {
    const code = await readFile(path.join(assets, name), "utf8");
    const urls = [...code.matchAll(/["`']\/assets\/([\w.-]+\.css)["`']/g)].map(
      (match) => match[1],
    );
    urls.forEach((url) => named.add(url));
    if (urls.length > 0) urlConstants.push(urls);
    for (const list of stylesheetsLoadedWith(code)) {
      list.forEach((file) => named.add(file));
      loadedWith.push(list);
    }
  }
  const sameAs = new Map();
  for (const name of stylesheets) {
    if (named.has(name)) continue;
    const hash = HASH.exec(name)?.[1];
    if (!hash) continue;
    const twin = stylesheets.find(
      (other) =>
        other !== name && named.has(other) && HASH.exec(other)?.[1] === hash,
    );
    if (!twin) continue;
    const [a, b] = await Promise.all(
      [name, twin].map((file) => readFile(path.join(assets, file))),
    );
    if (a.equals(b)) sameAs.set(name, twin);
  }
  return sameAs.size === 0 ? null : { sameAs, urlConstants, loadedWith };
}

/** The page with those names aligned, or null when it links none of them. */
export function alignPageStylesheets(
  page,
  { sameAs, urlConstants, loadedWith },
) {
  let html = page;
  const renamed = [...html.matchAll(LINK)]
    .map((match) => match[1])
    .filter((name) => sameAs.has(name));
  if (renamed.length === 0) return null;
  for (const name of renamed) {
    const twin = sameAs.get(name);
    html = html.replaceAll(
      `<link rel="stylesheet" href="/assets/${name}"`,
      `<link rel="stylesheet" href="/assets/${twin}"`,
    );
    const linked = new Set([...html.matchAll(LINK)].map((m) => m[1]));
    const missing = [
      ...new Set(
        loadedWith
          .filter((list) => list.includes(twin))
          .flat()
          .filter((other) => other !== twin && !linked.has(other)),
      ),
    ];
    if (missing.length === 0) continue;
    // Before the first of the route's own stylesheets.
    const group = urlConstants.find((urls) => urls.includes(twin)) ?? [twin];
    const first = [...html.matchAll(LINK)].find((m) => group.includes(m[1]));
    if (!first) continue;
    const links = missing
      .map((other) => `<link rel="stylesheet" href="/assets/${other}"/>`)
      .join("");
    html = html.slice(0, first.index) + links + html.slice(first.index);
  }
  return html;
}

export async function alignRouteStylesheets(clientBuildDirectory) {
  const alignment = await readStylesheetAlignment(clientBuildDirectory);
  if (!alignment) return;
  let pages = 0;
  for await (const file of htmlFiles(clientBuildDirectory)) {
    const html = alignPageStylesheets(await readFile(file, "utf8"), alignment);
    if (html === null) continue;
    await writeFile(file, html);
    pages += 1;
  }
  console.log(
    `Route stylesheets: ${[...alignment.sameAs].map(([a, b]) => `${a} -> ${b}`).join(", ")} in ${pages} pages.`,
  );
}
