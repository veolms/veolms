/**
 * SVG pictures kept inside notes are cleaned before they are saved: no
 * script, no event handlers, no links or CSS that leave the picture, no
 * foreignObject. Normal diagrams keep every drawing part.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LessonNoteDoc, NoteBlock } from "@veolms/contracts";
import { isNoteSvg } from "@veolms/contracts";
import { JSDOM } from "jsdom";

import {
  cleanNoteDocSvgs,
  cleanNoteSvg,
  cleanSvgCss,
} from "./note-svg-clean.ts";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
const { DOMParser } = new JSDOM("").window;

function clean(svg: string): string {
  const out = cleanNoteSvg(svg);
  assert.ok(out !== null, `expected ${svg} to be cleaned, not refused`);
  return out;
}

function parses(svg: string): boolean {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  return (
    doc.getElementsByTagName("parsererror").length === 0 &&
    doc.documentElement.localName === "svg"
  );
}

/** Every element name and its attributes, in document order. */
function shape(svg: string): string[] {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  return [...doc.getElementsByTagName("*")].map(
    (el) =>
      `${el.localName}[${[...el.attributes]
        .map((a) => `${a.name}=${a.value}`)
        .sort()
        .join(" ")}]`,
  );
}

await test("removes script elements and their text", () => {
  const out = clean(
    `<svg ${NS}><script>alert(1)</script><script href="https://x/a.js"/><circle r="4"/></svg>`,
  );
  assert.doesNotMatch(out, /script|alert/i);
  assert.match(out, /<circle r="4"\/>/);
});

await test("removes every on* attribute", () => {
  const out = clean(
    `<svg ${NS} onload="alert(1)"><circle r="4" onclick="x()" onMouseOver="y()"/></svg>`,
  );
  assert.doesNotMatch(out, /\bon\w+=/i);
  assert.match(out, /<circle r="4"\/>/);
});

await test("removes javascript: links in any case or encoding", () => {
  for (const href of [
    "javascript:alert(1)",
    " JaVaScRiPt:alert(1)",
    "&#106;avascript:alert(1)",
    "java&#x09;script:alert(1)",
  ]) {
    const out = clean(
      `<svg ${NS} ${XLINK}><a href="${href}"><circle r="4"/></a><a xlink:href="${href}"><rect width="1" height="1"/></a></svg>`,
    );
    assert.doesNotMatch(out, /javascript/i, href);
    assert.doesNotMatch(out, /href=/, href);
    assert.match(out, /<circle r="4"\/>/, href);
    assert.match(out, /<rect width="1" height="1"\/>/, href);
  }
});

await test("removes links that leave the picture, keeps #id and embedded raster images", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const out = clean(
    `<svg ${NS} ${XLINK}><defs><circle id="c" r="4"/></defs>` +
      `<use href="#c"/><use xlink:href="#c"/>` +
      `<use href="https://evil.example/s.svg#c"/>` +
      `<image href="${png}" width="2" height="2"/>` +
      `<image href="https://evil.example/p.png"/>` +
      `<image href="data:image/svg+xml;base64,PHN2Zz4="/>` +
      `<image href="data:text/html,&lt;script&gt;"/>` +
      `<feImage href="https://evil.example/f.png"/></svg>`,
  );
  assert.doesNotMatch(out, /evil|text\/html|image\/svg/);
  assert.equal(out.match(/href="#c"/g)?.length, 2);
  assert.ok(out.includes(`href="${png}"`));
});

await test("removes foreignObject and keeps draw.io's plain text copy", () => {
  const out = clean(
    `<svg ${NS}><switch><foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml" onclick="x()">Label</div></foreignObject><text x="1" y="1">Label</text></switch></svg>`,
  );
  assert.doesNotMatch(out, /foreignObject|div|onclick/);
  assert.match(out, /<switch><text x="1" y="1">Label<\/text><\/switch>/);
});

await test("removes outside CSS from style elements and style attributes", () => {
  const out = clean(
    `<svg ${NS}><style>@import url(https://evil.example/a.css); @import "https://evil.example/b.css";` +
      `.a{fill:url(#g);animation:spin 2s infinite} .b{background:url("https://evil.example/t.png")}` +
      ` @keyframes spin{to{transform:rotate(1turn)}}</style>` +
      `<linearGradient id="g"/><circle class="a" r="4" style="fill:url(https://evil.example/x);stroke:red"/></svg>`,
  );
  assert.doesNotMatch(out, /evil|@import/);
  assert.match(out, /fill:url\(#g\);animation:spin 2s infinite/);
  assert.match(out, /@keyframes spin/);
  assert.match(out, /stroke:red/);
});

await test("drops CSS that hides a url behind escapes", () => {
  const out = clean(
    `<svg ${NS}><style>.a{background:u\\72l(https://evil.example/x)}</style><circle r="4" style="fill:\\75rl(https://evil.example/y)"/></svg>`,
  );
  assert.doesNotMatch(out, /evil/);
  assert.match(out, /<circle r="4"/);
});

await test("removes animations that change links, style or handlers, keeps others", () => {
  const out = clean(
    `<svg ${NS}><a><animate attributeName="href" to="javascript:alert(1)"/>` +
      `<set attributeName="xlink:href" to="javascript:x"/><set attributeName="onclick" to="x()"/>` +
      `<animate attributeName="style" to="fill:url(https://evil.example/x)"/>` +
      `<text>x</text></a>` +
      `<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="2s"/>` +
      `<animate attributeName="opacity" values="0;1" dur="1s"/></svg>`,
  );
  assert.doesNotMatch(out, /javascript|evil|onclick|"href"|xlink:href|"style"/);
  assert.match(
    out,
    /<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="2s"\/>/,
  );
  assert.match(
    out,
    /<animate attributeName="opacity" values="0;1" dur="1s"\/>/,
  );
});

await test("removes iframes, embeds and objects", () => {
  const out = clean(
    `<svg ${NS}><iframe src="https://evil.example"/><embed src="x"/><object data="x"/><circle r="4"/></svg>`,
  );
  assert.doesNotMatch(out, /iframe|embed|object|evil/);
});

await test("refuses entity declarations and text that is not SVG", () => {
  assert.equal(
    cleanNoteSvg(
      `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><svg ${NS}><text>&b;</text></svg>`,
    ),
    null,
  );
  assert.equal(cleanNoteSvg(`<svg ${NS}><g></svg>`), null);
  assert.equal(cleanNoteSvg(`<html><body/></html>`), null);
  assert.equal(cleanNoteSvg(`<?xml version="1.0"?><html ${NS}/>`), null);
});

await test("adds the SVG namespace when the root has none", () => {
  const out = clean(
    `<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>`,
  );
  assert.ok(out.startsWith(`<svg ${NS}`));
  assert.match(out, /<rect width="1" height="1"\/>/);
});

const DIAGRAMS: Record<string, string> = {
  "hand-drawn": `<svg ${NS} viewBox="0 0 120 60" width="120" height="60"><rect x="5" y="5" width="50" height="30" rx="4" fill="#eef" stroke="#336"/><path d="M55 20 L80 20" stroke="#336" marker-end="url(#arrow)"/><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z"/></marker></defs><text x="10" y="24" font-family="sans-serif" font-size="10">Client</text></svg>`,
  "Figma with nbsp and namespaces": `<?xml version="1.0" encoding="UTF-8"?>\n<svg ${NS} ${XLINK} width="40" height="20" fill="none"><g clip-path="url(#clip0)" filter="url(#f1)"><text fill="#000" xml:space="preserve" style="white-space: pre" font-size="8"><tspan x="0" y="10">A B</tspan></text><use xlink:href="#r" fill="red"/></g><defs><rect id="r" width="4" height="4"/><clipPath id="clip0"><rect width="40" height="20"/></clipPath><filter id="f1" x="0" y="0" width="40" height="20" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feGaussianBlur stdDeviation="2"/></filter><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1" gradientUnits="userSpaceOnUse"><stop stop-color="#fff"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/></linearGradient></defs></svg>`,
  "Excalidraw with embedded font and picture": `<svg ${NS} version="1.1" viewBox="0 0 20 20" width="20" height="20"><defs><style class="style-fonts">@font-face { font-family: "Virgil"; src: url("data:font/woff2;base64,d09GMgAB"); }</style></defs><rect x="0" y="0" width="20" height="20" fill="#ffffff"/><image href="data:image/png;base64,iVBORw0KGgo=" x="2" y="2" width="4" height="4" preserveAspectRatio="none"/><g stroke-linecap="round"><path d="M1 1 C 5 5, 10 10, 19 19" stroke="#1e1e1e" stroke-width="1" fill="none"/></g></svg>`,
  "CSS animation": `<svg ${NS} viewBox="0 0 10 10"><style><![CDATA[ .dot { animation: pulse 1s infinite alternate; } @keyframes pulse { from { opacity: .2 } to { opacity: 1 } } ]]></style><circle class="dot" cx="5" cy="5" r="3"/></svg>`,
  "nested svg and patterns": `<svg ${NS} viewBox="0 0 10 10"><defs><pattern id="p" width="2" height="2" patternUnits="userSpaceOnUse"><path d="M0 0h1v1H0z"/></pattern><mask id="m"><rect width="10" height="10" fill="white"/></mask></defs><svg x="1" y="1" width="5" height="5" viewBox="0 0 1 1"><rect width="1" height="1" fill="url(#p)" mask="url(#m)"/></svg><polyline points="0,0 5,5 10,0" opacity="0.5"/><ellipse cx="5" cy="5" rx="2" ry="1"/></svg>`,
};

for (const [name, svg] of Object.entries(DIAGRAMS)) {
  await test(`keeps a normal diagram whole: ${name}`, () => {
    const out = clean(svg);
    assert.ok(parses(out), "still parses as XML");
    assert.ok(isNoteSvg(out));
    assert.deepEqual(shape(out), shape(svg));
  });
}

await test("Figma's no-break space comes back as XML, not &nbsp;", () => {
  const out = clean(DIAGRAMS["Figma with nbsp and namespaces"]!);
  assert.doesNotMatch(out, /&nbsp;/);
  assert.ok(out.includes("A B"));
});

function image(svg: string): NoteBlock {
  return {
    type: "image",
    svg,
    alt: "",
    caption: [],
    width: 1,
    align: "center",
  };
}

await test("cleans every SVG in a document: images in columns, callout icons in toggles", () => {
  const unsafe = `<svg ${NS}><script>alert(1)</script><circle r="4"/></svg>`;
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      image(unsafe),
      {
        type: "columns",
        widths: [0.5, 0.5],
        gap: "md",
        stackOrder: "normal",
        columns: [
          { type: "column", children: [image(unsafe)] },
          { type: "column", children: [] },
        ],
      },
      {
        type: "toggle",
        summary: [],
        children: [
          {
            type: "callout",
            icon: { svg: unsafe },
            color: "default",
            gap: "md",
            content: [],
            children: [],
          },
        ],
      },
    ],
  } as LessonNoteDoc;
  const out = cleanNoteDocSvgs(doc);
  assert.ok(out);
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /script/);
  assert.equal(text.match(/<circle r=\\"4\\"\/>/g)?.length, 3);
});

await test("a document with an SVG that cannot be read is refused", () => {
  const doc = {
    schemaVersion: 1,
    blocks: [image(`<svg ${NS}><g></svg>`)],
  } as LessonNoteDoc;
  assert.equal(cleanNoteDocSvgs(doc), null);
});

/** Runs `work` and fails when it takes longer than `ms`. */
function finishesWithin<T>(ms: number, work: () => T): T {
  const start = performance.now();
  const result = work();
  const took = performance.now() - start;
  assert.ok(took < ms, `took ${Math.round(took)} ms, more than ${ms} ms`);
  return result;
}

const LONGEST = 150_000;

await test("a long run of url( with no closing bracket is dropped quickly", () => {
  const css = "url(".repeat(LONGEST / 4);
  assert.equal(
    finishesWithin(500, () => cleanSvgCss(css)),
    "",
  );
  const svg = `<svg ${NS}><style>${"url(".repeat((LONGEST - 100) / 4)}</style><circle r="4"/></svg>`;
  const out = finishesWithin(1500, () => clean(svg));
  assert.doesNotMatch(out, /url\(/);
  assert.match(out, /<circle r="4"\/>/);
});

await test("long runs of quotes, spaces or @import inside CSS are read quickly", () => {
  for (const css of [
    `url("${"a".repeat(LONGEST - 10)}`,
    `url('${"'".repeat(LONGEST - 10)}`,
    `url(${" ".repeat(LONGEST - 10)}`,
    "url( ".repeat(LONGEST / 5),
    '"url("'.repeat(LONGEST / 7),
    "@import ".repeat(LONGEST / 8),
  ]) {
    finishesWithin(500, () => cleanSvgCss(css));
  }
});

await test("many <svg openings with no end are refused quickly", () => {
  const svg = `<svg ${"<svg ".repeat((LONGEST - 20) / 5)} xmlns="x"`;
  assert.equal(
    finishesWithin(500, () => cleanNoteSvg(svg)),
    null,
  );
});

await test("a CSS escape past the last code point does not break the cleaner", () => {
  assert.equal(cleanSvgCss(".a{fill:\\FFFFFF url(https://evil.example)}"), "");
  const out = clean(`<svg ${NS}><style>.a{content:"\\FFFFFF"}</style></svg>`);
  assert.ok(parses(out));
});
